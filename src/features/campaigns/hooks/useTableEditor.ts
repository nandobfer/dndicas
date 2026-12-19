import { useEffect, useRef, useState, type MouseEvent } from "react"
import { toast } from "sonner"
import type { Campaign } from "../types"
import type { Control } from "../components/maps/MapViewport"
import type { Grid } from "../maps/schema"
import type { Point } from "../maps/geometry"
import { shapes, type Drawing } from "../drawings/schema"
import { canEdit } from "../drawings/permissions"
import { layers, references, type View, type Command } from "../tokens/schema"
import { titles } from "../components/tokens/TokenLayers"
import { candidates, drawingRef, matches, tokenRef } from "../table/editor/selection"
import { commands, shortcut, type Action } from "../table/editor/commands"
import { groupCenter } from "../table/editor/geometry"
import { copySelection } from "../table/editor/clipboard"
import type { Ref, Group } from "../table/editor/schema"
import type { Editor } from "../table/editor/interaction"
import type { TableTools } from "./useTableTools"
import type { useCampaignDrawings } from "./useCampaignDrawings"
import { useTableCommands } from "./useTableCommands"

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
        undo?: () => void
        redo?: () => void
        library: () => void
        inspect: () => void
        text: (d: Drawing) => void
        token: (cmd: Command) => void
        ping: (p: Point) => void
        focus: (p: Point) => void
    },
) {
    const [menu, setMenu] = useState<{ point: Point; at: Point; hits: Ref[] }>(),
        [confirm, ask] = useState<Group>(),
        [preview, show] = useState<Drawing[]>([])
    const cursor = useRef<Point | undefined>(undefined),
        placeAt = useRef<Point | undefined>(undefined),
        [paste, copy] = useState<ReturnType<typeof copySelection>>()
    const { owner, selection, select } = tools
    useEffect(() => {
        copy(undefined)
        setMenu(undefined)
        ask(undefined)
        select([])
        show([])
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
    const blocked = busy || mutation.isPending
    const editor: Editor = {
        items: drawings.items,
        refs,
        snap: tools.snap,
        busy: blocked,
        select,
        canEdit: allowed,
        preview: show,
        commit: mutation.mutate,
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
    const common = commands(
        editable ? () => copy(() => copySelection(refs, groupCenter(tokens, ds, grid), grid.size)) : undefined,
        paste && control
            ? () => {
                  const b = control.element().getBoundingClientRect()
                  mutation.mutate(paste(menu?.at ?? cursor.current ?? control.toWorldClient(b.left + b.width / 2, b.top + b.height / 2)))
              }
            : undefined,
        editable ? () => mutation.mutate({ action: "duplicate", targets: refs }) : undefined,
        editable ? () => ask({ action: "delete", targets: refs }) : undefined,
        actions.undo,
        actions.redo,
    )
    const options: Action[] = []
    if (menu) {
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
                              ? `${shapes[item.shape.kind]} ${item.shape.text.slice(0, 24)} · ${c.members.find((m) => m.id === item.author)?.name ?? "Participante"}`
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
        if (refs.length && !editable) options.push({ label: "Sem permissão para editar a seleção" })
    }
    useEffect(() => {
        if (!control?.element) return
        const el = control.element(),
            move = (e: PointerEvent) => {
                cursor.current = e.type === "pointerleave" ? undefined : control.toWorldClient(e.clientX, e.clientY)
            }
        el.addEventListener("pointermove", move)
        el.addEventListener("pointerleave", move)
        return () => {
            el.removeEventListener("pointermove", move)
            el.removeEventListener("pointerleave", move)
        }
    }, [control])
    function context(e: MouseEvent) {
        if (!control || e.target !== control.element()) return
        e.preventDefault()
        if (blocked) return
        control.cancel()
        tools.setMode("select")
        const at = control.toWorldClient(e.clientX, e.clientY),
            hits = candidates(items, drawings.items, grid, at, control.camera().zoom)
        if (!hits.some((hit) => refs.some((r) => matches(r, hit)))) select(hits.slice(0, 1))
        setMenu({ at, hits, point: { x: e.clientX, y: e.clientY } })
    }
    return {
        editor,
        context,
        menu,
        options,
        common,
        close: () => setMenu(undefined),
        focus,
        placeAt,
        confirm,
        ask,
        preview,
        working: mutation.isPending,
        shortcut: (e: KeyboardEvent) => !blocked && !menu && !confirm && shortcut(common, e),
    }
}
