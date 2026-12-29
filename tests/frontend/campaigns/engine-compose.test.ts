/** @vitest-environment happy-dom */
import { beforeEach, expect, it, vi } from "vitest"
import { classicCore } from "@/features/campaigns/engine/classic"
import { TableCompose } from "@/features/campaigns/engine/compose"
import { ComposeUsage } from "@/features/campaigns/engine/compose-telemetry"
import { CheckedUsage } from "@/features/campaigns/engine/telemetry"
import { EngineFailure, type ComposeView, type EngineCore } from "@/features/vtt-engine/contracts"
import { EngineRuntime } from "@/features/vtt-engine/runtime"

const before: ComposeView = { width: 40, height: 30, x: 0, y: 0, zoom: 1, density: 1 },
    now = { ...before, x: 6 },
    right = classicCore.compose.plan(before, now, [])
let clock = 0,
    preference = "auto"
beforeEach(() => {
    preference = "auto"
    clock = 5000
    vi.spyOn(performance, "now").mockImplementation(() => clock)
})
function table(plan = vi.fn(classicCore.compose.plan)) {
    const core = { ...classicCore, kind: "rust", version: "t", memory: () => 0, problem: () => null, compose: { plan } } as unknown as EngineCore,
        checks = new CheckedUsage("compose"),
        load = vi.fn(async () => core),
        runtime = new EngineRuntime({ classic: classicCore, load, preference: () => preference, onFailure: (failure: never) => checks.failure(failure) } as never)
    return { scene: new TableCompose(runtime, new ComposeUsage(), checks).open(), checks, load, runtime, plan }
}
async function ready(plan?: ReturnType<typeof table>["plan"]) {
    const mesa = table(plan)
    await mesa.runtime.request()
    return mesa
}

it("abrir a mesa não pede o Rust; mover a câmera pede e, até ele chegar, tudo é desenhado inteiro", async () => {
    const { scene, load, runtime } = table()
    expect(scene.begin(false)).toBeUndefined()
    expect(load).not.toHaveBeenCalled()
    expect(scene.begin(true)).toBeUndefined()
    expect(load).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(runtime.snapshot().compose.phase).toBe("ready"))
    expect(scene.holds(scene.begin(false)!)).toBe(true)
    expect(scene.plan(before, now, [])).toEqual(right)
})
it("no Clássico não há plano: a referência é o desenho completo", async () => {
    const { scene } = await ready()
    const planner = scene.begin(true)!
    preference = "classic"
    expect(scene.holds(planner)).toBe(false)
    expect(scene.begin(true)).toBeUndefined()
    expect(scene.plan(before, now, [])).toBeNull()
})
it("confere com o clássico no máximo uma vez por segundo", async () => {
    const { scene, checks } = await ready()
    for (let i = 0; i < 5; i++) scene.plan(before, now, [])
    clock += 1001
    scene.plan(before, now, [])
    expect(checks.snapshot()).toMatchObject({ compared: 2, diverged: 0 })
})
it.each([
    ["divergência", () => ({ ...right, dx: 5 }), 1],
    ["falha", () => { throw new EngineFailure("execution") }, 0],
] as const)("%s: volta ao desenho completo, só nesta capacidade, até nova tentativa", async (_, answer, diverged) => {
    const { scene, checks, runtime, plan } = await ready(vi.fn(answer))
    const planner = scene.begin(true)!
    expect(scene.plan(before, now, [])).toBeNull()
    expect(scene.holds(planner)).toBe(false)
    expect(scene.begin(true)).toBeUndefined()
    expect(checks.snapshot()).toMatchObject({ diverged, failures: 1, fallbacks: 1 })
    expect(runtime.snapshot()).toMatchObject({ compose: { phase: "failed" }, fog: { phase: "ready" } })
    plan.mockImplementation(classicCore.compose.plan)
    await runtime.retry()
    expect(scene.begin(true)).toBeDefined()
    expect(scene.plan(before, now, [])).toEqual(right)
})
it("entrega cada quadro válido a quem acompanha a fluidez, sem a conferência, e a falha dele não chega ao desenho", async () => {
    const { runtime, checks } = await ready(),
        observer = { scene: vi.fn(), frame: vi.fn() },
        scene = new TableCompose(runtime, new ComposeUsage(), checks, observer).open(),
        part = { full: false, regions: 1, area: 10, reused: 5 }
    expect(observer.scene).toHaveBeenCalledOnce()
    scene.begin(true)
    scene.done(2, 17, [part])
    expect(observer.frame).toHaveBeenLastCalledWith({ kind: "rust", ms: 2, waited: 17, moved: true, full: false })
    preference = "classic"
    scene.begin(false)
    observer.frame.mockImplementation(() => {
        throw Error("sinal")
    })
    expect(() => scene.done(4, 17, [{ ...part, full: true }])).not.toThrow()
    expect(observer.frame).toHaveBeenLastCalledWith({ kind: "classic", ms: 4, waited: 17, moved: false, full: true })
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true)
    scene.done(4, 17, [part])
    hidden.mockRestore()
    expect(observer.frame).toHaveBeenCalledTimes(2)
    scene.close()
})
