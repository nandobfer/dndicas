import { beginSelection, type Editor } from "../table/editor/interaction"
import { marquee } from "../table/editor/selection"
import { add, type Point } from "../maps/geometry"
import type { Grid } from "../maps/schema"
import type { TableTool } from "../table/extensions"
import {
    hitTestToken,
    resizeHandle,
    resizeToken,
    rotateToken,
    sameDrop,
    snapTokenPosition,
    tokenBounds,
    tokensInSelection,
    transformLabel,
    translateTokenGroup,
} from "./geometry"
import { newToken, references, type Command, type Origin, type Transform, type View } from "./schema"
export type Actions = {
    draft?: boolean
    stamp?: string
    privateTool?: boolean
    warnPath?: () => void
    editor?: Editor
    items: View[]
    selected: View[]
    grid: Grid
    owner: boolean
    blocked: boolean
    pan: boolean
    inactive?: boolean
    placing?: Origin
    preview?: string
    select: (ids: string[]) => void
    commit: (c: Command, destination?: Point) => void
    send: (c: Command | Transform, cancel?: boolean) => void
    escape: () => void
    shortcut: (e: KeyboardEvent) => boolean
}
export function tokenTool(read: () => Actions, paint: () => void, zoom: () => number) {
    let stamp: string | undefined,
        path: Point[] = [],
        accepted = 0,
        blocked = false,
        full = false,
        // Depois de uma recusa, o token fica no último ponto aceito até a sala liberar um trecho novo.
        held = false,
        approved: Point | undefined,
        following: View[] = []
    let mixed: ReturnType<typeof beginSelection>
    let start: Point | undefined,
        group: View[] = [],
        mode: "move" | "resize" | "rotate" | "box" | "place" | "click" = "click",
        cmd: Command | undefined,
        // Alças: Shift atual (ponteiro ou teclado), último ponto e prévia já enviada à sala.
        shift = false,
        last: Point | undefined,
        streaming: Transform | undefined
    const state: { local: View[]; destination: View[]; box?: [Point, Point]; hint?: { point: Point; text: string } } = {
        local: [],
        destination: [],
    }
    const reset = () => {
        last = undefined
        streaming = undefined
        state.hint = undefined
        blocked = false
        held = false
        approved = undefined
        following = []
        accepted = 0
        path = []
        full = false
        if (mixed) read().editor?.preview([])
        mixed = undefined
        start = undefined
        cmd = undefined
        group = []
        state.destination = []
        state.local = []
        state.box = undefined
        paint()
    }
    const near = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y) * zoom() < 10
    // O jogador vê o token no cursor na hora; a sala só confirma ou corta o caminho.
    function place(delta: Point = { x: 0, y: 0 }) {
        state.local = group.map((t) => ({ ...t, position: add(t.position, delta) }))
        if (mixed && !mixed.click) mixed.approve(delta)
    }
    function follow() {
        state.local = following
        if (mixed && !mixed.click && following.length) mixed.approve(add(following[0].position, group[0].position, -1))
    }
    function move(p: Point, e: PointerEvent) {
        if (mixed) {
            if (!mixed.click) {
                const intended = mixed.move(p, e.shiftKey, false, held)
                if (mixed.full) return
                if (stamp && !read().owner && intended.length) {
                    group = mixed.group
                    path = mixed.path
                    following = intended
                    if (!held) state.local = intended
                    state.destination = intended
                    cmd = {
                        action: "move",
                        position: intended[0].position,
                        targets: references(group),
                        stamp,
                        path: [...path],
                        free: true,
                    }
                    read().send(cmd)
                } else state.local = intended
            }
            return paint()
        }
        const a = read(),
            free = e.shiftKey
        if (mode === "place" && a.placing) {
            const origin = a.placing,
                t = newToken(origin, "preview", 1, p, 0)
            cmd = { action: "create", origin, position: p, free }
            state.local = [
                {
                    ...t,
                    image: a.preview,
                    position: snapTokenPosition(a.grid, p, t.size, free),
                    color: "#fff",
                    canFrame: false,
                    canMove: false,
                },
            ]
        } else if (start) {
            const t = group[0]
            if (mode === "box") state.box = [start, p]
            if (mode === "move" && (cmd || Math.hypot(p.x - start.x, p.y - start.y) * zoom() > 3)) {
                const position = add(t.position, add(p, start, -1))
                if (stamp && !a.owner) {
                    if (path.length >= 900) {
                        if (!full) a.warnPath?.()
                        full = true
                        return
                    }
                    if (e.type !== "pointerup" || !blocked) path.push(add(position, t.position, -1))
                    if (e.type !== "pointerup") blocked = false
                    following = translateTokenGroup(group, a.grid, position, true)
                    if (!held) state.local = following
                } else state.local = translateTokenGroup(group, a.grid, position, true)
                state.destination = translateTokenGroup(group, a.grid, position, free)
                cmd = { action: "move", position, free, targets: references(group), ...(stamp ? { stamp, path: [...path] } : {}) }
                if (e.type !== "pointerup") a.send({ ...cmd, free: true })
            }
            if (mode === "resize" || mode === "rotate") {
                shift = e.shiftKey
                last = p
                return transform(e.type === "pointerup")
            }
        }
        paint()
    }
    // Tamanho e ângulo pelas alças: encaixe na grade e passos de 15°, livres com Shift.
    function transform(release = false) {
        const a = read(),
            t = group[0],
            p = last
        if (!start || !p || !t) return
        if (Math.hypot(p.x - start.x, p.y - start.y) * zoom() <= 3) {
            if (streaming) a.send(streaming, true)
            streaming = undefined
            cmd = undefined
            state.local = []
            state.hint = undefined
            return paint()
        }
        const patch = mode === "resize" ? resizeToken(t, p, a.grid, start, shift) : { rotation: rotateToken(t, p, shift) }
        const next = { ...t, ...patch }
        cmd = { action: "edit", targets: references(group), patch }
        state.local = [next]
        state.hint = { point: p, text: transformLabel(patch) }
        if (!release) {
            streaming = { action: "transform", target: references(group)[0], position: next.position, size: next.size, rotation: next.rotation }
            a.send(streaming)
        }
        paint()
    }
    function unchanged(t: View, patch: Extract<Command, { action: "edit" }>["patch"]) {
        const position = patch.position ?? t.position,
            size = patch.size ?? t.size
        return (
            Math.hypot(position.x - t.position.x, position.y - t.position.y) < 1e-7 &&
            size.width === t.size.width &&
            size.height === t.size.height &&
            (patch.rotation ?? t.rotation) === t.rotation
        )
    }
    const tool: TableTool = {
        tokenAt(p) {
            const a = read()
            return !a.inactive && !!hitTestToken(a.items, p, a.grid.size)?.canMove
        },
        start(p, e) {
            const a = read()
            if (a.pan || a.blocked || a.inactive) return false
            start = p
            stamp = a.stamp
            path = []
            accepted = 0
            blocked = false
            full = false
            mode = "click"
            cmd = undefined
            if (a.placing) {
                mode = "place"
                move(p, e)
                return true
            }
            const s = a.grid.size,
                first = a.selected[0]
            if (a.owner && a.selected.length === 1 && !first.locked && (!a.editor || a.editor.refs.length === 1)) {
                const { min } = tokenBounds(first, s),
                    max = resizeHandle(first, s)
                if (near(max, p) || near({ x: first.position.x, y: min.y - 18 / zoom() }, p)) {
                    group = [first]
                    mode = near(max, p) ? "resize" : "rotate"
                    shift = e.shiftKey
                    return true
                }
            }
            if (a.editor) {
                mixed = beginSelection(a.editor, a.items, a.grid, p, zoom(), e.ctrlKey || e.metaKey, stamp, a.owner)
                if (mixed) return true
            }
            const hit = hitTestToken(a.items, p, s)
            if (!hit) {
                mode = "box"
                a.select([])
                return true
            }
            const inside = a.selected.some((t) => t.id === hit.id)
            if (e.ctrlKey || e.metaKey) {
                a.select((inside ? a.selected.filter((t) => t.id !== hit.id) : [...a.selected, hit]).map((t) => t.id))
                return true
            }
            group = inside ? [hit, ...a.selected.filter((t) => t.id !== hit.id)] : [hit]
            a.select(group.map((t) => t.id))
            if (group.every((t) => t.canMove)) mode = "move"
            else if (group.length > 1) a.editor?.warn()
            return true
        },
        move,
        hover(p, e) {
            if (read().placing) {
                mode = "place"
                move(p, e)
            }
        },
        finish(p, e) {
            const a = read()
            if (mixed) {
                // Mesmo com recusa conhecida ou em trânsito, a soltura grava: a sala para o grupo no último ponto válido.
                if (!a.blocked && !mixed.click) mixed.move(p, e.shiftKey, true)
                if (cmd) a.send(cmd, true)
                return reset()
            }
            move(p, e)
            if (state.box && a.editor) {
                if (start && Math.hypot(p.x - start.x, p.y - start.y) * zoom() > 3)
                    a.editor.select(marquee(a.items, a.editor.items, a.grid, ...state.box))
            } else if (state.box) a.select(tokensInSelection(a.items, ...state.box, a.grid.size).map((t) => t.id))
            if (cmd?.action === "move" && (blocked || full)) {
                if (blocked && !full && accepted && !a.blocked) {
                    const origin = group[0].position,
                        position = add(origin, path[accepted - 1])
                    const end = snapTokenPosition(a.grid, position, group[0].size, cmd.free)
                    const truncated = { ...cmd, position, path: path.slice(0, accepted) }
                    // O encaixe pode cair de volta na célula de origem: aí grava o ponto aceito como está, sem reencaixar.
                    if (!sameDrop(group[0], a.grid, end, cmd.free)) a.commit(truncated, end)
                    else if (position.x !== origin.x || position.y !== origin.y) a.commit({ ...truncated, free: true }, position)
                }
                a.send(cmd, true)
                return reset()
            }
            if (cmd?.action === "move" && !full && sameDrop(group[0], a.grid, state.destination[0].position, cmd.free)) {
                a.send(cmd, true)
                return reset()
            }
            if (cmd?.action === "edit" && unchanged(group[0], cmd.patch)) {
                a.send(cmd, true)
                return reset()
            }
            if (cmd && !a.blocked) {
                if (cmd.action === "move" && cmd.stamp) a.commit(cmd, state.destination[0].position)
                else a.commit(cmd.action === "move" && !cmd.stamp ? { ...cmd, position: state.destination[0].position } : cmd)
                a.send(cmd, true)
                if (cmd.action === "create") a.escape()
            } else if (streaming) a.send(streaming, true)
            reset()
        },
        cancel() {
            if (cmd) read().send(cmd, true)
            else if (streaming) read().send(streaming, true)
            reset()
        },
        key(e) {
            if (read().inactive) return !read().privateTool && read().editor ? read().shortcut(e) : false
            if (e.key === "Escape") {
                if (cmd) read().send(cmd, true)
                else if (streaming) read().send(streaming, true)
                reset()
                read().escape()
                return true
            }
            return read().shortcut(e)
        },
    }
    return {
        tool,
        state,
        reset,
        /** Gesto das alças em curso: a luz e a visão seguem a forma confirmada até soltar. */
        handles: () => !!start && (mode === "resize" || mode === "rotate"),
        /** Shift apertado ou solto no meio do gesto das alças recalcula o encaixe na hora. */
        shift(down: boolean) {
            if (mode !== "resize" && mode !== "rotate") return
            if (shift === down || !last) return
            shift = down
            transform()
        },
        movement(delta?: Point, reported?: number, obstructed = !delta) {
            if (!start || (mode !== "move" && !mixed) || !stamp) return
            const count = reported ?? 0
            if (mixed && !mixed.click && !mixed.accepts(count, obstructed)) return
            if (delta) {
                if (count > path.length || !count) return
                if (!mixed && (path[count - 1].x !== delta.x || path[count - 1].y !== delta.y)) return
                const advanced = count > accepted
                accepted = count
                approved = delta
                blocked = false
                if (held && advanced && !obstructed) {
                    held = false
                    follow()
                }
            }
            if (obstructed) {
                // Contagem zero: a sala descartou a ponta (contexto mudou). O token volta à origem do gesto.
                if (!delta && reported === 0) accepted = 0
                path.length = accepted
                blocked = true
                held = true
                if (!accepted) approved = undefined
            }
            if (held) place(approved)
            paint()
        },
        obstructed: () => blocked,
        stale: () => {
            let renewed = false
            const stale =
                (!!start && stamp !== read().stamp) ||
                group.some((t) => {
                const current = read().items.find((i) => i.id === t.id)
                if (!current || current.canMove !== t.canMove) return true
                // A confirmação de uma soltura anterior só troca a revisão: a captura segue se a forma usada no início não mudou.
                const handle = mode === "resize" || mode === "rotate"
                if (
                    current.revision !== t.revision &&
                    (mode === "move" || handle) &&
                    current.position.x === t.position.x &&
                    current.position.y === t.position.y &&
                    (!handle ||
                        (current.size.width === t.size.width &&
                            current.size.height === t.size.height &&
                            current.rotation === t.rotation &&
                            // O recorte decide entre lado único e dois lados no redimensionamento.
                            (mode !== "resize" || current.circle === t.circle)))
                ) {
                    group = group.map((i) => (i === t ? current : i))
                    renewed = handle
                } else if (current.revision !== t.revision) return true
                return false
            })
            // A prévia já enviada levava a revisão antiga, que a sala descarta: reenvia com a nova sem esperar o ponteiro.
            if (!stale && renewed && streaming) transform()
            return stale
        },
    }
}
