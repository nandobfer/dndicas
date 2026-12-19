import { add, type Point } from "../../maps/geometry"
import type { Ref, Group } from "./schema"
export function copySelection(targets: Ref[], center: Point, size: number) {
    let last: Point | undefined,
        n = 0
    return (at: Point): Group => {
        n = last?.x === at.x && last.y === at.y ? n + 1 : 0
        last = at
        return { action: "paste", targets, delta: add(add(at, center, -1), { x: size, y: size }, n) }
    }
}
