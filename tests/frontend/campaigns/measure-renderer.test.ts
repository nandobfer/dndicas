/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { drawVisual } from "@/features/campaigns/tools/renderer"
import { initialOptions } from "@/features/campaigns/tools/measurements"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { Frame } from "@/features/campaigns/maps/renderer"

it.each(["cone", "radius", "beam", "area", "ruler"] as const)("aplica espessura e opacidade da medição %s", (mode) => {
    const stroke = vi.fn(),
        fill = vi.fn()
    const ctx = new Proxy(
        {
            lineWidth: 0,
            globalAlpha: 1,
            measureText: () => ({ width: 30 }),
            stroke() {
                stroke(this.lineWidth, this.globalAlpha)
            },
            fill() {
                fill(this.globalAlpha)
            },
        },
        { get: (target, key) => Reflect.get(target, key) ?? vi.fn() },
    ) as unknown as CanvasRenderingContext2D
    const frame = { grid: initialGrid, camera: { zoom: 2 } } as Frame
    const visual = {
        kind: "measure" as const,
        options: { ...initialOptions, mode },
        points: [
            { x: 0, y: 0 },
            { x: 50, y: 0 },
        ],
    }
    drawVisual(ctx, frame, { at: 0, memberId: "p", visual }, { memberId: "p", name: "Ana", color: "#ffffff", stroke: 9, opacity: 0.5 })
    expect(stroke.mock.calls[0]).toEqual([9, 0.5])
    if (mode !== "ruler") expect(fill.mock.calls[0]).toEqual([0.09])
})
