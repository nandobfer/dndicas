/** @vitest-environment happy-dom */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { useLayoutEffect, useState } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { TableDiceOverlay } from "@/features/campaigns/components/dice/TableDiceOverlay"
import { DiceContext, useCampaignDice } from "@/features/campaigns/hooks/useCampaignDice"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import { MeasureEngineContext } from "@/features/campaigns/hooks/useTableEngine"
import { limitQuality, setQuality } from "@/features/campaigns/table/quality"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import type { Campaign } from "@/features/campaigns/types"
import { getDiceBoxPoolStats, resetDiceBoxPoolForTests, type DiceBoxConstructor } from "@/features/dice-roller/dice-box-loader"
import { useTableDice } from "@/features/dice-roller/components/table-dice-fab"
import { rollDice } from "@/features/dice-roller/server/dice-engine"
import { VISUAL_TIMEOUT_MS } from "@/features/dice-roller/visual/dice-surface"

vi.mock("@/lib/api", () => ({ api: { get: vi.fn(async () => ({ data: { data: { items: [], more: false } } })) } }))

// Só o motor é falso: a superfície, os prazos e a recuperação são os reais.
const initialize = vi.fn<() => Promise<void>>()
const animate = vi.fn<(notation: string) => Promise<void>>()
const disableShadows = vi.fn()
class Engine {
    diceList: object[] = []
    initialize = initialize
    enableShadows = vi.fn()
    disableShadows = disableShadows
    detachFromGroups = vi.fn()
    clearDice() {
        this.diceList.length = 0
    }
    removeDie(die: object) {
        this.diceList.splice(this.diceList.indexOf(die), 1)
    }
    roll(notation: string, options: { onSpawned: () => void }) {
        this.diceList.push({ getFaceValue: () => ({ value: parseInt(notation.split("@")[1]) }) })
        options.onSpawned()
        return animate(notation)
    }
}

const dwellMs = 5000
const campaign = (role: string) => ({ id: "c", me: { id: "m", userId: "p", role, primaryColor: "#eeeeee" } }) as Campaign
const entry = (sequence: number, value: number) => ({
    sequence,
    author: { name: `Pessoa ${sequence}`, memberId: "m", primaryColor: "#fedcba" },
    result: rollDice({ terms: [{ dice: "d20", quantity: 1 }], mode: "normal", modifier: 3 }, { randomInt: () => value }),
})
type Row = ReturnType<typeof entry>

let room: TableSession
/** Rolagens que a mesa ainda apresenta. É por elas que a fila de pedidos espera (DND-187). */
let shown: string[], leave: () => void
/** Faz o papel do botão global de dados, que expande a barra recolhida. */
function Expand() {
    const dice = useTableDice()
    return dice ? <button onClick={(e) => dice.expand(e.currentTarget)}>Expandir dados</button> : null
}
type Extra = { engine?: TableEngine; control?: Control }
function Table({ engine, control }: Extra) {
    const dice = useCampaignDice(room.campaign, room),
        [staged, stage] = useState(true)
    useLayoutEffect(() => {
        shown = dice.shown.map((row) => row.result.rollId)
        leave = () => stage(false)
    })
    return (
        <MeasureEngineContext.Provider value={engine ?? null}>
            <DiceContext.Provider value={dice}>
                <div id="campaign-history-controls" />
                {staged && <TableDiceOverlay control={control} />}
                <Expand />
            </DiceContext.Provider>
        </MeasureEngineContext.Provider>
    )
}
async function setup(role = "owner", extra: Extra = {}) {
    const client = new QueryClient()
    room = new TableSession(campaign(role), "s", 1, client, vi.fn())
    room.ready = true
    render(
        <QueryClientProvider client={client}>
            <Table {...extra} />
        </QueryClientProvider>,
    )
    await advance(0)
}
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
async function receive(...rows: Row[]) {
    act(() => rows.forEach((row) => room.receive({ type: "dice-result", entry: row })))
    await advance(0)
}
const cards = () => [...document.querySelectorAll<HTMLElement>("[data-launch]")]
const card = (row: Row) => cards().find((element) => element.dataset.launch === row.result.rollId)
const total = (row: Row) => card(row)?.querySelector("b")?.textContent
function expectNoNotice() {
    expect(document.body).not.toHaveTextContent(/indispon/i)
}
function expectOfficial(row: Row) {
    expect(total(row)).toBe(String(row.result.total))
    expect(card(row)).not.toHaveTextContent("Rolando…")
    expectNoNotice()
}

beforeEach(() => {
    vi.useFakeTimers()
    resetDiceBoxPoolForTests()
    initialize.mockReset().mockResolvedValue(undefined)
    animate.mockReset()
    disableShadows.mockReset()
    globalThis.__DNDICAS_DICE_BOX_LOADER__ = () => Engine as unknown as DiceBoxConstructor
})
afterEach(() => {
    cleanup()
    resetDiceBoxPoolForTests()
    globalThis.__DNDICAS_DICE_BOX_LOADER__ = undefined
    vi.unstubAllGlobals()
    vi.useRealTimers()
})

const failures = {
    "inicialização rejeitada": { arrange: () => initialize.mockRejectedValue(new Error("WebGL")), wait: 0 },
    "animação rejeitada": { arrange: () => animate.mockRejectedValueOnce(new Error("textura")), wait: 0 },
    "animação sem conclusão": { arrange: () => animate.mockReturnValueOnce(new Promise(() => {})), wait: VISUAL_TIMEOUT_MS },
}
const cases = (Object.keys(failures) as (keyof typeof failures)[]).flatMap((failure) => [
    { failure, role: "owner" },
    { failure, role: "player" },
])
it.each(cases)("$failure ($role): mostra só o número oficial e a rolagem seguinte anima sem aviso", async ({ failure, role }) => {
    const { arrange, wait } = failures[failure]
    arrange()
    await setup(role)
    expectNoNotice()

    const failed = entry(1, 7)
    await receive(failed)
    if (wait) {
        await advance(wait - 1)
        expect(card(failed)).toHaveTextContent("Rolando…")
        await advance(1)
    }
    expect(cards()).toHaveLength(1)
    expectOfficial(failed)
    await advance(dwellMs - 1)
    expectOfficial(failed)
    expect(shown).toEqual([failed.result.rollId])
    await advance(1)
    expect(cards()).toHaveLength(0)
    expect(shown).toEqual([])
    expectNoNotice()

    initialize.mockResolvedValue(undefined)
    animate.mockClear()
    let finish!: () => void
    animate.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    const next = entry(2, 12)
    await receive(next)
    expect(animate).toHaveBeenCalledOnce()
    expect(cards()).toHaveLength(1)
    expect(card(next)).toHaveTextContent("Rolando…")
    expectNoNotice()
    finish()
    await advance(0)
    expectOfficial(next)
    await advance(dwellMs)
    expect(cards()).toHaveLength(0)
    expectNoNotice()

    fireEvent.click(screen.getByRole("button", { name: "Histórico de rolagens" }))
    const history = [...document.querySelectorAll<HTMLElement>("[data-roll]")]
    expect(history.map((element) => element.dataset.roll).sort()).toEqual([failed, next].map((row) => row.result.rollId).sort())
})

it.each(["owner", "player"])("%s com dados preparados na barra: a prévia troca para miniaturas sem aviso, antes, durante e depois dos resultados", async (role) => {
    initialize.mockRejectedValue(new Error("WebGL"))
    await setup(role)
    fireEvent.click(screen.getByRole("button", { name: "Expandir dados" }))
    fireEvent.click(screen.getByRole("button", { name: "Adicionar d6" }))
    await advance(0)
    const expectThumbnails = () => {
        expect(document.querySelector('[data-preview="failed"]')).toBeTruthy()
        expect(document.querySelector('[data-unit] [style*="d6-body.png"]')).toBeTruthy()
        expectNoNotice()
    }
    // Só a prévia pediu motor: o palco oficial espera a primeira rolagem para pedir o dele.
    expect(initialize).toHaveBeenCalledOnce()
    expectThumbnails()

    const failed = entry(1, 7)
    await receive(failed)
    expect(cards()).toHaveLength(1)
    expect(initialize).toHaveBeenCalledTimes(2)
    expectOfficial(failed)
    expectThumbnails()
    await advance(dwellMs)
    expect(cards()).toHaveLength(0)
    expectThumbnails()

    // O motor volta: a rolagem seguinte anima e o rascunho aberto não ressuscita o aviso.
    initialize.mockResolvedValue(undefined)
    animate.mockResolvedValue(undefined)
    const next = entry(2, 12)
    await receive(next)
    expect(animate).toHaveBeenCalledOnce()
    expectOfficial(next)
    await advance(dwellMs)
    expect(cards()).toHaveLength(0)
    expectThumbnails()
})

it("com rolagens simultâneas, a que expira não interfere na que conclui", async () => {
    let finish!: () => void
    animate.mockReturnValueOnce(new Promise(() => {})).mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    await setup()
    const stuck = entry(1, 7),
        live = entry(2, 12)
    await receive(stuck)
    await advance(1000)
    await receive(live)
    await advance(VISUAL_TIMEOUT_MS - 1000)
    expectOfficial(stuck)
    expect(card(live)).toHaveTextContent("Rolando…")

    await advance(500)
    finish()
    await advance(0)
    expectOfficial(live)
    expectOfficial(stuck)
    await advance(dwellMs - 500)
    expect(card(stuck)).toBeUndefined()
    expectOfficial(live)
    await advance(500)
    expect(cards()).toHaveLength(0)
    expectNoNotice()
})

it("o palco que sai no meio da rolagem não deixa nada em apresentação", async () => {
    animate.mockReturnValueOnce(new Promise(() => {}))
    await setup("player")
    const row = entry(1, 7)
    await receive(row)
    expect(shown).toEqual([row.result.rollId])
    act(() => leave())
    expect(shown).toEqual([])
})

it("em repouso a mesa não reserva motor, e a qualidade Baixa no meio da rolagem conclui sem repetir", async () => {
    animate.mockReturnValue(new Promise(() => {}))
    await setup()
    expect(getDiceBoxPoolStats()).toEqual({ idle: 0, warming: 0, inUse: 0 })
    const live = entry(1, 7),
        next = entry(2, 12)
    await receive(live)
    expect(getDiceBoxPoolStats().inUse).toBe(1)
    expect(card(live)).toHaveTextContent("Rolando…")
    act(() => setQuality("low"))
    expectOfficial(live)
    expect(getDiceBoxPoolStats()).toEqual({ idle: 0, warming: 0, inUse: 0 })
    await receive(next, live)
    expectOfficial(next)
    expect(cards()).toHaveLength(2)
    expect(animate).toHaveBeenCalledOnce()
    await advance(dwellMs)
    expect(shown).toEqual([])
    act(() => setQuality("auto"))
    const back = entry(3, 5)
    await receive(back)
    expect(card(back)).toHaveTextContent("Rolando…")
    act(() => leave())
})

it("depois dos resultados e do repouso, o motor volta ao pool", async () => {
    animate.mockResolvedValue(undefined)
    await setup()
    const row = entry(1, 7)
    await receive(row)
    expectOfficial(row)
    await advance(dwellMs)
    expect(cards()).toHaveLength(0)
    await advance(dwellMs)
    expect(getDiceBoxPoolStats()).toEqual({ idle: 1, warming: 0, inUse: 0 })
})

it("rolagens demais ao mesmo tempo: as que não cabem mostram o total na hora", async () => {
    animate.mockReturnValue(new Promise(() => {}))
    await setup()
    const rows = Array.from({ length: 5 }, (_, i) => entry(i + 1, i + 2))
    await receive(...rows)
    expect(animate).toHaveBeenCalledTimes(4)
    for (const row of rows.slice(0, 4)) expect(card(row)).toHaveTextContent("Rolando…")
    expectOfficial(rows[4])
})

it("falta de memória: o palco conclui, a prévia vira miniatura e nenhum motor fica", async () => {
    animate.mockReturnValue(new Promise(() => {}))
    const engine = new TableEngine(),
        release = vi.fn(),
        resize = vi.fn(() => true),
        track = vi.fn(() => ({ resize, release, shown: vi.fn() }))
    await setup("owner", { engine, control: { track, onRest: () => () => {} } as unknown as Control })
    fireEvent.click(screen.getByRole("button", { name: "Expandir dados" }))
    fireEvent.click(screen.getByRole("button", { name: "Adicionar d6" }))
    await advance(0)
    expect(track).toHaveBeenCalledWith("canvas", 0)
    const row = entry(1, 7)
    await receive(row)
    expect(getDiceBoxPoolStats().inUse).toBe(2)
    act(() => engine.resources.strain("context"))
    await advance(0)
    // A rolagem no ar é poupada: só a prévia cede.
    expect(getDiceBoxPoolStats()).toMatchObject({ idle: 0, inUse: 1 })
    expect(document.querySelector('[data-unit] [style*="d6-body.png"]')).toBeTruthy()
    expect(card(row)).toHaveTextContent("Rolando…")
    act(() => limitQuality(2))
    expectOfficial(row)
    expect(getDiceBoxPoolStats()).toMatchObject({ idle: 0, inUse: 0 })
    expect(engine.diceUsage.snapshot()).toMatchObject({ eligible: 1, outcomes: { capacity: 1, failure: 0 } })
    act(() => limitQuality(0))
    cleanup()
    expect(release).toHaveBeenCalledTimes(track.mock.calls.length)
    engine.resources.leave()
})

it("reduzir movimento com a mesa aberta conclui a rolagem no ar, troca a prévia e vale para as próximas", async () => {
    let still = false
    const listeners = new Set<() => void>()
    vi.stubGlobal("matchMedia", (query: string) => ({
        get matches() {
            return still && query === "(prefers-reduced-motion: reduce)"
        },
        addEventListener: (_: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    }))
    animate.mockReturnValue(new Promise(() => {}))
    await setup()
    fireEvent.click(screen.getByRole("button", { name: "Expandir dados" }))
    fireEvent.click(screen.getByRole("button", { name: "Adicionar d6" }))
    await advance(0)
    const thumbnail = () => document.querySelector('[data-unit] [style*="d6-body.png"]')
    expect(thumbnail()).toBeNull()
    const live = entry(1, 7),
        next = entry(2, 12)
    await receive(live)
    expect(card(live)).toHaveTextContent("Rolando…")
    act(() => {
        still = true
        listeners.forEach((listener) => listener())
    })
    expectOfficial(live)
    expect(thumbnail()).toBeTruthy()
    await receive(next, live)
    expectOfficial(next)
    expect(cards()).toHaveLength(2)
    expect(animate).toHaveBeenCalledOnce()
    expect(getDiceBoxPoolStats().inUse).toBe(0)
})

it("quadros lentos da composição reduzem a rolagem seguinte, que aparece uma vez com o total oficial", async () => {
    let finish!: () => void
    animate.mockReturnValueOnce(new Promise((resolve) => (finish = resolve))).mockResolvedValue(undefined)
    // Sem o núcleo Rust, a mesa compõe no clássico.
    const engine = new TableEngine(() => new Promise(() => {}))
    await setup("owner", { engine })
    const scene = engine.compose.open(),
        slow = async () => {
            for (let i = 0; i < 20; i++) {
                scene.begin(true)
                await advance(60)
                act(() => scene.done(4, 60, [{ full: true, regions: 1, area: 10, reused: 0 }], performance.now() - 60))
            }
        }
    const first = entry(1, 7),
        next = entry(2, 12)
    await receive(first)
    expect(card(first)).toHaveClass("backdrop-blur-lg")
    await slow()
    expect(card(first)).toHaveTextContent("Rolando…")
    finish()
    await advance(0)
    expectOfficial(first)
    expect(disableShadows).not.toHaveBeenCalled()
    await receive(next)
    await receive(next)
    expect(disableShadows).toHaveBeenCalledOnce()
    expect(card(next)).not.toHaveClass("backdrop-blur-lg")
    expectOfficial(next)
    expect(cards()).toHaveLength(2)
    expect(animate).toHaveBeenCalledTimes(2)
    expect(engine.diceUsage.snapshot()).toMatchObject({ eligible: 2, reductions: 1, outcomes: { animated: 2 } })
    scene.close()
    engine.dice.reset()
})

it("com o motor ainda carregando, quadros lentos do mapa não são atribuídos aos dados", async () => {
    initialize.mockReturnValue(new Promise(() => {}))
    const engine = new TableEngine(() => new Promise(() => {}))
    await setup("owner", { engine })
    const scene = engine.compose.open(),
        row = entry(1, 7)
    await receive(row)
    for (let i = 0; i < 20; i++) {
        scene.begin(true)
        await advance(60)
        act(() => scene.done(4, 60, [{ full: true, regions: 1, area: 10, reused: 0 }], performance.now() - 60))
    }
    expect(card(row)).toHaveTextContent("Rolando…")
    expect(engine.dice.level()).toBe("full")
    expect(engine.diceUsage.snapshot()).toMatchObject({ reductions: 0, peakGroups: 0, frames: { classic: { full: { rolling: null, still: { count: 20 } } } } })
    await advance(VISUAL_TIMEOUT_MS)
    expectOfficial(row)
    scene.close()
    engine.dice.reset()
})
