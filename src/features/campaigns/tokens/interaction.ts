import { beginSelection, type Carrier, type Editor } from "../table/editor/interaction"
import { marquee, selectHit, tokenRef } from "../table/editor/selection"
import { add, type Point } from "../maps/geometry"
import type { Grid } from "../maps/schema"
import type { TableTool } from "../table/extensions"
import { onHandle, TOUCH_REACH, type ToolEvent } from "../table/touch"
import {
    hitTestToken,
    resizeHandle,
    resizeToken,
    rotateToken,
    sameDrop,
    snapTokenPosition,
    tokenBounds,
    tokensInSelection,
    touchToken,
    transformLabel,
} from "./geometry"
import { classicMovement, type Movement } from "../engine/classic-movement"
import type { Walls } from "../engine/collision"
import { leaders } from "./groups"
import { newToken, references, type Command, type Origin, type Transform, type View } from "./schema"
export type Actions = {
    draft?: boolean
    stamp?: string
    /** Paredes e portas fechadas do andar. Ausentes para o mestre. */
    walls?: Walls
    /** Motor da movimentação. Sem ele, vale a conta clássica. */
    movement?: Movement
    privateTool?: boolean
    warnPath?: () => void
    editor?: Editor
    items: View[]
    selected: View[]
    /** Tokens da ação em foco no menu de contexto. */
    affected?: string[]
    grid: Grid
    owner: boolean
    blocked: boolean
    /** Preparação em Mover câmera: os tokens ficam fora do gesto. */
    pan: boolean
    /** Mover na mesa: o token que se move começa o gesto e todo o resto é da câmera. */
    hand?: boolean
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
        /** O ponteiro está além de uma parede conhecida. */
        walled = false,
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
        streaming: Transform | undefined,
        // Régua do arraste: Ctrl/⌘ atual e destino já encaixado do token arrastado.
        measuring = false,
        goal: Point | undefined
    const state: {
        local: View[]
        destination: View[]
        box?: [Point, Point]
        hint?: { point: Point; text: string }
        /** Origem e destino medidos só na tela de quem arrasta. */
        ruler?: [Point, Point]
    } = {
        local: [],
        destination: [],
    }
    /** Paredes já consultadas neste gesto: o motor fica preso até ele acabar. */
    let checking: Walls | undefined
    /** Movimento em curso, já passado o limiar do arraste. */
    let driving: Movement | undefined
    const drive = () => {
        if (!driving) (driving = read().movement ?? classicMovement).begin()
        return driving
    }
    /** Solta o motor preso ao gesto, sem redesenhar. */
    const release = () => {
        driving?.end()
        driving = undefined
        checking?.end()
        checking = undefined
    }
    const reset = () => {
        release()
        last = undefined
        streaming = undefined
        measuring = false
        goal = undefined
        state.ruler = undefined
        state.hint = undefined
        blocked = false
        walled = false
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
    // Os tokens pegos e os demais membros visíveis dos grupos deles, com o mesmo deslocamento.
    const carry = (delta: Point) => (group.length ? drive().carry(read().items, group, delta) : [])
    /** Onde o token pego para se for solto em `p`. */
    const land = (p: Point, free: boolean) => drive().land(read().grid, read().items, group, p, free)
    const selection: Carrier = {
        carry(tokens, delta) {
            drive().aim()
            return drive().carry(read().items, tokens, delta)
        },
        land: (tokens, p, free) => drive().land(read().grid, read().items, tokens, p, free),
        sent: (saved) => driving?.sent(saved),
    }
    function save(...args: Parameters<Actions["commit"]>) {
        driving?.sent(args[0])
        read().commit(...args)
    }
    /** A sala confere o mesmo trecho; aqui o token (e a visão dele) para na parede sem esperar a resposta. */
    function clear(tokens: View[], from: Point, to: Point) {
        const { walls, owner, grid } = read()
        if (!walls || !stamp || owner) return true
        if (!checking) (checking = walls).begin()
        return walls.prefix(tokens, [to], grid.size, from) === 1
    }
    /**
     * Parada na parede depois de `count` pontos: o encaixe pode cair de volta na célula de origem ou do outro lado da
     * parede, e aí vale o ponto aceito como está.
     */
    function stopped(free: boolean, count = accepted) {
        const t = group[0],
            offset = path[count - 1],
            position = add(t.position, offset),
            end = land(position, free)
        return sameDrop(t, read().grid, end, free) || !clear(group, offset, add(end, t.position, -1))
            ? { position, end: position, raw: true }
            : { position, end, raw: false }
    }
    function ruler() {
        const t = mixed ? (mixed.click ? undefined : mixed.group[0]) : mode === "move" && cmd ? group[0] : undefined
        let end = goal
        if (t && end && held)
            end = mixed ? add(t.position, approved ?? { x: 0, y: 0 }) : accepted && cmd?.action === "move" ? stopped(cmd.free).end : t.position
        state.ruler = measuring && t && end ? [t.position, end] : undefined
    }
    // O jogador vê o token no cursor na hora; a sala só confirma ou corta o caminho.
    function place(delta: Point = { x: 0, y: 0 }) {
        state.local = carry(delta)
        if (mixed && !mixed.click) mixed.approve(delta)
    }
    function follow() {
        state.local = following
        if (mixed && !mixed.click && following.length) mixed.approve(add(following[0].position, group[0].position, -1))
    }
    function move(p: Point, e: ToolEvent) {
        // O ponteiro corrige uma soltura de tecla perdida fora da janela.
        measuring = e.ctrlKey || e.metaKey
        if (mixed) {
            if (!mixed.click) {
                const intended = mixed.move(p, e.shiftKey, false, held)
                if (mixed.full) return
                goal = intended[0]?.position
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
                } else {
                    state.local = intended
                    // Sem trajetória a validar, a sala só repassa a posição dos tokens; os desenhos esperam a soltura.
                    if (intended.length) {
                        cmd = { action: "move", position: intended[0].position, targets: references(mixed.group), free: true }
                        read().send(cmd)
                    } else if (cmd) {
                        read().send(cmd, true)
                        cmd = undefined
                    }
                }
            }
            ruler()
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
                let position = add(t.position, add(p, start, -1))
                drive().aim()
                if (stamp && !a.owner) {
                    if (path.length >= 900) {
                        if (!full) a.warnPath?.()
                        full = true
                        return
                    }
                    const last = path.at(-1) ?? { x: 0, y: 0 }
                    walled = !clear(group, last, add(position, t.position, -1))
                    if (walled) position = add(t.position, last)
                    else if (e.type !== "pointerup" || !blocked) path.push(add(position, t.position, -1))
                    if (e.type !== "pointerup") blocked = false
                    following = carry(add(position, t.position, -1))
                    if (!held) state.local = following
                } else state.local = carry(add(position, t.position, -1))
                goal = !walled ? land(position, free) : path.length ? stopped(free, path.length).end : t.position
                state.destination = carry(add(goal, t.position, -1))
                cmd = { action: "move", position, free, targets: references(group), ...(stamp ? { stamp, path: [...path] } : {}) }
                if (e.type !== "pointerup") a.send({ ...cmd, free: true })
            }
            if (mode === "resize" || mode === "rotate") {
                shift = e.shiftKey
                last = p
                return transform(e.type === "pointerup")
            }
        }
        ruler()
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
    /** O grupo do token pego mudou de fato, e não apenas porque um membro entrou ou saiu da visão de quem arrasta. */
    function regrouped(t: View, current: View) {
        if (t.groupId === current.groupId) return false
        if (t.groupId && current.groupId) return true
        if (current.groupId) return current.revision !== t.revision
        const mates = state.local.filter((i) => i.groupId === t.groupId && i.id !== t.id)
        return read().items.some((i) => mates.some((m) => m.id === i.id))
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
            walled = false
            full = false
            mode = "click"
            cmd = undefined
            if (a.placing) {
                mode = "place"
                move(p, e)
                return true
            }
            if (a.hand && e.intent === "tap") {
                start = undefined
                tool.click?.(p, e)
                return true
            }
            const s = a.grid.size,
                first = a.selected[0]
            if (a.owner && a.selected.length === 1 && !first.locked && (!a.editor || a.editor.refs.length === 1)) {
                const { min } = tokenBounds(first, s),
                    max = resizeHandle(first, s)
                // No toque, a alça só vale no arraste e perde para o centro do token.
                const grab = (handle: Point) =>
                        e.intent ? e.intent === "drag" && onHandle(handle, first.position, p, zoom()) : near(handle, p),
                    resizing = grab(max)
                if (resizing || grab({ x: first.position.x, y: min.y - 18 / zoom() })) {
                    group = [first]
                    mode = resizing ? "resize" : "rotate"
                    shift = e.shiftKey
                    return true
                }
            }
            const drag = e.intent === "drag",
                multiple = e.ctrlKey || e.metaKey
            if (a.editor) {
                mixed = beginSelection(a.editor, a.items, a.grid, p, zoom(), multiple && !drag, stamp, a.owner, e.intent, clear, a.hand, selection)
                if (mixed) return true
            }
            const reach = TOUCH_REACH / zoom()
            const hit = drag
                ? touchToken(a.selected, p, s, reach)
                : e.intent
                  ? touchToken(a.items, p, s, reach)
                  : hitTestToken(a.items, p, s)
            // Um dedo fora do que está selecionado move a câmera; com Múltipla, abre a caixa de seleção.
            if (a.hand ? !hit?.canMove : !hit && drag && !multiple) {
                start = undefined
                return false
            }
            if (!hit) {
                mode = "box"
                a.select([])
                return true
            }
            const inside = a.selected.some((t) => t.id === hit.id)
            if (multiple && !drag) {
                a.select((inside ? a.selected.filter((t) => t.id !== hit.id) : [...a.selected, hit]).map((t) => t.id))
                return true
            }
            const chosen = inside ? [hit, ...a.selected.filter((t) => t.id !== hit.id)] : [hit]
            a.select(chosen.map((t) => t.id))
            // Um token por grupo: os demais membros só acompanham, mesmo travados.
            group = leaders(chosen, (t) => t.canMove)
            if (group.every((t) => t.canMove)) mode = "move"
            else if (chosen.length > 1) a.editor?.warn()
            return true
        },
        move,
        hover(p, e) {
            if (read().placing) {
                mode = "place"
                move(p, e)
            }
        },
        clicks() {
            const a = read()
            return !!a.hand && !a.placing && !a.blocked && !a.inactive
        },
        click(p, e) {
            const a = read()
            if (!tool.clicks?.()) return
            const hit = e.intent ? touchToken(a.items, p, a.grid.size, TOUCH_REACH / zoom()) : hitTestToken(a.items, p, a.grid.size),
                multiple = e.ctrlKey || e.metaKey
            if (!hit) {
                if (!multiple) a.select([])
            } else if (a.editor) a.editor.select(selectHit(a.editor.refs, tokenRef(hit), multiple))
            else a.select(selectHit(a.selected.map(tokenRef), tokenRef(hit), multiple).map((r) => r.id))
        },
        finish(p, e) {
            const a = read()
            if (mixed) {
                // Mesmo com recusa conhecida ou em trânsito, a soltura grava: a sala para o grupo no último ponto válido.
                if (!a.blocked && !mixed.click) {
                    mixed.move(p, e.shiftKey, true)
                    if (!mixed.full) driving?.end("unchanged")
                }
                if (cmd) a.send(cmd, true)
                return reset()
            }
            move(p, e)
            if (state.box && a.editor) {
                if (start && Math.hypot(p.x - start.x, p.y - start.y) * zoom() > 3)
                    a.editor.select(marquee(a.items, a.editor.items, a.grid, ...state.box))
            } else if (state.box) a.select(tokensInSelection(a.items, ...state.box, a.grid.size).map((t) => t.id))
            if (cmd?.action === "move" && (blocked || full || walled)) {
                const count = blocked ? accepted : path.length
                if (!full && count && !a.blocked) {
                    const origin = group[0].position,
                        { position, end, raw } = stopped(cmd.free, count)
                    const truncated = { ...cmd, position, path: path.slice(0, count) }
                    if (!raw) save(truncated, end)
                    else if (position.x !== origin.x || position.y !== origin.y) save({ ...truncated, free: true }, position)
                }
                if (!full && !a.blocked) driving?.end("unchanged")
                a.send(cmd, true)
                return reset()
            }
            if (cmd?.action === "move" && !full && sameDrop(group[0], a.grid, state.destination[0].position, cmd.free)) {
                driving?.end("unchanged")
                a.send(cmd, true)
                return reset()
            }
            if (cmd?.action === "edit" && unchanged(group[0], cmd.patch)) {
                a.send(cmd, true)
                return reset()
            }
            if (cmd && !a.blocked) {
                if (cmd.action === "move" && cmd.stamp) save(cmd, state.destination[0].position)
                else save(cmd.action === "move" && !cmd.stamp ? { ...cmd, position: state.destination[0].position } : cmd)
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
        release,
        /** Há um gesto de token em curso, e não um arraste da câmera. */
        engaged: () => !!start,
        /** Gesto das alças em curso: a luz e a visão seguem a forma confirmada até soltar. */
        handles: () => !!start && (mode === "resize" || mode === "rotate"),
        /** Shift apertado ou solto no meio do gesto das alças recalcula o encaixe na hora. */
        shift(down: boolean) {
            if (mode !== "resize" && mode !== "rotate") return
            if (shift === down || !last) return
            shift = down
            transform()
        },
        /** Ctrl ou ⌘ apertado ou solto no meio do arraste liga e desliga a régua, mesmo com o ponteiro parado. */
        measure(down: boolean) {
            if (!start || measuring === down) return
            measuring = down
            ruler()
            paint()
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
            ruler()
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
                    if (mode !== "resize" && mode !== "rotate") {
                        if (regrouped(t, current)) return true
                        // Só a visão de um acompanhante mudou: o arraste segue com quem ainda aparece.
                        if (t.groupId !== current.groupId && t.revision === current.revision)
                            group = group.map((i) => (i === t ? current : i))
                    }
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
            if (!stale && start && (mixed || mode === "move")) {
                const present = (t: View) => read().items.some((i) => i.id === t.id)
                state.local = state.local.filter(present)
                state.destination = state.destination.filter(present)
            }
            return stale
        },
    }
}
