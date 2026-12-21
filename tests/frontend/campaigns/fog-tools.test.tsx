/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { gesture } from "@/features/campaigns/exploration/interaction"
import { act, renderHook } from "@testing-library/react"
import { useCampaignExploration, type FogProps } from "@/features/campaigns/hooks/useCampaignExploration"
import type { TableTool } from "@/features/campaigns/table/extensions"
vi.mock("@/lib/api", () => ({ api: {} }))
function polygonEditor() {
    let tool: TableTool
    const command = vi.fn()
    const control = {
        addTool(t: TableTool) {
            tool = t
            return vi.fn()
        },
        register: () => vi.fn(),
        invalidate: vi.fn(),
    }
    const room = { ready: true, sceneId: "a", command }
    const hook = renderHook(
        (revision: number) =>
            useCampaignExploration(
                {
                    room,
                    control,
                    map: { width: 100, height: 100 },
                    board: {
                        version: 1,
                        barriers: { stamp: "s" },
                        vision: { ambient: { manualFog: true }, fogRevision: revision },
                    },
                } as unknown as FogProps,
                true,
                "players",
                "polygon",
                3,
                false,
            ),
        { initialProps: 1 },
    )
    const click = (x: number, y: number) => tool.start({ x, y }, new PointerEvent("pointerdown"))
    return { hook, click, room, command, cancel: () => tool.cancel() }
}
it("usa a revisão recebida antes do primeiro vértice com a ferramenta aberta", async () => {
    const { hook, click, command } = polygonEditor()
    hook.rerender(2)
    click(1, 2)
    click(8, 2)
    click(1, 8)
    await act(async () => hook.result.current.finish())
    expect(command).toHaveBeenCalledWith("exploration", expect.objectContaining({ revision: 2 }), expect.any(String))
    hook.unmount()
})
it("descarta a revisão do polígono cancelado e captura a atual no próximo gesto", async () => {
    const { hook, click, command, cancel } = polygonEditor()
    click(5, 5)
    hook.rerender(2)
    cancel()
    click(1, 2)
    hook.rerender(3)
    click(8, 2)
    click(1, 8)
    await act(async () => hook.result.current.finish())
    expect(command).toHaveBeenCalledWith("exploration", expect.objectContaining({ revision: 2 }), expect.any(String))
    hook.unmount()
})
it("preserva revisão e vértices durante movimentos e cancela a seleção quando muda a cena", async () => {
    const { hook, click, room, command } = polygonEditor()
    click(1, 2)
    click(8, 2)
    room.sceneId = "b"
    hook.rerender(2)
    click(1, 8)
    hook.result.current.finish()
    expect(command).not.toHaveBeenCalled()
    click(1, 2)
    click(8, 2)
    hook.rerender(3)
    click(1, 8)
    await act(async () => hook.result.current.finish())
    expect(command).toHaveBeenCalledWith(
        "exploration",
        expect.objectContaining({
            revision: 2,
            shape: {
                kind: "polygon",
                points: [
                    { x: 1, y: 2 },
                    { x: 8, y: 2 },
                    { x: 1, y: 8 },
                ],
            },
        }),
        expect.any(String),
    )
    hook.unmount()
})
it("envia o pincel apenas ao soltar e cancela a prévia com Esc", () => {
    const submit = vi.fn(),
        e = new PointerEvent("pointerdown"),
        p = { x: 1, y: 2 }
    const { tool } = gesture("brush", 3, { width: 12, height: 20 }, vi.fn(), () => submit)
    tool.start(p, e)
    tool.move(p, e)
    tool.key?.(new KeyboardEvent("keydown", { key: "Escape" }))
    tool.finish(p, e)
    expect(submit).not.toHaveBeenCalled()
    tool.start(p, e)
    tool.finish({ x: 20, y: 21 }, e)
    expect(submit).toHaveBeenCalledWith({
        kind: "brush",
        radius: 3,
        points: [p, { x: 12, y: 20 }],
    })
})
it("polígono só confirma com três vértices", () => {
    const submit = vi.fn(),
        e = new PointerEvent("pointerdown")
    const { tool, complete } = gesture("polygon", 3, { width: 12, height: 20 }, vi.fn(), () => submit)
    for (const p of [
        { x: 1, y: 2 },
        { x: 8, y: 2 },
        { x: 1, y: 8 },
    ]) {
        tool.start(p, e)
        tool.finish(p, e)
    }
    expect(submit).not.toHaveBeenCalled()
    complete()
    expect(submit).toHaveBeenCalledOnce()
})
