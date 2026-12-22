/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { DiceContext, useCampaignDice, type TableDice } from "@/features/campaigns/hooks/useCampaignDice"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import { TableDiceOverlay } from "@/features/campaigns/components/dice/TableDiceOverlay"
import { describeChoice, secrecyLabel } from "@/features/campaigns/dice/destination"
import type { Entry } from "@/features/campaigns/dice/schema"
import type { Campaign } from "@/features/campaigns/types"
import { DiceRollerFab } from "@/features/dice-roller/components/dice-roller-fab"
import { rollDice } from "@/features/dice-roller/server/dice-engine"
import { api } from "@/lib/api"
vi.mock("@/lib/api", () => ({ api: { get: vi.fn() } }))
vi.mock("@/features/dice-roller/visual/preview-surface", () => ({ mountPreview: () => ({ update: vi.fn(), dispose: vi.fn() }) }))
vi.mock("@/features/dice-roller/visual/shared-surface", () => ({ mountSharedSurface: () => ({ roll: vi.fn(), dispose: vi.fn() }) }))
vi.mock("@/features/dice-roller/components/dice-roll-context", () => ({ useDiceRoller: () => ({ openManual: vi.fn() }) }))

const lia = "a".repeat(24)
const members = [
    { id: "gm", role: "owner", name: "Mestre" },
    { id: lia, role: "player", name: "Lia" },
    { id: "rui", role: "player", name: "Rui" },
]
const campaign = (role: "owner" | "player") =>
    ({ id: "c", me: { id: role === "owner" ? "gm" : lia, userId: role, role, primaryColor: "#eeeeee" }, members }) as unknown as Campaign
const entry = (extra: Partial<Entry> = {}): Entry => ({
    sequence: 1,
    author: { name: "Lia", memberId: lia, primaryColor: "#fedcba" },
    result: rollDice({ terms: [{ dice: "d20", quantity: 1 }], mode: "normal", modifier: 0 }, { randomInt: () => 7 }),
    ...extra,
})
const send = vi.fn()
let room: TableSession, dice: TableDice
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
function setup(role: "owner" | "player", client = new QueryClient()) {
    const c = campaign(role)
    room = new TableSession(c, "s", 1, client, vi.fn())
    room.send = send
    room.ready = true
    function Table() {
        dice = useCampaignDice(c, room)
        return (
            <DiceContext.Provider value={dice}>
                <div id="campaign-history-controls" />
                <TableDiceOverlay />
                <DiceRollerFab />
            </DiceContext.Provider>
        )
    }
    const view = render(<QueryClientProvider client={client}><Table /></QueryClientProvider>)
    click("Expandir dados")
    return { client, ...view }
}
const reply = (extra: object = {}) => act(() => room.receive({ type: "dice-ack", operation: send.mock.lastCall![0].operation, ...extra }))
beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.get).mockResolvedValue({ data: { data: { items: [], more: false } } })
})
afterEach(() => {
    cleanup()
    vi.useRealTimers()
})

it("começa pública e, nesse caso, o pedido não leva destino", () => {
    setup("owner")
    click("Adicionar d20")
    click("Jogar")
    expect(send.mock.calls[0][0]).not.toHaveProperty("to")
})
it("o mestre joga em segredo, com texto próprio no botão, e o destino permanece após rolar e trocar de cena", () => {
    const { client, unmount } = setup("owner")
    click("Adicionar d20")
    click("Secreta")
    expect(screen.queryByRole("button", { name: "Jogar" })).toBeNull()
    click("Jogar em segredo")
    expect(send.mock.calls[0][0].to).toEqual({ visibility: "secret" })
    reply({ entry: entry({ visibility: "secret" }) })
    click("Adicionar d6")
    expect(screen.getByRole("button", { name: "Jogar em segredo" })).toBeTruthy()
    unmount()
    setup("owner", client)
    click("Adicionar d6")
    expect(screen.getByRole("button", { name: "Jogar em segredo" })).toBeTruthy()
})
it("a privada do mestre não sai sem jogador escolhido, nem pela barra nem pela ficha", () => {
    setup("owner")
    click("Adicionar d20")
    click("Privada")
    expect(screen.getByRole("button", { name: "Jogar em privado" })).toBeDisabled()
    act(() => dice.sheet({ operation: crypto.randomUUID(), key: `npc:${"a".repeat(24)}`, revision: 1, mode: "normal", roll: "ability", choice: "strength" }))
    expect(send).not.toHaveBeenCalled()
    expect(dice.error).toMatch(/Escolha o jogador/)
    act(() => dice.setTo({ visibility: "private", member: lia }))
    click("Jogar só para Lia")
    expect(send.mock.calls[0][0].to).toEqual({ visibility: "private", member: lia })
})
it("o jogador só tem Pública e Só o mestre", () => {
    setup("player")
    click("Adicionar d20")
    expect(screen.queryByRole("button", { name: "Secreta" })).toBeNull()
    click("Só o mestre")
    click("Jogar só para o mestre")
    expect(send.mock.calls[0][0].to).toEqual({ visibility: "private" })
})
it("o destino fica congelado no pedido, inclusive no reenvio após a reconexão", async () => {
    setup("owner")
    click("Adicionar d20")
    click("Secreta")
    click("Jogar em segredo")
    const sent = send.mock.calls[0][0]
    act(() => dice.setTo({ visibility: "public" }))
    vi.mocked(api.get).mockResolvedValue({ data: { data: { entry: null, items: [], more: false } } })
    act(() => dice.retry())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(send.mock.calls[1][0]).toEqual(sent)
})
it("a iniciativa que entra na ordem não leva o destino escolhido", () => {
    setup("owner")
    act(() => dice.setTo({ visibility: "secret" }))
    const input = { operation: crypto.randomUUID(), key: `character:${"a".repeat(24)}`, revision: 1, mode: "normal" as const, roll: "initiative" as const }
    act(() => dice.sheet({ ...input, encounter: "e" }))
    expect(send.mock.lastCall![0]).not.toHaveProperty("to")
    reply({ entry: entry() })
    act(() => dice.sheet({ ...input, operation: crypto.randomUUID() }))
    expect(send.mock.lastCall![0].to).toEqual({ visibility: "secret" })
})
it("a rolagem registrada que o autor não pode ver encerra a espera sem reenviar", async () => {
    setup("player")
    click("Adicionar d20")
    click("Jogar")
    vi.mocked(api.get).mockResolvedValue({ data: { data: { entry: null, recorded: true } } })
    act(() => dice.retry())
    await waitFor(() => expect(dice.pending).toBe(false))
    expect(send).toHaveBeenCalledOnce()
    expect(dice.error).toBe("")
    expect(dice.draft.dice).toEqual([])
})
it("mostra o selo da rolagem restrita no resultado", async () => {
    setup("owner")
    act(() => dice.history.add(entry({ visibility: "private", with: lia, author: { name: "o mestre", memberId: "gm", primaryColor: "#ffffff" } })))
    click("Histórico de rolagens")
    expect((await screen.findAllByText("Privada com Lia")).length).toBeGreaterThan(0)
})
it("descreve destinos e selos conforme quem lê", () => {
    const gm = campaign("owner"),
        player = campaign("player")
    expect(describeChoice({ visibility: "private", member: "saiu" }, gm)).toMatchObject({ blocked: expect.any(String) })
    expect(describeChoice({ visibility: "private", member: "gm" }, gm).value).toBeUndefined()
    expect(secrecyLabel(entry(), gm)).toBeUndefined()
    expect(secrecyLabel(entry({ visibility: "secret" }), gm)).toBe("Secreta")
    expect(secrecyLabel(entry({ visibility: "private" }), gm)).toBe("Privada com Lia")
    expect(secrecyLabel(entry({ visibility: "private", with: lia }), player)).toBe("Privada com o mestre")
})
