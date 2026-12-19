import { it, expect, vi } from "vitest"
import { drawCombat } from "@/features/campaigns/tokens/combat-renderer"
it("desenha o anel ativo e barras proporcionais sem perder a transformação", () => {
    const ctx = {
        save: vi.fn(),
        restore: vi.fn(),
        rotate: vi.fn(),
        stroke: vi.fn(),
        beginPath: vi.fn(),
        ellipse: vi.fn(),
        setLineDash: vi.fn(),
        fillRect: vi.fn(),
        strokeText: vi.fn(),
        fillText: vi.fn(),
    }
    drawCombat(
        ctx as unknown as CanvasRenderingContext2D,
        {
            name: "A",
            id: "x",
            kind: "character",
            public: true,
            edit: true,
            hp: { max: 25, current: 15, temp: 3 },
            conditions: ["prone"],
            tokens: [],
            active: true,
            focus: true,
        },
        100,
        100,
        1,
        true,
        0,
    )
    expect(ctx.ellipse).toHaveBeenCalled()
    expect(ctx.fillRect.mock.calls.map((x) => x[2])).toEqual([102, 60, 12])
    expect(ctx.fillText).toHaveBeenCalled()
    expect(ctx.restore).toHaveBeenCalledTimes(2)
})
