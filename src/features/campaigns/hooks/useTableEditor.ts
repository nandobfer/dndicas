import { useEffect, useRef, useState, type MouseEvent } from "react"
import { toast } from "sonner"
import type { Campaign } from "../types"
import type { Control } from "../components/maps/MapViewport"
import type { Grid } from "../maps/schema"
import { add, type Point } from "../maps/geometry"
import { translateShape } from "../drawings/geometry"
import { shapes, type Drawing } from "../drawings/schema"
import { canEdit } from "../drawings/permissions"
import { references, type View, type Command } from "../tokens/schema"
import { followers } from "../tokens/groups"
import { visibilityLabel } from "../tokens/visibility"
import { useCombatMenu } from "../components/combat/CombatProvider"
import { candidates, drawingRef, matches, tokenRef } from "../table/editor/selection"
import { commands, shortcut, type Action } from "../table/editor/commands"
import { tokenMenu, tokenMenuTitle } from "../table/editor/token-menu"
import { groupCenter } from "../table/editor/geometry"
import { copySelection } from "../table/editor/clipboard"
import type { Ref, Group } from "../table/editor/schema"
import type { Editor } from "../table/editor/interaction"
import type { TableTools } from "./useTableTools"
import type { useCampaignDrawings } from "./useCampaignDrawings"
import type { Portal } from "../barriers/schema"
import { TOUCH_REACH } from "../table/touch"
import { useTableCommands } from "./useTableCommands"
import { useRoom } from "../table/realtime/session"
import { useMeasureEngine } from "./useTableEngine"
import { CONFIRM_WITHIN } from "../table/realtime/errors"

const front = (refs: Ref[]) => refs.find((r) => r.type === "token")?.id
/** Devolve o foco ao mapa, sem tirá-lo de um campo, menu ou janela. */
export const focusMap = (control: Control | null) =>
    requestAnimationFrame(() => {
        if (
            !document.querySelector('[role="alertdialog"],[role="dialog"],[role="menu"]') &&
            !document.activeElement?.matches("input,textarea,[contenteditable=true]")
        )
            control?.focus()
    })
export function useTableEditor(
    c: Campaign,
    version: number,
    grid: Grid,
    control: Control | null,
    tools: TableTools,
    items: View[],
    drawings: ReturnType<typeof useCampaignDrawings>,
    busy: boolean,
    actions: {
        /** Preparação privada: só tokens, gravados no rascunho. Sem combate, portas, apontar nem área de transferência. */
        draft?: boolean
        /** A janela está minimizada ou escondida: o menu não fica solto na tela. */
        concealed?: boolean
        stamp?: string
        undo?: () => void
        redo?: () => void
        library: () => void
        inspect: () => void
        /** Troca de alvo: com alterações não aplicadas em Propriedades, só segue depois de confirmar o descarte. */
        leave: (run: () => void) => void
        text: (d: Drawing) => void
        token: (cmd: Command) => void
        ping: (p: Point) => void
        focus: (p: Point) => void
        /** Outros andares na mesa, para o mestre levar a seleção direto. */
        floors?: { id: string; name: string }[]
        transfer?: (tokens: { id: string; revision: number }[], to: string) => void
        /** Portas da projeção atual: alvo do menu de contexto, com prioridade sobre tokens e desenhos (DND-119). */
        doors?: {
            at: (p: Point, zoom: number, touch?: boolean) => Portal | undefined
            /** Ações da porta no estado atual; `undefined` quando ela saiu da projeção. */
            options: (id: string) => Action[] | undefined
        }
    },
) {
    // `turn` muda a cada reabertura: o menu do novo alvo começa do topo, com os submenus fechados.
    // `target`: token da frente sob o ponteiro, alvo da rolagem, dos pedidos e do PV. A seleção mantida pode ser outro, atrás dele.
    const [menu, setMenu] = useState<{ point: Point; at: Point; hits: Ref[]; target?: string; door?: string; turn?: number }>(),
        [affected, highlight] = useState<string[]>(),
        [confirm, ask] = useState<Group>(),
        [preview, show] = useState<Drawing[]>([])
    const [held, hold] = useState<Group>()
    /** Movimento enviado que ainda não teve desfecho na medição. Sobrevive à projeção, que some antes se a pessoa perde o controle. */
    const [sent, follow] = useState<{ cmd: Group; view?: number }>()
    const settle = useMeasureEngine()?.movementUsage.settle
    const invalid = held && ((held.stamp && held.stamp !== actions.stamp) || held.targets.some(r =>
        r.type === "token" && !items.some(t => t.id === r.id && t.canMove)))
    const moving = invalid ? undefined : held
    const cursor = useRef<Point | undefined>(undefined),
        placeAt = useRef<Point | undefined>(undefined),
        [paste, copy] = useState<ReturnType<typeof copySelection>>()
    const { owner, selection, select } = tools
    const room = useRoom(),
        /** Conexão e perspectiva dos quadros que chegam agora. Muda já na queda: `admission` só muda no roster, depois do primeiro lote. */
        view = room?.presentation
    useEffect(() => {
        copy(undefined)
        setMenu(undefined)
        ask(undefined)
        select([])
        show([])
        hold(undefined)
        follow(undefined)
        cursor.current = placeAt.current = undefined
        // Na preparação a versão muda a cada gravação, e a seleção continua a mesma.
    }, [c.id, c.me.id, c.accessVersion, actions.draft ? 0 : version, select]) // eslint-disable-line react-hooks/exhaustive-deps
    const { concealed } = actions,
        opened = !!menu
    useEffect(() => {
        if (concealed) setMenu(undefined)
    }, [concealed])
    useEffect(() => {
        if (!opened) highlight(undefined)
    }, [opened])
    const tokens = items.filter((t) => selection.some((r) => r.type === "token" && r.id === t.id)),
        ds = drawings.items.filter((d) => selection.some((r) => r.type === "drawing" && r.id === d.id))
    const refs = [...tokens.map(tokenRef), ...ds.map(drawingRef)]
    const allowed = (d: Drawing) => canEdit(d, c.me.id, owner)
    const editable = !!refs.length && refs.length === selection.length && (owner || !tokens.length) && ds.every(allowed)
    const mutation = useTableCommands(c, version, select)
    // O quadro privado e o documento Yjs podem chegar em momentos diferentes.
    // Projete somente as revisões de origem, inclusive se o ACK chegar primeiro.
    const pending = (type: Ref["type"], item: View | Drawing) =>
        moving?.targets.some((r) => r.type === type && r.id === item.id && r.revision === item.revision)
    const heldDrawings = moving
        ? drawings.items.filter((d) => pending("drawing", d)).map((d) => ({ ...d, shape: translateShape(d.shape, moving.delta!) }))
        : []
    const heldTokens = moving ? items.filter((t) => pending("token", t)) : []
    const heldGroup = new Set([...heldTokens, ...followers(items, heldTokens)])
    const waiting = !!(heldDrawings.length || heldTokens.length)
    useEffect(() => {
        if (held && !waiting) hold(undefined)
    }, [held, waiting])
    // O comando gravado só vale como confirmado quando o quadro oficial traz todas as revisões novas. Alvo ausente não prova nada, a não
    // ser num quadro que já inclui o comando (a sequência do andar vem no ACK e em cada lote), na mesma conexão e perspectiva do envio.
    const answered = !!sent && mutation.isSuccess && mutation.variables === sent.cmd,
        shown = sent?.cmd.targets.map((r) => (r.type === "token" ? items : drawings.items).find((i) => i.id === r.id)?.revision) ?? [],
        stale = shown.some((revision, i) => revision === sent!.cmd.targets[i].revision),
        absent = shown.includes(undefined),
        left = !!sent && sent.view !== view,
        included = (drawings.data?.sequence ?? -1) >= (mutation.data?.revision ?? Infinity),
        behind = stale || (absent && !left && !included),
        outcome = !answered || behind ? undefined : absent && left ? "uncertain" : "confirmed"
    useEffect(() => {
        if (sent && outcome) settle?.(sent.cmd, outcome)
    }, [sent, outcome, settle])
    // Sem o quadro no prazo, a projeção sai e a mesa é relida, em vez de travar a edição.
    const overdue = answered && behind
    useEffect(() => {
        if (!sent || !overdue) return
        const timer = setTimeout(() => {
            follow(undefined)
            hold(undefined)
            toast.error("Sem confirmação da mesa. Confira a seleção antes de mover de novo.")
            room?.resync()
        }, CONFIRM_WITHIN)
        return () => clearTimeout(timer)
    }, [sent, overdue, room])
    // Vencer o prazo, trocar de cena, sair da mesa ou enviar outro movimento antes do desfecho deixa este sem confirmação. Depois de um desfecho, não faz nada.
    useEffect(() => () => void (sent && settle?.(sent.cmd, "uncertain")), [sent, settle])
    const blocked = busy || mutation.isPending || waiting
    const editor: Editor = {
        items: drawings.items,
        refs,
        snap: tools.snap,
        busy: blocked,
        select,
        canEdit: allowed,
        preview: show,
        commit: (cmd) => {
            if (cmd.action === "move") {
                hold(cmd)
                follow({ cmd, view })
                room?.drop()
            }
            mutation.mutate(cmd, {
                onError: () => {
                    hold(undefined)
                    follow(undefined)
                },
            })
        },
        edit: (d, shape) => drawings.commit({ action: "edit", id: d.id, revision: d.revision, shape }),
        warn: () =>
            toast.warning(
                blocked
                    ? "Aguarde a confirmação da edição anterior."
                    : "A seleção inclui um objeto bloqueado ou sem permissão de movimento.",
            ),
    }
    useEffect(() => {
        if (!blocked && refs.length !== selection.length) {
            select([])
            setMenu(undefined)
            control?.cancel()
        }
    }, [blocked, refs.length, selection.length, select, control])
    const focus = () => focusMap(control)
    /** Tokens saem na hora, num só comando que o desfazer recupera. Desenhos na seleção ainda pedem confirmação. */
    function remove() {
        if (actions.draft) return actions.token({ action: "delete", targets: references(tokens) })
        const cmd: Group = { action: "delete", targets: refs }
        if (ds.length) ask(cmd)
        else if (!blocked) mutation.mutate(cmd)
    }
    const common = commands(
        editable && !actions.draft ? () => copy(() => copySelection(refs, groupCenter(tokens, ds, grid), grid.size)) : undefined,
        paste && control
            ? () => {
                  const b = control.element().getBoundingClientRect()
                  const client = cursor.current ?? { x: b.left + b.width / 2, y: b.top + b.height / 2 }
                  mutation.mutate(paste(menu?.at ?? control.toWorldClient(client.x, client.y)))
              }
            : undefined,
        editable
            ? () =>
                  actions.draft
                      ? actions.token({ action: "duplicate", targets: references(tokens) })
                      : mutation.mutate({ action: "duplicate", targets: refs })
            : undefined,
        editable ? remove : undefined,
        actions.undo,
        actions.redo,
    )
    /** Troca o alvo sem fechar: o menu recomeça do topo para a nova seleção. */
    function reopen(next: Ref[]) {
        select(next)
        highlight(undefined)
        // O menu desta renderização: a confirmação do descarte pode já ter fechado o atual.
        setMenu(menu && { ...menu, target: front(next), turn: (menu.turn ?? 0) + 1 })
    }
    const options: Action[] = []
    const combatMenu = useCombatMenu()
    const doorOptions = menu?.door ? actions.doors?.options(menu.door) : undefined,
        doorGone = !!menu?.door && !doorOptions
    useEffect(() => {
        if (doorGone) setMenu(undefined)
    }, [doorGone])
    if (menu?.door) options.push(...(doorOptions ?? []))
    else if (menu) {
        const { at } = menu,
            t = tokens[0],
            d = ds[0],
            // Quem saiu da cena com o menu aberto sai também da lista.
            hits = menu.hits.filter((r) => (r.type === "token" ? items : drawings.items).some((x) => x.id === r.id))
        const under: Action | undefined =
            hits.length > 1
                ? {
                      label: "Selecionar sob o ponteiro",
                      children: hits.map((r) => {
                          const item = drawings.items.find((x) => x.id === r.id),
                              token = items.find((x) => x.id === r.id)
                          const label =
                              r.type === "token"
                                  ? `Token · ${token?.name}`
                                  : item
                                    ? `${shapes[item.shape.kind]} ${item.shape.text.slice(0, 24)} · ${item.authorName ?? c.members.find((m) => m.id === item.author)?.name ?? "Participante"}`
                                    : "Desenho"
                          return {
                              label,
                              hint: owner && r.type === "token" && token ? visibilityLabel(token) : undefined,
                              affects: r.type === "token" ? [r.id] : undefined,
                              keep: true,
                              run: () => reopen([r]),
                          }
                      }),
                  }
                : undefined
        /** Ficha e combate do token selecionado, com as ações rápidas do token clicado quando ele é outro. */
        function sheet(selected: View) {
            if (refs.length !== 1 || actions.draft) return []
            const aim = items.find((x) => x.id === menu?.target && !x.missing),
                id = selected.missing ? "" : selected.id
            return aim?.id === selected.id ? combatMenu(id) : combatMenu(id, aim ?? { id: "", name: "" })
        }
        if (!menu.hits.length) {
            if (!actions.draft) {
                options.push({ label: "Apontar aqui", key: "P", run: () => actions.ping(at) })
                for (const mode of ["measure", "draw"] as const)
                    options.push({
                        label: mode === "draw" ? "Desenhar a partir daqui" : "Medir a partir daqui",
                        key: mode === "draw" ? "D" : "R",
                        run: () => tools.startFrom(mode, at),
                    })
            }
            if (owner)
                options.push({
                    label: "Adicionar token",
                    run: () => {
                        placeAt.current = at
                        actions.library()
                    },
                })
            if (owner && !actions.draft) options.push({ label: "Chamar atenção", key: "C", run: () => actions.focus(at) })
        } else if (t) {
            options.push(
                ...tokenMenu({
                    items,
                    tokens,
                    drawings: ds.length,
                    owner,
                    under,
                    sheet: sheet(t),
                    floors: actions.floors,
                    send: actions.token,
                    inspect: actions.inspect,
                    select: (list) => reopen(list.map(tokenRef)),
                    transfer: actions.transfer,
                }),
            )
        } else {
            if (under) options.push(under)
            if (refs.length === 1 && d) {
                options.push({
                    label: editable ? (d.shape.options ? "Editar medição e estilo" : "Editar estilo") : "Ver desenho",
                    key: "E",
                    run: () => tools.setMode("edit"),
                })
                if (editable && d.shape.text) options.push({ label: "Editar texto", run: () => actions.text(d) })
            }
        }
        if (refs.length && !editable) options.push({ label: "Sem permissão para editar a seleção" })
    }
    useEffect(() => {
        if (!control?.element) return
        const el = control.element(),
            move = (e: PointerEvent) => {
                cursor.current = e.type === "pointerleave" ? undefined : { x: e.clientX, y: e.clientY }
            }
        el.addEventListener("pointermove", move)
        el.addEventListener("pointerleave", move)
        return () => {
            el.removeEventListener("pointermove", move)
            el.removeEventListener("pointerleave", move)
        }
    }, [control])
    /** Com `only: "doors"` (editor de paredes aberto na mesa publicada) só a porta abre o menu; o resto do editor segue igual. */
    function context(e: MouseEvent, only?: "doors") {
        if (!control || e.target !== control.element()) return
        e.preventDefault()
        openMenu({ x: e.clientX, y: e.clientY }, only)
    }
    /** O menu encerra o gesto, o rascunho do toque e a medição iniciada por ele. A ferramenta continua. */
    function dismiss(control: Control) {
        control.cancel()
        control.discard?.()
    }
    /** Menu do botão direito e do toque longo, na posição da tela. Devolve se abriu. */
    function openMenu(point: Point, only?: "doors", touch = false) {
        if (!control || blocked) return false
        const at = control.toWorldClient(point.x, point.y),
            zoom = control.camera().zoom,
            door = touch ? actions.doors?.at(at, zoom, true) : actions.doors?.at(at, zoom)
        if (only === "doors") {
            if (door) setMenu({ at, hits: [], door: door.id, point })
            return !!door
        }
        dismiss(control)
        if (door) setMenu({ at, hits: [], door: door.id, point })
        else {
            const hits = candidates(items, drawings.items, grid, at, zoom, touch ? TOUCH_REACH : undefined)
            const show = () => setMenu({ at, hits, target: front(hits), point })
            if (hits.some((hit) => refs.some((r) => matches(r, hit)))) show()
            else
                actions.leave(() => {
                    select(hits.slice(0, 1))
                    show()
                })
        }
        return true
    }
    /** Botão Ações e tecla de menu: o mesmo menu para a seleção atual ou, sem ela, para o centro do mapa visível. */
    function openActions(point?: Point) {
        if (!control || blocked) return false
        const b = control.element().getBoundingClientRect(),
            middle = { x: b.left + b.width / 2, y: b.top + b.height / 2 }
        let anchor = point ?? middle
        if (!point && refs.length) {
            const p = control.toScreen(groupCenter(tokens, ds, grid))
            // Seleção fora da tela: o menu abre na borda mais próxima do mapa.
            anchor = { x: b.left + Math.min(Math.max(p.x, 0), b.width), y: b.top + Math.min(Math.max(p.y, 0), b.height) }
        }
        dismiss(control)
        setMenu({ at: control.toWorldClient(middle.x, middle.y), hits: refs.slice(0, 1), target: front(refs), point: anchor })
        return true
    }
    return {
        editor,
        context,
        openMenu,
        openActions,
        menu,
        /** Estado da seleção no topo do menu. Só o mestre recebe. */
        title: owner && menu?.hits.length ? tokenMenuTitle(tokens, ds.length) : undefined,
        /** Tokens da ação em foco no menu. */
        affected: menu ? affected : undefined,
        highlight,
        options,
        common,
        close: () => setMenu(undefined),
        focus,
        placeAt,
        confirm,
        ask,
        preview: moving ? heldDrawings : preview,
        tokenItems: moving ? items.map((t) => (heldGroup.has(t) ? { ...t, position: add(t.position, moving.delta!) } : t)) : items,
        working: mutation.isPending || waiting,
        shortcut: (e: KeyboardEvent) => !blocked && !menu && !confirm && shortcut(common, e),
    }
}
