import type { Point } from "../maps/geometry"
import type { ToolEvent } from "./touch"
export interface TableTool {
    priority?: boolean
    /** Tempo, em ms, que o dedo parado espera antes de começar o arraste. Sem ele, só o movimento começa. */
    dwell?(): number | undefined
    /** `false` reserva o dedo parado para a ferramenta, sem abrir o menu de contexto. */
    hold?(): boolean
    releaseDrag?(point: Point): boolean
    tokenAt?(point: Point): boolean
    start(point: Point, event: ToolEvent): boolean
    move(point: Point, event: ToolEvent): void
    finish(point: Point, event: ToolEvent): void
    hover?(point: Point, event: ToolEvent): void
    /** `true`: espera um clique. Só então a câmera aguarda o limite de arraste e `click` é chamado. */
    clicks?(): boolean
    /** Botão esquerdo solto sem arrastar, quando nenhuma ferramenta capturou o gesto. */
    click?(point: Point, event: ToolEvent): void
    cancel(): void
    /** Segundo dedo no meio do gesto: descarta só o trecho em curso. Sem ele, vale `cancel`. */
    pause?(): void
    /** Interrupção do aparelho (página oculta, giro, cancelamento do sistema): descarta também o rascunho feito no toque. */
    interrupt?(): void
    key?(event: KeyboardEvent): boolean
}
export function toolScope() {
    let active: TableTool | undefined, pointer: number | undefined
    let down: { point: Point; event: ToolEvent } | undefined
    const tools = new Set<TableTool>()
    const ranked = () => [...tools].sort((a, b) => Number(!!b.priority) - Number(!!a.priority))
    function release(leave: (tool: TableTool) => void) {
        if (pointer === undefined) return false
        pointer = undefined
        down = undefined
        const current = active
        active = undefined
        if (current) leave(current)
        return true
    }
    const cancel = () => release((tool) => tool.cancel())
    function remove(tool: TableTool) {
        if (active === tool && pointer !== undefined) cancel()
        if (active === tool) active = undefined
        tools.delete(tool)
    }
    function clear() {
        cancel()
        active = undefined
        tools.clear()
    }
    return {
        cancel,
        clear,
        active: () => pointer !== undefined,
        pause: () => release((tool) => (tool.pause ? tool.pause() : tool.cancel())),
        interrupt() {
            cancel()
            for (const tool of tools) tool.interrupt?.()
        },
        hold: () => [...tools].every((tool) => tool.hold?.() !== false),
        dwell: () => ranked().reduce<number | undefined>((ms, tool) => ms ?? tool.dwell?.(), undefined),
        /** Substitui o conjunto de ferramentas (contrato histórico de uma única ferramenta ativa). */
        register(tool: TableTool) {
            clear()
            tools.add(tool)
            return () => remove(tool)
        },
        /** Compõe uma ferramenta adicional sem remover as já registradas. */
        add(tool: TableTool) {
            tools.add(tool)
            return () => remove(tool)
        },
        key(e: KeyboardEvent) {
            for (const tool of [...tools].reverse().sort((a, b) => Number(!!b.priority) - Number(!!a.priority)))
                if (tool.key?.(e)) return true
            return false
        },
        clicks: () => [...tools].some((tool) => !!tool.clicks?.()),
        click(p: Point, e: ToolEvent) {
            for (const tool of ranked()) tool.click?.(p, e)
        },
        dispatch(e: ToolEvent, p: Point) {
            if (pointer !== undefined) {
                if (pointer === e.pointerId) {
                    if (down && active?.releaseDrag?.(p)) {
                        const origin = down
                        down = undefined
                        const token = [...tools].find((tool) => tool.tokenAt?.(origin.point))
                        if (token && token.start(origin.point, origin.event)) {
                            active.cancel()
                            active = token
                        }
                    }
                    if (e.type === "pointerup") {
                        down = undefined
                        pointer = undefined
                        active?.finish(p, e)
                    } else active?.move(p, e)
                }
                return true
            }
            if (e.type === "pointermove") {
                for (const tool of tools) tool.hover?.(p, e)
                return false
            }
            if (e.type === "pointerdown") {
                for (const tool of ranked())
                    if (tool.start(p, e)) {
                        active = tool
                        down = tool.releaseDrag ? { point: p, event: e } : undefined
                        pointer = e.pointerId
                        return true
                    }
            }
            return false
        },
    }
}
