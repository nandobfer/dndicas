import type { Point } from "../maps/geometry"
export interface TableTool {
    priority?: boolean
    releaseDrag?(point: Point): boolean
    tokenAt?(point: Point): boolean
    start(point: Point, event: PointerEvent): boolean
    move(point: Point, event: PointerEvent): void
    finish(point: Point, event: PointerEvent): void
    hover?(point: Point, event: PointerEvent): void
    cancel(): void
    key?(event: KeyboardEvent): boolean
}
export function toolScope() {
    let active: TableTool | undefined, pointer: number | undefined
    let down: { point: Point; event: PointerEvent } | undefined
    const tools = new Set<TableTool>()
    function cancel() {
        if (pointer === undefined) return false
        pointer = undefined
        down = undefined
        const current = active
        active = undefined
        current?.cancel()
        return true
    }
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
        dispatch(e: PointerEvent, p: Point) {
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
                for (const tool of [...tools].sort((a, b) => Number(!!b.priority) - Number(!!a.priority)))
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
