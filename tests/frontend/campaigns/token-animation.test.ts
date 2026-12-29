/** @vitest-environment happy-dom */
import { it, expect, vi, afterEach } from "vitest"
import { imagePool } from "@/features/campaigns/tokens/animation"
import { newToken } from "@/features/campaigns/tokens/schema"
import { drawToken } from "@/features/campaigns/tokens/renderer"
import type { Frame } from "@/features/campaigns/maps/renderer"
const item = {
    ...newToken({ kind: "npc", name: "Lua", npcId: "a" }, "a", 1, { x: 1, y: 1 }, 0),
    image: "/a",
    gif: true,
    canFrame: false,
    canMove: true,
    color: "#123456",
}
afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
})
it("aborta a leitura do GIF ao perder a visibilidade e aceita descarte repetido", async () => {
    const fetch = vi.fn(() => new Promise(() => {}))
    vi.stubGlobal("fetch", fetch)
    const paint = vi.fn(),
        pool = imagePool(paint, vi.fn())
    pool.get(item)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    const args = fetch.mock.calls[0] as unknown as [string, RequestInit]
    pool.retain(new Set())
    expect(args[1].signal?.aborted).toBe(true)
    pool.destroy()
    expect(paint).not.toHaveBeenCalled()
})
it("o retrato conta na memória da mesa até o token sair da visão", async () => {
    vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(async function (this: HTMLImageElement) {
        Object.defineProperties(this, { naturalWidth: { value: 10 }, naturalHeight: { value: 5 } })
    })
    const held = { resize: vi.fn(), shown: vi.fn(), release: vi.fn() },
        track = vi.fn(() => held),
        paint = vi.fn(),
        pool = imagePool(paint, vi.fn(), track)
    pool.get({ ...item, gif: false })
    await vi.waitFor(() => expect(paint).toHaveBeenCalled())
    expect(track).toHaveBeenCalledExactlyOnceWith("token", 200)
    pool.retain(new Set())
    pool.destroy()
    expect(held.release).toHaveBeenCalledOnce()
})
it("redesenha o anel com a cor atual e usa iniciais sem retrato", () => {
    const ctx = {
        save: vi.fn(),
        restore: vi.fn(),
        translate: vi.fn(),
        rotate: vi.fn(),
        beginPath: vi.fn(),
        ellipse: vi.fn(),
        clip: vi.fn(),
        fill: vi.fn(),
        fillText: vi.fn(),
        stroke: vi.fn(),
        strokeText: vi.fn(),
        strokeStyle: "",
    }
    for (const color of ["#153f40", "#cc77aa"]) {
        drawToken(
            ctx as unknown as CanvasRenderingContext2D,
            { ...item, color, image: undefined, layer: "objects" },
            { grid: { size: 70 }, camera: { zoom: 1 } } as Frame,
            imagePool(vi.fn(), vi.fn()),
        )
        expect(ctx.strokeStyle).toBe(color)
    }
    expect(ctx.ellipse).toHaveBeenCalledTimes(2)
    expect(ctx.fillText).toHaveBeenCalledTimes(2)
})
