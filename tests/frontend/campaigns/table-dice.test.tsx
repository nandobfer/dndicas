/** @vitest-environment happy-dom */
import { useEffect } from "react"
import { it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, render, fireEvent, screen, cleanup, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { DiceContext, useCampaignDice } from "@/features/campaigns/hooks/useCampaignDice"
import { TableContext, TableSession } from "@/features/campaigns/table/realtime/session"
import { DiceProvider, TableDiceOverlay } from "@/features/campaigns/components/dice/TableDiceOverlay"
import type { Campaign } from "@/features/campaigns/types"
import type { SurfaceEvents } from "@/features/dice-roller/visual/dice-surface"
import { DiceRollerFab } from "@/features/dice-roller/components/dice-roller-fab"
import { rollDice } from "@/features/dice-roller/server/dice-engine"
import { DICE_TYPES } from "@/features/dice-roller/types"
import { api } from "@/lib/api"
import { trackCampaignAction } from "@/lib/observability/umami"
vi.mock("@/lib/observability/umami", () => ({ trackCampaignAction: vi.fn() }))
vi.mock("@/lib/api", () => ({ api: { get: vi.fn() } }))
vi.mock('@/features/dice-roller/visual/preview-surface',()=>({mountPreview:()=>({update:vi.fn(),dispose:vi.fn()})}))
vi.mock("@/features/dice-roller/components/dice-roll-context", () => ({ useDiceRoller: () => ({ openManual: vi.fn() }) }))
let events: SurfaceEvents
const surface = vi.hoisted(() => ({ roll: vi.fn(), dispose: vi.fn() }))
vi.mock("@/features/dice-roller/visual/shared-surface", () => ({
    mountSharedSurface: (_: unknown, e: SurfaceEvents) => {
        events = e
        return surface
    },
}))
const c = { id: "c", me: { id: "m", userId: "p", primaryColor: "#eeeeee" } } as Campaign
const entry = (sequence: number) => ({
    sequence,
    author: { name: `Pessoa ${sequence}`, memberId: "m", primaryColor: "#fedcba" },
    result: rollDice(
        { terms: [{ dice: "d20", quantity: 1 }], mode: "advantage", modifier: 3, modifierParts: [{ label: "Força", value: 3 }] },
        { randomInt: () => 7 },
    ),
})
let room: TableSession
const send = vi.fn()
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
function Table() {
    const dice = useCampaignDice(c, room)
    return (
        <DiceContext.Provider value={dice}>
            <div id="campaign-history-controls" />
            <TableDiceOverlay />
            <DiceRollerFab />
        </DiceContext.Provider>
    )
}
function setup(expand = true) {
    const client = new QueryClient()
    room = new TableSession(c, "s", 1, client, vi.fn())
    room.send = send
    room.ready = true
    const view = render(
        <QueryClientProvider client={client}>
            <Table />
        </QueryClientProvider>,
    )
    if (expand) click("Expandir dados")
    return view
}
beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.get).mockResolvedValue({ data: { data: { items: [], more: false } } })
})
afterEach(() => {
    cleanup()
    vi.useRealTimers()
})
it.each([
    ["celular", "(max-width: 767.98px), (max-height: 499.98px)", true],
    ["tablet", "(pointer: coarse)", true],
    ["computador", "", false],
])("%s: o resultado da rolagem fica numa camada acima das janelas só onde a ficha encobre o mapa", (_, format, above) => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === format, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    try {
        const { container } = setup(false),
            rolled = entry(1)
        act(() => room.dice?.({ type: "dice-result", entry: rolled }))
        const card = document.querySelector<HTMLElement>(`[data-launch="${rolled.result.rollId}"]`)!
        const layer = card.closest("[data-table-results]")
        expect(!!layer).toBe(above)
        expect(container.contains(card)).toBe(!above)
        // A ordem de pintura e a posição só se medem no navegador (roteiro --touch): janelas usam no máximo z-49.
        if (layer) expect([...layer.classList]).toEqual(expect.arrayContaining(["fixed", "z-50", "pointer-events-none"]))
        act(() => events.settled(rolled.result, undefined as never, [] as never))
        expect(card.querySelector("b")).toHaveTextContent(String(rolled.result.total))
    } finally {
        cleanup()
        vi.unstubAllGlobals()
    }
})
it("retira os controles de dados ao entrar em Ver como", () => {
    const client = new QueryClient()
    const session = new TableSession(c, "s", 1, client, vi.fn())
    session.ready = true
    const table = () => (
        <QueryClientProvider client={client}>
            <TableContext.Provider value={session}>
                <DiceProvider campaign={c}><TableDiceOverlay /></DiceProvider>
                <DiceRollerFab />
            </TableContext.Provider>
        </QueryClientProvider>
    )
    const { rerender } = render(table())
    click("Expandir dados")
    click("Adicionar d20")
    session.observing = "outro"
    rerender(table())
    expect(screen.queryByRole("button", { name: "Adicionar d20" })).toBeNull()
})
it("compõe, remove e limpa sem disparar; restringe o seletor e envia as parcelas", () => {
    setup()
    for (const die of DICE_TYPES) click("Adicionar " + die)
    click("Remover d4")
    click("Limpar")
    expect(send).not.toHaveBeenCalled()
    click("Adicionar d20")
    click("Vantagem")
    click("Adicionar d6")
    expect(screen.queryByText("Vantagem")).toBeNull()
    click("Remover d6")
    click("Adicionar modificador")
    fireEvent.change(screen.getByLabelText("Valor"), { target: { value: "-2" } })
    click('Adicionar')
    click("Jogar dados · d20")
    click("Jogar")
    expect(send).toHaveBeenCalledOnce()
    expect(send.mock.calls[0][0]).toMatchObject({ mode: "normal", modifierParts: [{ label: "Modificador 1", value: -2 }] })
    click("Limpar")
    click("Adicionar d8")
    expect(trackCampaignAction).not.toHaveBeenCalled()
    act(() => room.receive({ type: "dice-ack", operation: send.mock.calls[0][0].operation, entry: entry(1) }))
    act(() => room.receive({ type: "dice-ack", operation: send.mock.calls[0][0].operation, entry: entry(1) }))
    expect(trackCampaignAction).toHaveBeenCalledExactlyOnceWith("mesa_rolagem_confirmada")
    expect(screen.getByLabelText("Remover d8")).toBeTruthy()
})
it("bloqueia as parcelas enviadas e preserva a digitação da próxima composição durante o ack", () => {
    setup()
    click("Adicionar d20")
    click("Adicionar modificador")
    fireEvent.change(screen.getByLabelText("Valor"), { target: { value: "3" } })
    expect(screen.getByRole("button", { name: "Jogar" })).toBeDisabled()
    click("Adicionar")
    click("Jogar")
    for (const name of ["Adicionar modificador", "Modificador 1 +3", "Remover Modificador 1"]) {
        expect(screen.getByRole("button", { name })).toBeDisabled()
    }
    click("Adicionar d8")
    click("Adicionar modificador")
    fireEvent.change(screen.getByLabelText("Nome (opcional)"), { target: { value: "Bônus" } })
    fireEvent.change(screen.getByLabelText("Valor"), { target: { value: "2" } })
    act(() => room.receive({ type: "dice-ack", operation: send.mock.calls[0][0].operation, entry: entry(1) }))
    click("Adicionar")
    click("Jogar")
    expect(send.mock.calls[1][0]).toMatchObject({ terms: [{ dice: "d8", quantity: 1 }], modifierParts: [{ label: "Bônus", value: 2 }] })
})
it("compartilha histórico, composição e registros mesmo com a barra recolhida", async () => {
    setup()
    click("Adicionar d20")
    click("Recolher dados")
    click("Histórico de rolagens")
    const live = entry(3)
    act(() => room.receive({ type: "dice-result", entry: live }))
    expect(screen.getByRole("complementary")).toHaveTextContent("Rolando…")
    act(() => events.settled(live.result, 1, [7, 7]))
    expect(screen.getByRole("complementary")).toHaveTextContent("Força +3")
    fireEvent.keyDown(screen.getByRole("complementary"), { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("complementary")).toBeNull())
    click("Expandir dados")
    expect(screen.getByLabelText("Remover d20")).toBeTruthy()
    click("Histórico de dados")
    expect(screen.getByRole("button", { name: "Histórico de rolagens" })).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByRole("complementary").querySelectorAll("[data-roll]")).toHaveLength(1)
    click("Histórico de rolagens")
    expect(screen.getByRole("button", { name: "Histórico de dados" })).toHaveAttribute("aria-expanded", "false")
    expect(surface.roll).toHaveBeenCalledOnce()
    expect(surface.dispose).not.toHaveBeenCalled()
})

it("revela e retira separadamente, ignora eco e continua sem WebGL", () => {
    vi.useFakeTimers()
    const view = setup(),
        a = entry(1),
        b = entry(2)
    b.author = { name: "Rui", memberId: "p", primaryColor: "#83f3c1" }
    a.result = rollDice({ terms: [{ dice: "d20", quantity: 1 }], mode: "advantage" }, { randomInt: () => 1 })
    b.result = rollDice({ terms: [{ dice: "d20", quantity: 1 }], mode: "disadvantage" }, { randomInt: () => 20 })
    act(() => {
        for (const row of [a, b, a]) room.receive({ type: "dice-result", entry: row })
    })
    expect(surface.roll).toHaveBeenCalledTimes(2)
    expect(surface.roll).toHaveBeenCalledWith(a.result, { color: a.author.primaryColor, dwellMs: 5000 })
    expect(screen.getAllByText("Rolando…")).toHaveLength(2)
    expect(screen.getByText("Vantagem")).toBeTruthy()
    expect(screen.getByText("Desvantagem")).toBeTruthy()
    expect(document.querySelector("[data-launch] b, [data-launch] s")).toBeNull()
    expect(screen.queryByTestId("critical-highlight")).toBeNull()
    act(() => events.settled(b.result, 1, [20, 20]))
    expect(screen.getByText("Sucesso crítico").closest("[data-launch]")).toHaveTextContent("Rui")
    expect(screen.queryByText("Falha crítica")).toBeNull()
    expect(screen.getByText("Rolando…")).toBeTruthy()
    act(() => vi.advanceTimersByTime(1000))
    act(() => events.settled(a.result, 1))
    expect(screen.getByText("Falha crítica")).toBeTruthy()
    expect(screen.getAllByTestId("critical-highlight")).toHaveLength(2)
    expect(screen.queryByText(/indisponível/)).toBeNull()
    act(() => vi.advanceTimersByTime(4000))
    expect(document.querySelectorAll("[data-launch]")).toHaveLength(1)
    click("Adicionar d6")
    click("Jogar")
    expect(send).toHaveBeenCalledOnce()
    expect(surface.dispose).not.toHaveBeenCalled()
    view.unmount()
    expect(surface.dispose).toHaveBeenCalledOnce()
})
it("mescla HTTP atrasado com a sala, abre a conta pelo teclado e não anima o histórico", async () => {
    const old = entry(1),
        live = entry(2)
    vi.mocked(api.get).mockResolvedValue({ data: { data: { items: [old, live], more: false } } })
    setup()
    act(() => room.receive({ type: "dice-result", entry: live }))
    click("Histórico de dados")
    await waitFor(() => expect(document.querySelectorAll("[data-roll]")).toHaveLength(2))
    expect(surface.roll).toHaveBeenCalledOnce()
    expect(screen.getByText("Força +3")).toBeTruthy()
    fireEvent.focus(screen.getByLabelText(/Total 10/))
    expect(await screen.findByTestId("dice-tooltip-d20-kept")).toBeTruthy()
})
it("HTTP antes do evento não consome a animação; o corte da admissão exclui rolagens anteriores", async () => {
    const old = entry(8), live = entry(9)
    vi.mocked(api.get).mockResolvedValue({ data: { data: { items: [live, old], more: false } } })
    setup()
    room.ready = false
    act(() => room.receive({ type: "roster", members: [], diceSince: 8 }))
    click("Histórico de dados")
    await waitFor(() => expect(document.querySelectorAll("[data-roll]")).toHaveLength(2))
    expect(surface.roll).not.toHaveBeenCalled()
    act(() => {
        for (const row of [old, live, live]) room.receive({ type: "dice-result", entry: row })
    })
    expect(surface.roll).toHaveBeenCalledOnce()
    expect(surface.roll.mock.calls[0][0]).toEqual(live.result)
    expect(document.querySelectorAll("[data-roll]")).toHaveLength(2)
})
it("a posição da perspectiva observada não entra no histórico do mestre", async () => {
    setup()
    click("Histórico de dados")
    act(() => room.receive({ type: "dice-result", entry: entry(1), as: "outro" }))
    expect(surface.roll).not.toHaveBeenCalled()
    expect(document.querySelectorAll("[data-roll]")).toHaveLength(0)
    act(() => room.receive({ type: "dice-result", entry: entry(3) }))
    await waitFor(() => expect(document.querySelectorAll("[data-roll]")).toHaveLength(1))
})
it("preserva a nova seleção até quando chega o ack da anterior durante a preparação", () => {
    setup()
    click("Adicionar d6")
    click("Jogar")
    const operation = send.mock.calls[0][0].operation
    click("Adicionar d12")
    act(() => room.receive({ type: "dice-ack", operation, entry: entry(1) }))
    expect(screen.getByText("1d12")).toBeTruthy()
    click("Jogar")
    expect(send.mock.calls[1][0].terms).toEqual([{ dice: "d12", quantity: 1 }])
})
it("recupera o UUID após perda do ack sem novo sorteio nem animação", async () => {
    vi.useFakeTimers()
    setup()
    click("Adicionar d4")
    click("Jogar")
    const lookup = `/campaigns/c/table/rolls/${send.mock.calls[0][0].operation}`
    vi.mocked(api.get).mockImplementation(async (url) => ({
        data: { data: url === lookup ? { entry: entry(1) } : { items: [], more: false } },
    }))
    await act(() => vi.advanceTimersByTimeAsync(9001))
    expect(screen.queryByText(/Aguardando confirmação/)).toBeNull()
    expect(send).toHaveBeenCalledOnce()
    expect(surface.roll).not.toHaveBeenCalled()
})
it("só reenvia a mesma composição quando a operação está comprovadamente ausente", async () => {
    vi.useFakeTimers()
    setup()
    click("Adicionar d8")
    click("Jogar")
    click("Recolher dados")
    await act(() => vi.advanceTimersByTimeAsync(300))
    expect(screen.queryByLabelText("Adicionar d8")).toBeNull()
    expect(screen.getByText(/Aguardando confirmação/)).toBeTruthy()
    let offline = true
    vi.mocked(api.get).mockImplementation(async (url) => {
        if (!url.endsWith("/rolls") && offline) throw Error("queda")
        return { data: { data: { entry: null, items: [], more: false } } }
    })
    await act(() => vi.advanceTimersByTimeAsync(9001))
    expect(send).toHaveBeenCalledOnce()
    expect(screen.getByText("Não foi possível confirmar a rolagem.")).toBeTruthy()
    offline = false
    click("Tentar novamente")
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0])
})
it("aguarda nova admissão e reenvia automaticamente o mesmo UUID após queda antes do processamento", async () => {
    vi.useFakeTimers()
    vi.mocked(api.get).mockImplementation(async (url) => ({
        data: { data: url.endsWith("/rolls") ? { items: [], more: false } : { entry: null } },
    }))
    const view = setup()
    const renderTable = () => view.rerender(<QueryClientProvider client={room.client}><Table /></QueryClientProvider>)
    click("Adicionar d8")
    click("Jogar")
    const input = send.mock.calls[0][0]
    room.disconnect()
    renderTable()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(send).toHaveBeenCalledOnce()
    room.receive({ type: "roster", members: [], diceSince: 10 })
    renderTable()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(send.mock.calls).toEqual([[input], [input]])
    const saved = entry(11)
    act(() => {
        room.receive({ type: "dice-result", entry: saved })
        room.receive({ type: "dice-ack", operation: input.operation, entry: saved })
    })
    expect(screen.queryByText(/Aguardando confirmação/)).toBeNull()
    expect(surface.roll).toHaveBeenCalledOnce()
})

it("resultado posto na mesa antes do evento ao vivo é apresentado uma vez, e o que não cabe mostra o total na hora", () => {
    const mesa: { dice?: ReturnType<typeof useCampaignDice> } = {},
        client = new QueryClient()
    room = new TableSession(c, "s", 1, client, vi.fn())
    room.ready = true
    function Mesa() {
        const dice = useCampaignDice(c, room)
        useEffect(() => void Object.assign(mesa, { dice }))
        return (
            <DiceContext.Provider value={dice}>
                <TableDiceOverlay />
            </DiceContext.Provider>
        )
    }
    render(<QueryClientProvider client={client}><Mesa /></QueryClientProvider>)
    const rows = Array.from({ length: 5 }, (_, i) => entry(i + 1)),
        [first] = rows
    act(() => void mesa.dice!.present(first))
    act(() => rows.forEach((row) => room.receive({ type: "dice-result", entry: row })))
    act(() => room.receive({ type: "dice-result", entry: first }))
    expect(surface.roll).toHaveBeenCalledTimes(4)
    expect(document.querySelectorAll("[data-launch]")).toHaveLength(5)
    expect(screen.getAllByText("Rolando…")).toHaveLength(4)
    const over = document.querySelector(`[data-launch="${rows[4].result.rollId}"]`)!
    expect(over.querySelector("b")).toHaveTextContent(String(rows[4].result.total))
    expect(screen.getAllByText("Vantagem")).toHaveLength(5)
})
