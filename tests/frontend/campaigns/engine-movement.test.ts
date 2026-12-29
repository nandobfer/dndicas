/** @vitest-environment happy-dom */
import { QueryClient } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { Editor } from "@/features/campaigns/table/editor/interaction"
import { TableSession, interpolate } from "@/features/campaigns/table/realtime/session"
import { tokenTool, type Actions } from "@/features/campaigns/tokens/interaction"
import { newToken, type Board, type View } from "@/features/campaigns/tokens/schema"
import { newShape } from "@/features/campaigns/drawings/geometry"
import type { Campaign } from "@/features/campaigns/types"
import type { EngineCore } from "@/features/vtt-engine/contracts"
import { setEnginePreference } from "@/features/vtt-engine/preferences"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "../../backend/vtt-engine/fake-wasm"

vi.mock("@/lib/api", () => ({ api: {} }))
const token = (id: string, x: number, patch: Partial<View> = {}): View => ({
    ...newToken({ kind: "pseudo", name: id }, id, 1, { x, y: 35 }, 1), color: "#fff", canMove: true, canFrame: false, ...patch,
})
let engine: TableEngine, leave: () => void, load: ReturnType<typeof vi.fn<() => Promise<EngineCore>>>, broken: boolean, carries: ReturnType<typeof vi.fn>
beforeEach(() => {
    localStorage.clear()
    for (const c of ["grid", "measurement", "collision", "movement"] as const) setEnginePreference(c, "auto")
    broken = false
    const base = fakeExports() as unknown as Record<string, (...n: number[]) => number>
    carries = vi.fn((...n: number[]) => {
        if (broken) throw new Error("trap")
        return base.meridiano_movement_carry(...n)
    })
    load = vi.fn(async () => createWasmCore({ ...base, meridiano_movement_carry: carries } as unknown as WebAssembly.Exports))
    engine = new TableEngine(load)
    leave = engine.enter()
})
afterEach(() => leave())

const scene = (scope: string, items: View[]) => {
    const view = engine.movement.view(scope)
    view.confirm({ items, revision: 1 })
    return view
}
function table(items: View[], patch: Partial<Actions> = {}, scope = "cena") {
    const actions = {
        movement: scene(scope, items), stamp: "s", items, selected: [] as View[], grid: initialGrid, owner: true, blocked: false, pan: false,
        select: vi.fn(), send: vi.fn(), commit: vi.fn(), escape: vi.fn(), shortcut: vi.fn(), warnPath: vi.fn(), ...patch,
    }
    const t = tokenTool(() => actions, vi.fn(), () => 1)
    const at = (type: string, x: number, y: number, init: PointerEventInit) => [{ x, y }, new PointerEvent(type, init)] as const
    return {
        ...t, actions,
        down: (x = 40, y = 40) => t.tool.start(...at("pointerdown", x, y, {})),
        move: (x: number, y = 40, shiftKey = true) => t.tool.move(...at("pointermove", x, y, { shiftKey })),
        up: (x: number, y = 40, shiftKey = true) => t.tool.finish(...at("pointerup", x, y, { shiftKey })),
        xs: () => Object.fromEntries(t.state.local.map((i) => [i.id, i.position.x])),
        goal: () => Object.fromEntries(t.state.destination.map((i) => [i.id, i.position.x])),
    }
}
const kind = () => engine.runtime.kind("movement")
const counts = () => {
    const { rust, classic } = engine.movementUsage.snapshot()
    return { rust, classic }
}
const group = () => [token("a", 35, { groupId: "g" }), token("b", 105.5, { groupId: "g", canMove: false }), token("c", 385)]

describe.each(["classic", "rust"] as const)("arraste no motor %s", (motor) => {
    beforeEach(async () => {
        setEnginePreference("movement", motor)
        if (motor === "rust") await engine.runtime.request()
        carries.mockClear()
    })
    afterEach(() => expect(carries.mock.calls.length > 0).toBe(motor === "rust"))

    it("leva o grupo com o acompanhante travado, encaixa o condutor e grava só ele", () => {
        const t = table(group())
        t.down()
        t.move(100, 40, false)
        expect(t.xs()).toEqual({ a: 95, b: 165.5 })
        expect(t.goal()).toEqual({ a: 105, b: 175.5 })
        t.up(100, 40, false)
        expect(t.actions.commit).toHaveBeenCalledOnce()
        expect(vi.mocked(t.actions.commit).mock.calls[0][0]).toMatchObject({ action: "move", targets: [{ id: "a", revision: 1 }] })
        expect(t.state.local).toEqual([])
    })
    it("Shift solta livre", () => {
        const t = table(group())
        t.down()
        t.move(100)
        expect(t.goal()).toEqual({ a: 95, b: 165.5 })
    })
    it("Esc, voltar à origem e a interrupção do ponteiro não gravam", () => {
        const t = table(group())
        for (const stop of [() => t.tool.cancel(), () => t.up(40)]) {
            t.down()
            t.move(200)
            t.move(40)
            stop()
        }
        expect(t.actions.commit).not.toHaveBeenCalled()
        expect(counts()[motor]).toMatchObject({ started: 2, cancelled: 1, unchanged: 1, confirmed: 0 })
    })
    it("o acompanhante que sai da visão deixa a prévia sem parar o arraste", () => {
        const t = table(group())
        t.down()
        t.move(100)
        t.actions.items = t.actions.items.filter((i) => i.id !== "b")
        t.move(110)
        expect(t.xs()).toEqual({ a: 105 })
    })
    it("a seleção mista anda como um conjunto, e o comando leva um alvo por grupo", () => {
        const items = group(),
            drawing = { id: "d", revision: 1, author: "m", shape: newShape("line", [{ x: 300, y: 300 }, { x: 320, y: 320 }])! },
            commit = vi.fn()
        const editor = {
            items: [drawing], refs: [{ type: "token", id: "a", revision: 1 }, { type: "drawing", id: "d", revision: 1 }], snap: "none", busy: false,
            select: vi.fn(), canEdit: () => true, commit, edit: vi.fn(), warn: vi.fn(), preview: vi.fn(),
        } as unknown as Editor
        const t = table(items, { editor, selected: [items[0]] })
        t.down()
        t.move(100)
        expect(t.xs()).toEqual({ a: 95, b: 165.5 })
        t.up(100)
        expect(commit).toHaveBeenCalledOnce()
        const [cmd] = commit.mock.calls[0]
        expect(cmd).toMatchObject({ action: "move", delta: { x: 60, y: 0 } })
        expect(cmd.targets.map((r: { id: string }) => r.id).sort()).toEqual(["a", "d"])
        engine.movementUsage.settle(cmd, "confirmed")
        expect(counts()[motor]).toMatchObject({ started: 1, confirmed: 1 })
    })
})

it("abrir a mesa e clicar não carregam; o motor novo só entra no arraste seguinte", async () => {
    const t = table(group())
    t.down()
    t.up(40)
    expect(load).not.toHaveBeenCalled()
    t.down()
    t.move(100)
    await engine.runtime.request()
    carries.mockClear()
    t.move(120)
    expect([t.xs(), kind(), carries.mock.calls.length]).toEqual([{ a: 115, b: 185.5 }, "classic", 0])
    t.up(120)
    t.down()
    t.move(100)
    expect(kind()).toBe("rust")
    t.tool.cancel()
})
it("o Rust que falha no meio não salta nem duplica o comando", async () => {
    await engine.runtime.request()
    const t = table(group())
    t.down()
    t.move(100)
    broken = true
    t.move(110)
    expect([t.xs(), kind()]).toEqual([{ a: 105, b: 175.5 }, "classic"])
    t.up(110)
    expect(t.actions.commit).toHaveBeenCalledOnce()
    expect(engine.runtime.snapshot().collision.phase).toBe("ready")
})
it("trocar de cena no meio encerra o gesto, e o seguinte não vê nada da anterior", async () => {
    await engine.runtime.request()
    const t = table(group())
    t.down()
    t.move(100)
    t.release()
    t.tool.cancel()
    // Os mesmos ids em outro andar, sem o grupo.
    const next = table([token("a", 35), token("b", 700)], {}, "outro andar")
    next.down()
    next.move(100)
    expect(next.xs()).toEqual({ a: 95 })
    next.tool.cancel()
})
it("outra perspectiva da mesma cena abre um estado vazio, mesmo sem a anterior ter saído", async () => {
    const core = await load(),
        open = vi.spyOn(core.movement, "open")
    load.mockResolvedValue(core)
    await engine.runtime.request()
    const drag = (scope: string) => {
        const t = table(group(), {}, scope)
        t.down()
        t.move(100)
        t.tool.cancel()
    }
    drag("mestre")
    drag("mestre")
    expect(open).toHaveBeenCalledTimes(1)
    drag("ver como Ana")
    expect(open).toHaveBeenCalledTimes(2)
})
it("o observador vê o mesmo trajeto nos dois motores, com a luz no instante do token e uma conta por quadro", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 10_000 })
    try {
        await engine.runtime.request()
        const client = new QueryClient(),
            room = new TableSession({ id: "c", me: { userId: "p", role: "player" } } as Campaign, "s", 1, client, vi.fn()),
            glide = vi.fn(engine.movement.glide)
        room.ready = true
        room.bindCanvas(vi.fn(), undefined, undefined, glide)
        client.setQueryData(room.key, { version: 1, revision: 1, conflicts: [], items: [token("a", 0)] } as Board)
        room.receive({
            type: "frame", member: "q", session: "g", sequence: 1, items: [{ id: "a", revision: 1, position: { x: 130, y: 35 } }],
            sources: [{ key: "k", position: { x: 230, y: 35 } }],
        } as never)
        glide.mockClear()
        for (const elapsed of [10, 32.5, 64, 65, 200]) {
            room.beginFrame(10_000 + elapsed)
            const [{ items, sources }] = room.motion(),
                x = interpolate({ x: 0, y: 0 }, { x: 130, y: 0 }, elapsed).x
            expect([items[0].position.x, sources![0].position.x]).toEqual([x, interpolate({ x: 100, y: 0 }, { x: 230, y: 0 }, elapsed).x])
            // As demais camadas do quadro recebem a mesma lista.
            expect(room.motion()).toBe(room.motion())
            room.movedSources()
        }
        expect(glide).toHaveBeenCalledTimes(4)
        room.disconnect()
        client.clear()
    } finally {
        vi.useRealTimers()
    }
})
