/** @vitest-environment happy-dom */
import { useState, type ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { CombatProvider, useCombatMenu } from "@/features/campaigns/components/combat/CombatProvider"
import { DiceContext, type TableDice } from "@/features/campaigns/hooks/useCampaignDice"
import { useCampaignCombat } from "@/features/campaigns/hooks/useCampaignCombat"
import { ChecksContext, type TableChecks } from "@/features/campaigns/hooks/useCampaignChecks"
import type { ActorView, Snapshot } from "@/features/campaigns/combat/schema"
import type { Campaign } from "@/features/campaigns/types"

vi.mock("@/features/campaigns/hooks/useCampaignCombat", () => ({ useCampaignCombat: vi.fn() }))
vi.mock("@/features/campaigns/components/table/PreparationWindow", () => ({ PreparationWindow: ({ children }: { children: ReactNode }) => children }))
vi.mock("@/features/campaigns/components/preparation/CampaignNpcs", () => ({ CampaignNpcs: () => null }))
vi.mock("@/features/campaigns/components/preparation/CampaignSheetEditor", () => ({ CampaignSheetEditor: () => null }))
vi.mock("@/features/campaigns/components/preparation/CampaignPreparation", () => ({ CampaignPreparation: () => null }))

function startBatch() {
    const campaign = { me: { role: "owner" }, members: [] } as unknown as Campaign
    const view: Snapshot = {
        encounter: "original", status: "preparing", round: 0, revision: 1, sequence: 1,
        actors: ["Ana", "Bia", "Caio"].map((name) => ({
            id: name, key: name, name, kind: "character", revision: 1, initiative: null,
            active: false, public: true, edit: true, conditions: [], focus: false, tokens: [],
        })),
    }
    const client = new QueryClient()
    const sheet = vi.fn()
    function Room() {
        const [enabled, setEnabled] = useState(true)
        const dice = { enabled, to: { visibility: "public" }, destination: { suffix: "" }, sheet: (input: unknown) => { sheet(input); setEnabled(false) } } as unknown as TableDice
        return (
            <QueryClientProvider client={client}>
                <DiceContext.Provider value={dice}>
                    <CombatProvider campaign={campaign}>{null}</CombatProvider>
                    <button onClick={() => setEnabled(true)}>Confirmar rolagem</button>
                </DiceContext.Provider>
            </QueryClientProvider>
        )
    }
    const project = (snapshot: Snapshot) => vi.mocked(useCampaignCombat).mockReturnValue({ snapshot, suspended: false, busy: false, send: vi.fn() })
    project(view)
    const { rerender } = render(<Room />)
    expect(screen.getByRole("button", { name: "Fichas" }).querySelector("svg")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Combate" }).querySelector("svg")).toBeTruthy()
    fireEvent.click(screen.getByText("Combate"))
    fireEvent.click(screen.getByText("Rolar pendentes"))
    expect(sheet).toHaveBeenCalledTimes(1)
    expect(sheet).toHaveBeenCalledWith(expect.objectContaining({ key: "Ana", encounter: "original" }))
    return {
        sheet, view,
        update(next: Snapshot) {
            project(next)
            rerender(<Room />)
            fireEvent.click(screen.getByText("Confirmar rolagem"))
        },
    }
}

const hero = `character:${"a".repeat(24)}`
type Table = {
    role?: "owner" | "player"
    actor?: Partial<ActorView>
    fight?: Partial<Snapshot>
    dice?: { enabled?: boolean; to?: string; suffix?: string }
    items?: object[]
}
/** Menu do token `t`, ligado a um combatente que está no combate esperando iniciativa. */
function tokenMenuOf({ role = "owner", actor, fight, dice, items = [] }: Table = {}) {
    const row = { id: hero, key: hero, name: "Aria", kind: "character", member: "lia", revision: 3, initiative: null, active: false, public: true, edit: true, hp: { current: 12, max: 20, temp: 3 }, conditions: [], focus: false, tokens: ["t"], ...actor }
    const snapshot = { encounter: "e", status: "preparing", round: 0, revision: 1, sequence: 1, actors: [row], ...fight } as unknown as Snapshot
    const send = vi.fn(),
        sheet = vi.fn(),
        initiative = vi.fn(async () => true),
        refresh = vi.fn()
    let menu: ReturnType<typeof useCombatMenu> = () => []
    function Probe() {
        menu = useCombatMenu()
        return null
    }
    const campaign = { id: "c", me: { role, userId: "u" }, members: [{ id: "lia", role: "player", name: "Lia" }] } as unknown as Campaign
    const rolling = { enabled: dice?.enabled ?? true, to: { visibility: dice?.to ?? "public" }, destination: { suffix: dice?.suffix ?? "" }, sheet, rolling: [] } as unknown as TableDice
    const client = new QueryClient()
    const ui = (next: Snapshot) => {
        vi.mocked(useCampaignCombat).mockReturnValue({ snapshot: next, suspended: false, busy: false, send })
        return (
            <QueryClientProvider client={client}>
                <DiceContext.Provider value={rolling}>
                    <ChecksContext.Provider value={{ items, live: true, failed: false, loading: false, busy: [], initiative, refresh } as unknown as TableChecks}>
                        <CombatProvider campaign={campaign}>
                            <Probe />
                        </CombatProvider>
                    </ChecksContext.Provider>
                </DiceContext.Provider>
            </QueryClientProvider>
        )
    }
    const { rerender } = render(ui(snapshot))
    const find = (label: string) => menu("t").find((a) => a.label === label)
    return { send, sheet, initiative, refresh, find, menu: (id: string) => menu(id), update: (extra: Partial<Snapshot>) => rerender(ui({ ...snapshot, ...extra })) }
}
const npc = { id: "g", key: "g", name: "Goblin", kind: "npc", member: undefined } as const

it.each<[string, Table, string[], string[] | undefined]>([
    ["mestre, personagem", {}, ["Abrir ficha", "Rolar iniciativa", "Solicitar iniciativa", "Solicitar teste", "Ajustar PV", "Combate"], ["Condições e concentração", "Remover do combate"]],
    ["mestre, criatura fora da ordem", { actor: { ...npc, initiative: undefined } }, ["Abrir NPC", "Rolar iniciativa", "Ajustar PV", "Combate"], ["Condições e concentração", "Adicionar ao combate"]],
    ["mestre, personagem sem jogador", { actor: { member: "gm" } }, ["Abrir ficha", "Rolar iniciativa", "Ajustar PV", "Combate"], ["Condições e concentração", "Remover do combate"]],
    ["jogador, o próprio", { role: "player" }, ["Abrir ficha", "Rolar iniciativa", "Ajustar PV", "Combate"], ["Condições e concentração"]],
    ["jogador, sem editar", { role: "player", actor: { edit: false } }, ["Abrir ficha", "Rolar iniciativa"], undefined],
    ["jogador, sem acesso", { role: "player", actor: { key: undefined } }, [], undefined],
])("ações do menu do token: %s", (_, table, first, combat) => {
    const { menu, find, send } = tokenMenuOf(table)
    expect(menu("t").map((a) => a.label)).toEqual(first)
    expect(find("Combate")?.children?.map((a) => a.label)).toEqual(combat)
    expect(menu("outro")).toEqual([])
    if (!combat || combat.length < 2) return
    find("Combate")!.children!.at(-1)!.run!()
    expect(send).toHaveBeenCalledExactlyOnceWith({ action: combat[1].startsWith("Adicionar") ? "add" : "remove", key: table.actor?.key ?? hero })
})
it("rola a iniciativa do combatente pendente em modo normal e no encontro atual", () => {
    const { find, sheet } = tokenMenuOf({ dice: { to: "secret", suffix: " · secreta" } })
    expect(find("Rolar iniciativa")!.hint).toBe("Pública, entra na ordem")
    find("Rolar iniciativa")!.run!()
    expect(sheet).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ key: hero, revision: 3, roll: "initiative", mode: "normal", encounter: "e" }))
})
it.each([[undefined, "Só no histórico, fora da ordem"], [0, "Só no histórico: já tem iniciativa"]])("com iniciativa %s, rola sem mudar a ordem e avisa", (initiative, hint) => {
    const { find, sheet } = tokenMenuOf({ actor: { initiative } })
    expect(find("Rolar iniciativa")!.hint).toBe(hint)
    find("Rolar iniciativa")!.run!()
    expect(sheet.mock.calls[0][0].encounter).toBeUndefined()
})
it("não rola sem token público, salvo o mestre em segredo, nem enquanto outra rolagem espera", () => {
    expect(tokenMenuOf({ actor: { public: false } }).find("Rolar iniciativa")).toMatchObject({ reason: expect.stringContaining("Sem token público") })
    expect(tokenMenuOf({ actor: { public: false }, dice: { to: "secret" } }).find("Rolar iniciativa")!.run).toBeTruthy()
    expect(tokenMenuOf({ dice: { enabled: false } }).find("Rolar iniciativa")!.run).toBeUndefined()
})
it("solicita a iniciativa só do personagem clicado, sem rolar", () => {
    const { find, initiative, sheet, send } = tokenMenuOf()
    find("Solicitar iniciativa")!.run!()
    expect(initiative).toHaveBeenCalledExactlyOnceWith("a".repeat(24), "e")
    expect(sheet).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
})
const asked = (status = "pending") => [{ id: "k", kind: "initiative", targets: [{ operation: "o", characterId: "a".repeat(24), status }] }]
it.each<[string, Table]>([
    ["Adicione ao combate primeiro", { actor: { initiative: undefined } }],
    ["Adicione ao combate primeiro", { fight: { status: "ended" } }],
    ["Já tem iniciativa", { actor: { initiative: 0 } }],
    ["Sem token público", { actor: { public: false } }],
    ["Iniciativa já solicitada", { items: asked() }],
])("desabilita Solicitar iniciativa: %s", (reason, table) => {
    expect(tokenMenuOf(table).find("Solicitar iniciativa")).toEqual({ label: "Solicitar iniciativa", reason })
})
it("um pedido já encerrado não impede outro", () => expect(tokenMenuOf({ items: asked("cancelled") }).find("Solicitar iniciativa")!.run).toBeTruthy())
it("sem PV definidos, Ajustar PV explica o que falta", () =>
    expect(tokenMenuOf({ actor: { hp: undefined } }).find("Ajustar PV")).toEqual({ label: "Ajustar PV", reason: "Defina os PV na ficha" }))
it("Solicitar teste abre o formulário com o personagem do token marcado", () => {
    const { find } = tokenMenuOf({ items: [{ id: "k", kind: "skill", choice: "Percepção", mode: "normal", visibility: "public", modifierParts: [], targets: [{ operation: "o", characterId: "b", name: "Bia", status: "pending" }] }] })
    act(() => find("Solicitar teste")!.run!())
    expect(screen.getByRole("tab", { name: "Novo teste" })).toHaveAttribute("aria-selected", "true")
    expect(screen.getByRole("checkbox", { name: /Aria/ })).toBeChecked()
})
it("confere os pedidos de iniciativa abertos quando a ordem muda, e só então", () => {
    const { update, refresh } = tokenMenuOf({ items: asked() })
    refresh.mockClear()
    update({ round: 2 })
    expect(refresh).not.toHaveBeenCalled()
    update({ encounter: "outro" })
    expect(refresh).toHaveBeenCalledOnce()
})

it("atualiza a rodada junto ao ícone do combate", () => {
    const { view, update } = startBatch()
    update({ ...view, round: 3 })
    expect(screen.getByRole("button", { name: "Combate · 3" }).querySelector("svg")).toBeTruthy()
})

it.each(["encerrado", "substituído"])("descarta o lote quando o encontro é %s antes do ACK", (change) => {
    const { sheet, view, update } = startBatch()
    update(change === "encerrado"
        ? { ...view, status: "ended", encounter: "", actors: view.actors.map((a) => ({ ...a, initiative: undefined })) }
        : { ...view, encounter: "novo" })
    expect(sheet).toHaveBeenCalledTimes(1)
})

it.each([0, undefined])("pula a iniciativa que deixou de estar pendente (%s) e continua o lote", (initiative) => {
    const { sheet, view, update } = startBatch()
    update({ ...view, actors: view.actors.map((a) => a.name === "Bia" ? { ...a, initiative } : a) })
    expect(sheet).toHaveBeenCalledTimes(2)
    expect(sheet).toHaveBeenLastCalledWith(expect.objectContaining({ key: "Caio", encounter: "original" }))
})
