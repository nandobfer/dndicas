/** @vitest-environment happy-dom */
import { QueryClient } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import { fragments } from "@/features/campaigns/vision/reconciliation"
import { tokenTool } from "@/features/campaigns/tokens/interaction"
import { newToken, type Board, type View } from "@/features/campaigns/tokens/schema"
import type { Campaign } from "@/features/campaigns/types"
import type { Wall } from "@/features/campaigns/vision/scene"
import type { EngineCore } from "@/features/vtt-engine/contracts"
import { setEnginePreference } from "@/features/vtt-engine/preferences"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "../../backend/vtt-engine/fake-wasm"

const hero: View = {
    ...newToken({ kind: "npc", npcId: "n", name: "Luz" }, "a", 1, { x: 35, y: 35 }, 1),
    color: "#ffffff", canMove: true, canFrame: false,
}
/** Parede vertical curta: dá para contornar por baixo. */
const wall: Wall = [200, 0, 200, 100]
let engine: TableEngine, leave: () => void, load: ReturnType<typeof vi.fn<() => Promise<EngineCore>>>, broken: boolean, asked: ReturnType<typeof vi.fn>
beforeEach(() => {
    localStorage.clear()
    for (const c of ["grid", "measurement", "collision", "movement"] as const) setEnginePreference(c, "auto")
    broken = false
    const base = fakeExports() as unknown as Record<string, (...n: number[]) => number>
    asked = vi.fn((...n: number[]) => {
        if (broken) throw new Error("trap")
        return base.meridiano_collision_prefix(...n)
    })
    load = vi.fn(async () => createWasmCore({ ...base, meridiano_collision_prefix: asked } as unknown as WebAssembly.Exports))
    engine = new TableEngine(load)
    leave = engine.enter()
})
afterEach(() => leave())

function table(over: { owner?: boolean; walls?: Wall[]; voids?: Wall[]; items?: View[] } = {}) {
    const items = over.items ?? [hero]
    const actions = {
        walls: over.owner ? undefined : engine.collision.walls(over.walls ?? [wall], over.voids),
        stamp: "s", items, selected: [items[0]], grid: initialGrid, owner: !!over.owner, blocked: false, pan: false,
        select: vi.fn(), send: vi.fn(), commit: vi.fn(), escape: vi.fn(), shortcut: vi.fn(), warnPath: vi.fn(),
    }
    const t = tokenTool(() => actions, vi.fn(), () => 1)
    const at = (type: string, x: number, y: number, shiftKey = true) => [{ x, y }, new PointerEvent(type, { shiftKey })] as const
    return {
        ...t, actions,
        down: () => t.tool.start(...at("pointerdown", 40, 40)),
        move: (x: number, y = 40) => t.tool.move(...at("pointermove", x, y)),
        up: (x: number, y = 40, shift = true) => t.tool.finish(...at("pointerup", x, y, shift)),
        x: (id = "a") => t.state.local.find((i) => i.id === id)?.position.x,
    }
}
const kind = () => engine.runtime.kind("collision")

describe.each(["classic", "rust"] as const)("arraste de jogador no motor %s", (motor) => {
    beforeEach(async () => {
        setEnginePreference("collision", motor)
        if (motor === "rust") await engine.runtime.request()
        // Sem o teste curto do carregamento.
        asked.mockClear()
    })
    afterEach(() => expect(asked.mock.calls.length > 0).toBe(motor === "rust"))

    it("para na parede, contorna e grava o caminho feito", () => {
        const t = table()
        t.down()
        t.move(150)
        t.move(300)
        expect([t.x(), kind()]).toEqual([145, motor])
        t.move(150, 250)
        t.move(300, 250)
        expect(t.x()).toBe(295)
        t.up(300, 250)
        expect(t.actions.commit).toHaveBeenCalledOnce()
        expect(t.actions.commit.mock.calls[0][0]).toMatchObject({ stamp: "s", path: [{ x: 110, y: 0 }, { x: 110, y: 210 }, { x: 260, y: 210 }, { x: 260, y: 210 }] })
    })
    it("a beirada do vazio também barra", () => {
        const t = table({ walls: [], voids: [wall] })
        t.down()
        t.move(150)
        t.move(300)
        expect(t.x()).toBe(145)
    })
    it("o encaixe do outro lado da parede não vale: fica o último ponto permitido", () => {
        const t = table()
        t.down()
        t.move(150)
        t.move(300)
        t.up(300, 40, false)
        expect(t.actions.commit.mock.calls[0]).toEqual([expect.objectContaining({ position: { x: 145, y: 35 }, free: true }), { x: 145, y: 35 }])
    })
    it("só o token pego colide; quem vem no grupo segue junto", () => {
        const mate = { ...hero, id: "b", position: { x: 170, y: 35 }, groupId: "g" }
        const t = table({ items: [{ ...hero, groupId: "g" }, mate] })
        t.down()
        t.move(100)
        expect([t.x("a"), t.x("b")]).toEqual([95, 230])
    })
    it("voltar à origem ou apertar Esc não grava nada", () => {
        const t = table()
        t.down()
        t.move(150)
        t.move(40)
        t.up(40)
        t.down()
        t.move(150)
        t.tool.cancel()
        expect(t.actions.commit).not.toHaveBeenCalled()
        expect(t.state.local).toEqual([])
    })
})

it("o mestre atravessa sem consultar nem carregar a colisão", () => {
    const t = table({ owner: true })
    t.down()
    t.move(300)
    expect(t.x()).toBe(295)
    expect(load).not.toHaveBeenCalled()
})
it("abrir a mesa e clicar não carregam; o primeiro arraste carrega, e o motor novo só entra no seguinte", async () => {
    const t = table()
    t.down()
    t.up(40)
    expect(load).not.toHaveBeenCalled()
    t.down()
    t.move(150)
    await engine.runtime.request()
    expect(load).toHaveBeenCalledOnce()
    // O teste curto do carregamento já consultou o binário; daqui em diante, só o arraste.
    asked.mockClear()
    t.move(300)
    expect([t.x(), kind(), asked.mock.calls.length]).toEqual([145, "classic", 0])
    t.up(300)
    t.down()
    t.move(160)
    expect(kind()).toBe("rust")
})
it("trocar a preferência no meio do arraste só vale no próximo", async () => {
    await engine.runtime.request()
    const t = table()
    t.down()
    t.move(100)
    setEnginePreference("collision", "classic")
    t.move(150)
    expect(kind()).toBe("rust")
    t.tool.cancel()
    expect(kind()).toBe("classic")
})
it("falha do Rust durante o arraste: mesmo trajeto, um só comando", async () => {
    await engine.runtime.request()
    const t = table()
    t.down()
    t.move(150)
    broken = true
    t.move(300)
    expect([t.x(), kind()]).toEqual([145, "classic"])
    t.move(150, 250)
    t.up(300, 250)
    expect(t.actions.commit).toHaveBeenCalledOnce()
    expect(t.actions.commit.mock.calls[0][0].path).toEqual([{ x: 110, y: 0 }, { x: 110, y: 210 }, { x: 260, y: 210 }])
    expect(engine.collisionUsage.snapshot()).toMatchObject({ failures: 1, fallbacks: 1 })
})
it("a porta que fecha vale no arraste seguinte, com a geometria nova", async () => {
    await engine.runtime.request()
    const t = table({ walls: [] })
    t.down()
    t.move(300)
    expect(t.x()).toBe(295)
    t.tool.cancel()
    t.actions.walls = engine.collision.walls([wall])
    t.down()
    t.move(150)
    t.move(300)
    expect(t.x()).toBe(145)
})

it("trocar as paredes ou sair da mesa solta o índice anterior no Rust", async () => {
    const clear = vi.fn(),
        own = new TableEngine(async () => createWasmCore({ ...(fakeExports() as object), meridiano_collision_clear: clear } as unknown as WebAssembly.Exports)),
        exit = own.enter()
    await own.runtime.request()
    clear.mockClear()
    const check = (walls: Wall[]) => {
        const field = own.collision.walls(walls)
        field.begin?.()
        field.prefix([{ position: { x: 0, y: 0 }, size: 1 }] as never, [{ x: 10, y: 0 }], 70, { x: 0, y: 0 })
    }
    check([wall])
    check([wall])
    expect(clear).not.toHaveBeenCalled()
    check([[300, 0, 300, 100]])
    expect(clear).toHaveBeenCalledOnce()
    exit()
    expect(clear).toHaveBeenCalledTimes(2)
})

it("cada nova tentativa solta o índice do núcleo anterior, sem mexer no gesto em andamento", async () => {
    const clears: ReturnType<typeof vi.fn>[] = [],
        own = new TableEngine(async () => {
            const clear = vi.fn(),
                core = createWasmCore({ ...(fakeExports() as object), meridiano_collision_clear: clear } as unknown as WebAssembly.Exports)
            clear.mockClear()
            clears.push(clear)
            return core
        }),
        exit = own.enter(),
        field = own.collision.walls([wall]),
        ask = () => field.prefix([{ position: { x: 0, y: 0 }, size: 1 }] as never, [{ x: 10, y: 0 }], 70, { x: 0, y: 0 }),
        calls = () => clears.map((clear) => clear.mock.calls.length)
    await own.runtime.request()
    field.begin()
    ask()
    field.end()
    await own.runtime.retry()
    expect(calls()).toEqual([1, 0])
    field.begin()
    ask()
    // Tentar de novo no meio do arraste: o motor preso a ele segue inteiro até soltar.
    await own.runtime.retry()
    ask()
    expect(calls()).toEqual([1, 0, 0])
    field.end()
    expect(calls()).toEqual([1, 1, 0])
    exit()
})

it("a animação entre dois quadros não atravessa a parede e aparece no Diagnóstico, sem arraste local", async () => {
    const client = new QueryClient(),
        room = new TableSession({ id: "c", me: { userId: "u" }, members: [] } as unknown as Campaign, "s", 1, client, vi.fn()),
        crosses = vi.fn(engine.collision.crosses)
    room.ready = true
    room.bindCanvas(vi.fn(), undefined, crosses)
    const receive = (m: object) => room.receive(m as Parameters<TableSession["receive"]>[0])
    const board: Board = { version: 1, revision: 1, conflicts: [], items: [hero], vision: { shared: true, empty: false, walls: [wall] } }
    fragments({ board, revision: 1 }, 1).forEach(receive)
    const now = vi.spyOn(Date, "now")
    const frame = (sequence: number, x: number, at: number) => {
        now.mockReturnValue(at)
        receive({ type: "frame", member: "p", session: "g", sequence, items: [{ id: "a", revision: 1, position: { x, y: 35 } }] })
    }
    const shown = (at: number) => {
        now.mockReturnValue(at)
        room.beginFrame(at)
        return room.motion().flatMap((f) => f.items).find((i) => i.id === "a")?.position.x
    }
    frame(1, 100, 1_000_000)
    shown(1_001_000)
    frame(2, 300, 1_001_000)
    // Do outro lado da parede: salta direto, sem ponto intermediário.
    expect(shown(1_001_001)).toBe(300)
    expect(crosses).toHaveBeenCalledWith([wall], undefined, { x: 100, y: 35 }, { x: 300, y: 35 })
    frame(3, 320, 1_002_000)
    // Sem parede no trecho: anda até o destino.
    expect(shown(1_002_001)).toBeLessThan(320)
    // Um teste por quadro recebido, com o índice montado uma vez.
    const { crossings, operations, passages } = engine.diagnostics.snapshot()
    expect([crossings.bands.small?.count, crossings.indexing?.count]).toEqual([3, 1])
    // Não se mistura com o arraste, não troca o motor em uso nem manda carregar.
    expect([operations.collision, passages.classic.indexing]).toEqual([{ classic: null, rust: null }, null])
    expect(engine.runtime.snapshot().collision.effective).toBeNull()
    expect(load).not.toHaveBeenCalled()
    engine.clear()
    expect(engine.diagnostics.snapshot().crossings.bands.small).toBeNull()
    now.mockRestore()
    client.clear()
})
