/** @vitest-environment happy-dom */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { useLayoutEffect, useState } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { TableDiceOverlay } from "@/features/campaigns/components/dice/TableDiceOverlay"
import { DiceContext, useCampaignDice } from "@/features/campaigns/hooks/useCampaignDice"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import type { Campaign } from "@/features/campaigns/types"
import { resetDiceBoxPoolForTests, type DiceBoxConstructor } from "@/features/dice-roller/dice-box-loader"
import { useTableDice } from "@/features/dice-roller/components/table-dice-fab"
import { rollDice } from "@/features/dice-roller/server/dice-engine"
import { VISUAL_TIMEOUT_MS } from "@/features/dice-roller/visual/dice-surface"

vi.mock("@/lib/api", () => ({ api: { get: vi.fn(async () => ({ data: { data: { items: [], more: false } } })) } }))

// Só o motor é falso: a superfície, os prazos e a recuperação são os reais.
const initialize = vi.fn<() => Promise<void>>()
const animate = vi.fn<(notation: string) => Promise<void>>()
class Engine {
    diceList: object[] = []
    initialize = initialize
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
function Table() {
    const dice = useCampaignDice(room.campaign, room),
        [staged, stage] = useState(true)
    useLayoutEffect(() => {
        shown = dice.shown.map((row) => row.result.rollId)
        leave = () => stage(false)
    })
    return (
        <DiceContext.Provider value={dice}>
            <div id="campaign-history-controls" />
            {staged && <TableDiceOverlay />}
            <Expand />
        </DiceContext.Provider>
    )
}
async function setup(role = "owner") {
    const client = new QueryClient()
    room = new TableSession(campaign(role), "s", 1, client, vi.fn())
    room.ready = true
    render(
        <QueryClientProvider client={client}>
            <Table />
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
    globalThis.__DNDICAS_DICE_BOX_LOADER__ = () => Engine as unknown as DiceBoxConstructor
})
afterEach(() => {
    cleanup()
    resetDiceBoxPoolForTests()
    globalThis.__DNDICAS_DICE_BOX_LOADER__ = undefined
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
    // O palco oficial e a prévia falharam, cada um com o próprio motor.
    expect(initialize.mock.calls.length).toBeGreaterThanOrEqual(2)
    expectThumbnails()

    const failed = entry(1, 7)
    await receive(failed)
    expect(cards()).toHaveLength(1)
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
