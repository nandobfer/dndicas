import { useEffect, useRef, useState, type MouseEvent } from "react"
import { toast } from "sonner"
import type { Campaign } from "../types"
import type { Control } from "../components/maps/MapViewport"
import type { Grid } from "../maps/schema"
import { add, type Point } from "../maps/geometry"
import { translateShape } from "../drawings/geometry"
import { shapes, type Drawing } from "../drawings/schema"
import { canEdit } from "../drawings/permissions"
import { layers, references, type View, type Command } from "../tokens/schema"
import { GROUP_LIMIT, canGroup, followers, joined, membersOf } from "../tokens/groups"
import { titles } from "../components/tokens/TokenLayers"
import { useCombatMenu } from "../components/combat/CombatProvider"
import { candidates, drawingRef, matches, tokenRef } from "../table/editor/selection"
import { commands, shortcut, type Action } from "../table/editor/commands"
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
        stamp?: string
        undo?: () => void
        redo?: () => void
        library: () => void
        inspect: () => void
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
    const [menu, setMenu] = useState<{ point: Point; at: Point; hits: Ref[]; door?: string }>(),
        [confirm, ask] = useState<Group>(),
        [preview, show] = useState<Drawing[]>([])
    const [held, hold] = useState<Group>()
    const invalid = held && ((held.stamp && held.stamp !== actions.stamp) || held.targets.some(r =>
        r.type === "token" && !items.some(t => t.id === r.id && t.canMove)))
    const moving = invalid ? undefined : held
    const cursor = useRef<Point | undefined>(undefined),
        placeAt = useRef<Point | undefined>(undefined),
        [paste, copy] = useState<ReturnType<typeof copySelection>>()
    const { owner, selection, select } = tools
    const room = useRoom()
    useEffect(() => {
        copy(undefined)
        setMenu(undefined)
        ask(undefined)
        select([])
        show([])
        hold(undefined)
        cursor.current = placeAt.current = undefined
    }, [c.id, c.me.id, c.accessVersion, version, select])
    const tokens = items.filter((t) => selection.some((r) => r.type === "token" && r.id === t.id)),
        ds = drawings.items.filter((d) => selection.some((r) => r.type === "drawing" && r.id === d.id))
    const refs = [...tokens.map(tokenRef), ...ds.map(drawingRef)]
    const allowed = (d: Drawing) => canEdit(d, c.me.id, owner)
    const editable = !!refs.length && refs.length === selection.length && (owner || !tokens.length) && ds.every(allowed)
    const mutation = useTableCommands(c, version, (refs) => {
        tools.setMode("select")
        select(refs)
    })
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
                room?.drop()
            }
            mutation.mutate(cmd, { onError: () => hold(undefined) })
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
    const focus = () =>
        requestAnimationFrame(() => {
            if (
                !document.querySelector('[role="alertdialog"],[role="dialog"],[role="menu"]') &&
                !document.activeElement?.matches("input,textarea,[contenteditable=true]")
            )
                control?.focus()
        })
    /** Tokens saem na hora, num só comando que o desfazer recupera. Desenhos na seleção ainda pedem confirmação. */
    function remove() {
        const cmd: Group = { action: "delete", targets: refs }
        if (ds.length) ask(cmd)
        else if (!blocked) mutation.mutate(cmd)
    }
    const common = commands(
        editable ? () => copy(() => copySelection(refs, groupCenter(tokens, ds, grid), grid.size)) : undefined,
        paste && control
            ? () => {
                  const b = control.element().getBoundingClientRect()
                  const client = cursor.current ?? { x: b.left + b.width / 2, y: b.top + b.height / 2 }
                  mutation.mutate(paste(menu?.at ?? control.toWorldClient(client.x, client.y)))
              }
            : undefined,
        editable ? () => mutation.mutate({ action: "duplicate", targets: refs }) : undefined,
        editable ? remove : undefined,
        actions.undo,
        actions.redo,
    )
    const options: Action[] = []
    const combatMenu = useCombatMenu()
    const doorOptions = menu?.door ? actions.doors?.options(menu.door) : undefined,
        doorGone = !!menu?.door && !doorOptions
    useEffect(() => {
        if (doorGone) setMenu(undefined)
    }, [doorGone])
    if (menu?.door) options.push(...(doorOptions ?? []))
    else if (menu) {
        const { at, hits } = menu,
            t = tokens[0],
            d = ds[0]
        if (hits.length > 1)
            options.push({
                label: "Selecionar sob o ponteiro",
                children: hits.map((r) => {
                    const item = drawings.items.find((x) => x.id === r.id)
                    const label =
                        r.type === "token"
                            ? `Token · ${items.find((x) => x.id === r.id)?.name}`
                            : item
                              ? `${shapes[item.shape.kind]} ${item.shape.text.slice(0, 24)} · ${item.authorName ?? c.members.find((m) => m.id === item.author)?.name ?? "Participante"}`
                              : "Desenho"
                    return { label, run: () => select([r]) }
                }),
            })
        if (!hits.length) {
            options.push({ label: "Apontar aqui", key: "P", run: () => actions.ping(at) })
            for (const mode of ["measure", "draw"] as const)
                options.push({
                    label: mode === "draw" ? "Desenhar a partir daqui" : "Medir a partir daqui",
                    key: mode === "draw" ? "D" : "R",
                    run: () => {
                        tools.seed.current = at
                        tools.setMode(mode)
                    },
                })
            if (owner)
                options.push(
                    {
                        label: "Adicionar token",
                        run: () => {
                            placeAt.current = at
                            actions.library()
                        },
                    },
                    { label: "Chamar atenção", key: "C", run: () => actions.focus(at) },
                )
        } else if (refs.length === 1 && t) {
            if (!t.missing) options.push(...combatMenu(t.id))
            if (owner) options.push({ label: "Propriedades", run: actions.inspect })
            if (t.canFrame) options.push({ label: "Enquadrar", run: actions.inspect })
            if (owner) {
                const targets = references([t]),
                    patch = (patch: Extract<Command, { action: "edit" }>["patch"]) => actions.token({ action: "edit", targets, patch })
                options.push({
                    label: "Ordenar",
                    children: (["front", "up", "down", "back"] as const).map((direction, i) => ({
                        label: ["Para a frente", "Avançar", "Recuar", "Para trás"][i],
                        run: () => actions.token({ action: "order", target: targets[0], direction }),
                    })),
                })
                if (t.kind !== "pseudo")
                    options.push(
                        {
                            label: "Alterar camada",
                            children: layers.map((layer) => ({ label: titles[layer], run: () => patch({ layer }) })),
                        },
                        { label: t.hidden ? "Mostrar" : "Ocultar", run: () => patch({ hidden: !t.hidden }) },
                    )
                options.push({ label: t.locked ? "Desbloquear" : "Bloquear", run: () => patch({ locked: !t.locked }) })
            }
        } else if (refs.length === 1 && d) {
            options.push({
                label: editable ? (d.shape.options ? "Editar medição e estilo" : "Editar estilo") : "Ver desenho",
                key: "E",
                run: () => tools.setMode("edit"),
            })
            if (editable && d.shape.text) options.push({ label: "Editar texto", run: () => actions.text(d) })
        }
        if (owner && hits.length && t) {
            const targets = references(tokens)
            if (canGroup(tokens)) {
                const reason = ds.length
                    ? "Tire os desenhos da seleção para agrupar."
                    : joined(items, tokens).length > GROUP_LIMIT
                      ? `Um grupo pode ter até ${GROUP_LIMIT} tokens.`
                      : undefined
                options.push({
                    label: "Agrupar",
                    ...(reason ? { reason } : { run: () => actions.token({ action: "group", targets }) }),
                })
            }
            if (tokens.some((x) => membersOf(items, x).length))
                options.push({ label: "Desagrupar", run: () => actions.token({ action: "ungroup", targets }) })
            if (actions.floors?.length && !ds.length)
                options.push({
                    label: "Levar para o andar",
                    children: actions.floors.map((f) => ({ label: f.name, run: () => actions.transfer?.(targets, f.id) })),
                })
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
        control.cancel()
        tools.setMode("select")
        if (door) setMenu({ at, hits: [], door: door.id, point })
        else {
            const hits = candidates(items, drawings.items, grid, at, zoom, touch ? TOUCH_REACH : undefined)
            if (!hits.some((hit) => refs.some((r) => matches(r, hit)))) select(hits.slice(0, 1))
            setMenu({ at, hits, point })
        }
        return true
    }
    /** Botão Ações: o mesmo menu para a seleção atual ou, sem ela, para o centro do mapa visível. */
    function openActions(point: Point) {
        if (!control || blocked) return
        const b = control.element().getBoundingClientRect()
        control.cancel()
        setMenu({ at: control.toWorldClient(b.left + b.width / 2, b.top + b.height / 2), hits: refs.slice(0, 1), point })
    }
    return {
        editor,
        context,
        openMenu,
        openActions,
        menu,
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
