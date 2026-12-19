import type { Point } from "../maps/geometry"
export interface TableTool {
    start(point: Point, event: PointerEvent): boolean
    move(point: Point): void
    finish(point: Point): void
    cancel(): void
    key?(event: KeyboardEvent): boolean
}
export function toolScope() {
    let active: TableTool | undefined, pointer: number | undefined
    function cancel() {
        if (pointer === undefined) return false
        pointer = undefined
        active?.cancel()
        return true
    }
    function clear() {
        cancel()
        active = undefined
    }
    return {
        cancel,
        clear,
        register(tool: TableTool) {
            clear()
            active = tool
            return () => {
                if (tool === active) clear()
            }
        },
        key(e: KeyboardEvent) {
            return active?.key?.(e)
        },
        dispatch(e: PointerEvent, p: Point) {
            if (pointer !== undefined) {
                if (pointer === e.pointerId) {
                    if (e.type === "pointerup") {
                        pointer = undefined
                        active?.finish(p)
                    } else active?.move(p)
                }
                return true
            }
            if (e.type === "pointerdown" && active?.start(p, e)) {
                pointer = e.pointerId
                return true
            }
            return false
        },
    }
}
