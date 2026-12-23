import { expect, it } from "vitest"
import { perception } from "@/features/campaigns/vision/perception"
import { maskRaw } from "@/features/campaigns/vision/raster"
import { expected, grid, scenes, size } from "./light-scenes"

it.each(scenes)("a máscara do jogador mantém os valores de referência: $name", ({ name, items, walls, ambient }) => {
    const { data, night } = maskRaw(perception(items, walls, grid, ambient, "j"), [0, 0, size.width, size.height])
    for (const [point, value] of Object.entries(expected[name])) {
        const [x, y] = point.split(",").map(Number),
            i = (y * size.width + x) * 4
        expect([...data.subarray(i, i + 4), night?.[i + 3] ? 1 : 0], point).toEqual(value)
    }
})
