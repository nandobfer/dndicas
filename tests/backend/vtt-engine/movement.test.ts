/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { classicCore } from "@/features/campaigns/engine/classic"
import { COMPARE_MS } from "@/features/campaigns/engine/collision"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import type { MovePreview } from "@/features/campaigns/table/realtime/motion"
import { newToken, type View } from "@/features/campaigns/tokens/schema"
import type { EngineCore, MoverBatch } from "@/features/vtt-engine/contracts"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "./fake-wasm"
import { checkMovement, mover } from "./movement-vectors"

type Fake = Record<string, (...n: number[]) => number>
/** Troca uma função do binário de mentira por outra que ainda pode chamar a original. */
function patched(name: string, make: (real: (...n: number[]) => number) => (...n: number[]) => unknown) {
    const base = fakeExports() as unknown as Fake
    return createWasmCore({ ...base, [name]: make(base[name]) } as unknown as WebAssembly.Exports)
}
const batch = (sequence: number, patch: Partial<MoverBatch> = {}): MoverBatch => ({ sequence, replace: false, upserts: [], removed: [], ...patch })
const pair = [mover([1, 7, 0, 0, 1, 1]), mover([2, 7, 10, 0, 1, 1])]

describe.each([["clássico", () => classicCore], ["adaptador WASM", () => createWasmCore(fakeExports())]] as const)("cena em movimento: %s", (_, make) => {
    it("responde exatamente o que está nos vetores", () => checkMovement(make()))
    it("lote repetido ou antigo não muda nada, e o inválido não deixa posição pela metade", () => {
        const space = make().movement.open(),
            places = () => (space.grab([{ key: 1, position: { x: 0, y: 0 } }]), space.carry({ x: 0, y: 0 }))
        expect(space.apply(batch(2, { replace: true, upserts: pair }))).toBe(true)
        const moved = [mover([2, 7, 99, 99, 1, 1])]
        expect([space.apply(batch(2, { upserts: moved })), space.apply(batch(1, { upserts: moved }))]).toEqual([false, false])
        for (const bad of [
            batch(3, { upserts: [...moved, mover([3, 0, NaN, 0, 1, 1])] }),
            batch(3, { upserts: [...moved, mover([3, 0, 0, 0, 0, 1])] }),
            batch(3, { upserts: [...moved, ...moved] }),
            batch(3, { upserts: moved, removed: [42] }),
        ])
            expect(() => space.apply(bad)).toThrow(expect.objectContaining({ reason: "result" }))
        expect(places()).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }])
        expect(space.apply(batch(3, { removed: [2] }))).toBe(true)
        expect(places()).toEqual([{ x: 0, y: 0 }])
        expect(() => space.grab([{ key: 2, position: { x: 0, y: 0 } }])).toThrow()
        space.clear()
        expect(() => space.grab([{ key: 1, position: { x: 0, y: 0 } }])).toThrow()
    })
})

describe("adaptador da movimentação", () => {
    it("um binário sem movimentação continua servindo ao resto", () => {
        const old = createWasmCore(fakeExports({ meridiano_capability: (code: number) => Number(code < 3), meridiano_movement_apply: undefined }))
        expect((["grid", "measurement", "collision", "movement"] as const).map((c) => old.problem(c))).toEqual([null, null, null, "capability"])
    })
    it("o teste curto pega um binário que responde errado", () => {
        expect(createWasmCore(fakeExports()).problem("movement")).toBeNull()
        expect(patched("meridiano_movement_carry", (real) => (x, y) => real(x + 1, y)).problem("movement")).toBe("artifact")
    })
    it("recusa contagem errada e endereço fora da memória", () => {
        const wrong = (name: string, value: number) => patched(name, () => () => value).movement.open()
        for (const address of [0, 4, 1 << 30]) expect(() => wrong("meridiano_movement_buffer", address).apply(batch(1, { replace: true, upserts: pair }))).toThrow()
        for (const count of [-1, 0, 3, 1.5]) {
            const space = wrong("meridiano_movement_grab", count)
            space.apply(batch(1, { replace: true, upserts: pair }))
            expect(() => space.grab([{ key: 1, position: { x: 0, y: 0 } }]), String(count)).toThrow(expect.objectContaining({ reason: "result" }))
        }
    })
    it("uma cena por vez: a anterior não responde pela nova", () => {
        const core = createWasmCore(fakeExports()),
            old = core.movement.open()
        core.movement.open()
        expect(() => old.apply(batch(1, { replace: true, upserts: pair }))).toThrow()
        expect(() => old.clear()).not.toThrow()
    })
})

describe("movimentação da mesa", () => {
    let engine: TableEngine, leave: () => void
    const mount = (core: EngineCore) => {
        leave?.()
        engine = new TableEngine(async () => core)
        leave = engine.enter()
        return engine.runtime.request()
    }
    beforeEach(() => localStorage.clear())
    afterEach(() => {
        leave()
        vi.restoreAllMocks()
    })
    const token = (id: string, x: number, groupId?: string): View => ({
        ...newToken({ kind: "pseudo", name: id }, id, 1, { x, y: 35 }, 1), color: "#fff", canMove: true, canFrame: false, ...(groupId ? { groupId } : {}),
    })
    const xs = (views: View[]) => Object.fromEntries(views.map((t) => [t.id, t.position.x]))
    const kind = () => engine.runtime.kind("movement")

    it("a cena entra uma vez; depois só vai o que mudou, e mover não reenvia nada", async () => {
        const apply = vi.fn()
        await mount(patched("meridiano_movement_apply", (real) => (...n) => (apply(...n), real(...n))))
        apply.mockClear()
        const view = engine.movement.view("a"),
            items = [token("a", 0, "g"), token("b", 10, "g"), ...Array.from({ length: 50 }, (_, i) => token(`t${i}`, i))],
            group = [items[0]]
        view.begin()
        for (let x = 1; x <= 20; x++) expect(xs(view.carry(items, group, { x, y: 0 }))).toEqual({ a: x, b: 10 + x })
        expect(apply.mock.calls).toEqual([[1, 1, 52, 0]])
        // Um token mudou de lugar e outro saiu da visão.
        const next = items.filter((t) => t.id !== "t3").map((t) => (t.id === "b" ? { ...t, position: { x: 12, y: 35 } } : t))
        expect(xs(view.carry(next, group, { x: 1, y: 0 }))).toEqual({ a: 1, b: 13 })
        // Lista nova com o mesmo conteúdo não gera lote.
        view.carry(next.map((t) => ({ ...t })), group, { x: 2, y: 0 })
        expect(apply.mock.calls.slice(1)).toEqual([[2, 0, 1, 1]])
        view.end()
    })
    it("outra cena, perspectiva ou acesso começa do zero", async () => {
        const apply = vi.fn()
        await mount(patched("meridiano_movement_apply", (real) => (...n) => (apply(...n), real(...n))))
        const items = [token("a", 0)]
        for (const scope of ["andar 1", "andar 2"]) {
            apply.mockClear()
            const view = engine.movement.view(scope)
            view.begin()
            view.carry(items, items, { x: 1, y: 0 })
            view.end()
            expect(apply.mock.calls).toEqual([[1, 1, 1, 0]])
            view.discard()
        }
    })
    it("falha no meio do arraste: o clássico assume no mesmo lugar, e o arraste conta uma vez", async () => {
        let broken = false
        await mount(patched("meridiano_movement_carry", (real) => (...n) => {
            if (broken) throw new Error("trap")
            return real(...n)
        }))
        const view = engine.movement.view("a"),
            items = [token("a", 0, "g"), token("b", 10, "g")],
            group = [items[1]],
            cmd = {}
        view.begin()
        expect([xs(view.carry(items, group, { x: 5, y: 0 })), kind()]).toEqual([{ b: 15, a: 5 }, "rust"])
        broken = true
        expect([xs(view.carry(items, group, { x: 6, y: 0 })), kind()]).toEqual([{ b: 16, a: 6 }, "classic"])
        view.sent(cmd)
        view.end()
        engine.movementUsage.settle(cmd, "confirmed")
        engine.movementUsage.settle(cmd, "refused")
        const { rust, classic, recovered, failures, fallbacks } = engine.movementUsage.snapshot()
        expect([rust.started, rust.confirmed, rust.refused, classic.started, recovered, failures, fallbacks]).toEqual([1, 1, 0, 0, 1, 1, 1])
        expect([engine.runtime.snapshot().movement.phase, engine.runtime.snapshot().grid.phase]).toEqual(["failed", "ready"])
    })
    it("divergência: vale o clássico, e a conferência é uma por segundo", async () => {
        let wrong = false
        await mount(patched("meridiano_movement_carry", (real) => (x, y) => real(wrong ? x + 1 : x, y)))
        let clock = 10_000
        vi.spyOn(performance, "now").mockImplementation(() => clock)
        const view = engine.movement.view("a"),
            items = [token("a", 0)]
        view.begin()
        for (let x = 1; x < 5; x++) view.carry(items, items, { x, y: 0 })
        expect(engine.movementUsage.snapshot()).toMatchObject({ compared: 1, diverged: 0 })
        wrong = true
        clock += COMPARE_MS
        expect(xs(view.carry(items, items, { x: 9, y: 0 }))).toEqual({ a: 9 })
        expect(engine.movementUsage.snapshot()).toMatchObject({ compared: 2, diverged: 1 })
        expect(engine.runtime.snapshot().movement).toMatchObject({ phase: "failed", reason: "divergence" })
        view.end()
    })
    it("arrastes alheios: cada quadro entra uma vez e sai quando chega, sem pedir carregamento", async () => {
        const follow = vi.fn(),
            unfollow = vi.fn(),
            base = fakeExports() as unknown as Fake
        const load = vi.fn(async () => createWasmCore({
            ...base,
            meridiano_movement_follow: (...n: number[]) => (follow(...n), base.meridiano_movement_follow(...n)),
            meridiano_movement_unfollow: (n: number) => (unfollow(n), base.meridiano_movement_unfollow(n)),
        } as unknown as WebAssembly.Exports))
        leave?.()
        engine = new TableEngine(load)
        leave = engine.enter()
        const frame = (at: number, x: number): MovePreview => ({
            session: "s", memberId: "m", kind: "move", sequence: 1, campaignId: "c", sceneId: "s", version: 1, at,
            items: [{ id: "a", revision: 1, position: { x: x + 65, y: 0 } }, { id: "solto", revision: 1, position: { x: 7, y: 7 } }],
            sources: [{ key: "luz", position: { x: x + 165, y: 0 } }],
            from: new Map([["a", { x, y: 0 }], ["luz", { x: x + 100, y: 0 }]]),
        } as unknown as MovePreview)
        const seen = (frames: MovePreview[]) => frames.map((f) => [...f.items.map((i) => i.position.x), ...(f.sources ?? []).map((s) => s.position.x)])
        const a = frame(1000, 0),
            b = frame(1020, 500)
        expect(seen(engine.movement.glide([a], 1010))).toEqual([[10, 7, 110]])
        expect(load).not.toHaveBeenCalled()
        await engine.runtime.request()
        follow.mockClear()
        unfollow.mockClear()
        expect(seen(engine.movement.glide([a, b], 1030))).toEqual([[30, 7, 130], [510, 7, 610]])
        expect(seen(engine.movement.glide([b, a], 1040))).toEqual([[520, 7, 620], [40, 7, 140]])
        expect(follow).toHaveBeenCalledTimes(2)
        // `a` chegou: sai do núcleo e passa a valer como veio.
        expect(engine.movement.glide([a, b], 1070)[0]).toBe(a)
        expect(unfollow).toHaveBeenCalledTimes(1)
        expect(follow).toHaveBeenCalledTimes(2)
        const done = [a, b]
        expect(engine.movement.glide(done, 5000)).toBe(done)
    })
    it("sair da mesa solta a cena e encerra o arraste aberto como cancelado", async () => {
        const clear = vi.fn()
        await mount(patched("meridiano_movement_clear", (real) => () => (clear(), real())))
        const view = engine.movement.view("a"),
            items = [token("a", 0)]
        view.begin()
        view.carry(items, items, { x: 1, y: 0 })
        clear.mockClear()
        engine.movement.release()
        expect(clear).toHaveBeenCalled()
        expect(engine.movementUsage.snapshot().rust).toMatchObject({ started: 1, cancelled: 1 })
    })
})
