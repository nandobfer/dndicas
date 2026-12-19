/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { createToolInteraction, type ToolActions } from "@/features/campaigns/tools/interaction"
import { initialOptions } from "@/features/campaigns/tools/measurements"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { defaults } from "@/features/campaigns/drawings/schema"
it("F fixa o ponto e Backspace remove apenas o vértice intermediário", () => {
    const update = vi.fn(),
        end = vi.fn(),
        commit = vi.fn(),
        a = {
            mode: "measure",
            options: { ...initialOptions, mode: "path", snap: false },
            grid: initialGrid,
            style: defaults,
            drawKind: "line",
            begin: vi.fn(),
            update,
            end,
            commit,
            zoom: () => 1,
        } as unknown as ToolActions
    const { tool } = createToolInteraction(() => a),
        e = new PointerEvent("pointermove", { shiftKey: true }),
        p = { x: 5, y: 3 },
        q = { x: 8, y: 8 }
    tool.start(p, e)
    tool.move({ x: 6, y: 6 }, e)
    tool.key?.(new KeyboardEvent("keydown", { code: "KeyF" }))
    tool.move(q, e)
    tool.key?.(new KeyboardEvent("keydown", { key: "Backspace" }))
    expect(update.mock.lastCall?.[0].points).toEqual([p, q])
    tool.cancel()
    expect(end).toHaveBeenCalledOnce()
    a.mode = "draw"
    tool.start(p, e)
    tool.move(q, e)
    tool.cancel()
    expect(commit).not.toHaveBeenCalled()
    tool.start(p, e)
    tool.finish(q, e)
    expect(commit).toHaveBeenCalledOnce()
})
