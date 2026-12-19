import type { DiceType } from "../types"
export type Group = { id: string; die: DiceType; pair: boolean }
export function previewLayout(groups: Group[], w: number, h: number) {
    const wide = groups.some((g) => g.pair) ? 2 : 1
    let size = 0,
        cols = 1
    for (let n = 1; n <= groups.length; n++) {
        const fit = Math.min(110, w / n / wide, h / Math.ceil(groups.length / n))
        if (fit >= size) {
            size = fit
            cols = n
        }
    }
    return groups.map((group, i) => {
        const row = Math.floor(i / cols),
            length = Math.min(cols, groups.length - row * cols)
        const x = w / 2 + ((i % cols) - (length - 1) / 2) * size * wide,
            y = h / 2 + (row - (Math.ceil(groups.length / cols) - 1) / 2) * size
        const types: DiceType[] = group.pair ? [group.die, group.die === "d100" ? "d10" : "d20"] : [group.die]
        return {
            ...group,
            x,
            y,
            width: size * types.length,
            height: size,
            models: types.map((type, j) => ({
                type,
                key: group.id + ":" + j,
                x: x + (j - (types.length - 1) / 2) * size * 0.88,
                y,
                size: size * 0.87,
                angle: 0,
            })),
        }
    })
}
export type Target = ReturnType<typeof previewLayout>[number]["models"][number]
