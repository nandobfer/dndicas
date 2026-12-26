import type { RouteSceneView } from "./types"

/** O que um caminho muda em relação ao roteiro, para "Só diferenças" e para andar entre elas (DND-175). */
export const isDifferent = (scene: RouteSceneView) => scene.mode !== "keep" || scene.minutes !== scene.before || scene.moved.length > 0 || scene.lost.length > 0

/** Cenas diferentes em algum dos caminhos comparados, na ordem da história. */
export function differences(lists: readonly (readonly RouteSceneView[])[]): string[] {
    const changed = new Set(lists.flatMap((list) => list.filter(isDifferent).map((scene) => scene.id)))
    return alignedScenes(lists).filter((id) => changed.has(id))
}

/** As cenas de todos os caminhos numa ordem só: a nova de um deles entra onde ela está nele. */
export function alignedScenes(lists: readonly (readonly RouteSceneView[])[]): string[] {
    const order: string[] = []
    for (const list of lists) {
        let at = 0
        for (const { id } of list) {
            const known = order.indexOf(id)
            if (known < 0) order.splice(at++, 0, id)
            else at = known + 1
        }
    }
    return order
}

/** A diferença anterior ou a seguinte a partir da cena à vista; nas pontas, dá a volta. */
export function stepDifference(order: readonly string[], changed: readonly string[], from: string | null, step: 1 | -1): string | null {
    if (!changed.length) return null
    const at = from === null ? -1 : order.indexOf(from)
    const position = (id: string) => order.indexOf(id)
    const next = step > 0 ? changed.find((id) => position(id) > at) : changed.findLast((id) => at >= 0 && position(id) < at)
    return next ?? (step > 0 ? changed[0]! : changed.at(-1)!)
}
