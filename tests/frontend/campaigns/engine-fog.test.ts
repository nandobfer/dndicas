/** @vitest-environment happy-dom */
import { beforeEach, expect, it, vi } from "vitest"
import { classicCore } from "@/features/campaigns/engine/classic"
import { TableFog } from "@/features/campaigns/engine/fog"
import { FOG_PERIOD_MS, FogUsage } from "@/features/campaigns/engine/fog-telemetry"
import { CheckedUsage } from "@/features/campaigns/engine/telemetry"
import type { EngineCore } from "@/features/vtt-engine/contracts"
import { EngineRuntime } from "@/features/vtt-engine/runtime"

const pixels = Uint8ClampedArray.of(200, 100, 50, 255, 9, 9, 9, 255),
    mask = Uint8ClampedArray.of(0, 0, 0, 255, 0, 0, 0, 0),
    right = classicCore.fog.darken(pixels, mask)
let now = 0,
    preference = "auto"
beforeEach(() => {
    preference = "auto"
    now = 5000
    vi.spyOn(performance, "now").mockImplementation(() => now)
})
async function table(darken = vi.fn(classicCore.fog.darken)) {
    const release = vi.fn(),
        core = { ...classicCore, kind: "rust", version: "t", memory: () => 0, problem: () => null, fog: { ...classicCore.fog, darken, release } } as unknown as EngineCore,
        usage = new FogUsage(),
        checks = new CheckedUsage("fog"),
        runtime = new EngineRuntime({ classic: classicCore, load: async () => core, preference: () => preference, onFailure: (failure: never) => checks.failure(failure) } as never)
    const fog = new TableFog(runtime, usage, checks)
    // A primeira conta pede o motor e responde no clássico.
    fog.open().darken(pixels, mask, false)
    await vi.waitFor(() => expect(runtime.snapshot()).toMatchObject({ version: "t" }))
    return { fog, usage, checks, darken, release, runtime, core }
}

it("compõe igual nos dois motores e confere com o clássico no máximo uma vez por segundo", async () => {
    const { fog, usage, checks, darken, release } = await table(),
        scene = fog.open()
    for (let i = 0; i < 5; i++) expect(scene.darken(pixels, mask, i === 4)).toEqual(right)
    now += FOG_PERIOD_MS + 1
    scene.darken(pixels, mask, false)
    expect(darken).toHaveBeenCalledTimes(6)
    await vi.waitFor(() => expect(checks.snapshot()).toMatchObject({ compared: 2, diverged: 0 }))
    await vi.waitFor(() => expect(usage.snapshot().rust).toMatchObject({ refined: 1, windows: 2, blocks: { count: 6 } }))
    scene.release()
    scene.release()
    expect(release).toHaveBeenCalledOnce()
})
it("divergência: responde o clássico e tudo o que o Rust compôs antes deixa de valer, em toda camada aberta", async () => {
    let wrong = false
    const { fog, checks, usage } = await table(
        vi.fn((p: Uint8ClampedArray, m: Uint8ClampedArray) => {
            const out = classicCore.fog.darken(p, m)
            if (wrong) out[0]++
            return out
        }),
    )
    const [a, b] = [fog.open(), fog.open()]
    a.darken(pixels, mask, false)
    b.darken(pixels, mask, false)
    const [before, other] = [a.origin, b.origin]
    expect([a.holds(before), b.holds(other)]).toEqual([true, true])
    wrong = true
    now += 1001
    expect(a.darken(pixels, mask, false)).toEqual(right)
    expect([a.holds(before), b.holds(other), a.holds(a.origin)]).toEqual([false, false, true])
    await vi.waitFor(() => expect(checks.snapshot()).toMatchObject({ diverged: 1, failures: 1 }))
    await vi.waitFor(() => expect(usage.snapshot().dropped).toBe(1))
})
it("nova tentativa solta o núcleo substituído com a camada ainda aberta, e só ele", async () => {
    const { fog, runtime, release, core } = await table(),
        next = { ...core, fog: { ...core.fog, release: vi.fn() } },
        inner = runtime as unknown as { options: { load: () => Promise<EngineCore> }; listeners: Set<unknown> },
        before = inner.listeners.size,
        scene = fog.open()
    scene.darken(pixels, mask, false)
    inner.options.load = async () => next
    expect(release).not.toHaveBeenCalled()
    await runtime.retry()
    expect(release).toHaveBeenCalledOnce()
    expect(scene.darken(pixels, mask, false)).toEqual(right)
    expect(next.fog.release).not.toHaveBeenCalled()
    scene.release()
    expect([release, next.fog.release].map((f) => vi.mocked(f).mock.calls.length)).toEqual([1, 1])
    // Fechada, a camada não escuta mais o motor.
    expect(inner.listeners.size).toBe(before)
})
it("nova tentativa no meio de uma medição: a névoa solta o núcleo antigo sem esperar o gesto, que segue nele", async () => {
    const { fog, runtime, release, core } = await table(),
        next = { ...core, fog: { ...core.fog, release: vi.fn() } },
        scene = fog.open()
    scene.darken(pixels, mask, false)
    ;(runtime as unknown as { options: { load: () => Promise<EngineCore> } }).options.load = async () => next
    runtime.begin(["measurement"])
    await runtime.retry()
    expect(release).toHaveBeenCalledOnce()
    expect(runtime.use("measurement", (used) => used)).toBe(core)
    scene.darken(pixels, mask, false)
    runtime.end(["measurement"])
    expect(runtime.use("measurement", (used) => used)).toBe(next)
    expect(next.fog.release).not.toHaveBeenCalled()
    scene.release()
    // O antigo já tinha saído da camada: fechar não volta a ele.
    expect(release).toHaveBeenCalledOnce()
    expect(next.fog.release).toHaveBeenCalledOnce()
})
it("escolha pelo clássico não chama o Rust", async () => {
    const { fog, darken } = await table()
    preference = "classic"
    expect(fog.open().darken(pixels, mask, false)).toEqual(right)
    expect(darken).not.toHaveBeenCalled()
})
it("com a aba oculta não mede", () => {
    const usage = new FogUsage(),
        hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true)
    usage.composed("rust", 1, false)
    hidden.mockRestore()
    expect(usage.snapshot().rust.blocks).toBeFalsy()
})
