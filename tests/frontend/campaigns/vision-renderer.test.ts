import { expect, it } from "vitest"
import { darken } from "@/features/campaigns/vision/light-mask"
it("escurece só os pontos lembrados", () => {
    const pixels = new Uint8ClampedArray([255, 0, 17, 255, 255, 0, 17, 255])
    darken(pixels, new Uint8ClampedArray([0, 0, 0, 255, 0, 0, 0, 0]))
    expect([...pixels]).toEqual([38, 42, 52, 255, 0, 0, 0, 0])
})
