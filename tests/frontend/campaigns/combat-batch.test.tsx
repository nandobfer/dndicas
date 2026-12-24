/** @vitest-environment happy-dom */
import { useState, type ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { CombatProvider, useCombatMenu } from "@/features/campaigns/components/combat/CombatProvider"
import { DiceContext, type TableDice } from "@/features/campaigns/hooks/useCampaignDice"
import { useCampaignCombat } from "@/features/campaigns/hooks/useCampaignCombat"
import type { Snapshot } from "@/features/campaigns/combat/schema"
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

it.each([
    { role: "owner", edit: true, initiative: undefined, items: ["Ajustar PV", "Condições e concentração", "Adicionar ao combate"] },
    { role: "owner", edit: true, initiative: 12, items: ["Ajustar PV", "Condições e concentração", "Remover do combate"] },
    { role: "player", edit: true, initiative: 12, items: ["Ajustar PV", "Condições e concentração"] },
    { role: "player", edit: false, initiative: 12, items: undefined },
])("no menu do token deixa a ficha no primeiro nível e o resto em Combate ($role, edita: $edit, iniciativa: $initiative)", ({ role, edit, initiative, items }) => {
    const actor = { id: "g", key: "g", name: "Goblin", kind: "npc", revision: 1, initiative, active: false, public: true, edit, conditions: [], focus: false, tokens: ["t"] }
    const snapshot = { encounter: "e", status: "preparing", round: 0, revision: 1, sequence: 1, actors: [actor] } as unknown as Snapshot
    const send = vi.fn()
    vi.mocked(useCampaignCombat).mockReturnValue({ snapshot, suspended: false, busy: false, send })
    let menu: ReturnType<typeof useCombatMenu> = () => []
    function Probe() {
        menu = useCombatMenu()
        return null
    }
    render(
        <QueryClientProvider client={new QueryClient()}>
            <CombatProvider campaign={{ me: { role }, members: [] } as unknown as Campaign}>
                <Probe />
            </CombatProvider>
        </QueryClientProvider>,
    )
    const [sheet, combat, ...rest] = menu("t")
    expect(sheet.label).toBe("Abrir NPC")
    expect(combat?.label).toBe(items && "Combate")
    expect(combat?.children?.map((a) => a.label)).toEqual(items)
    expect(rest).toEqual([])
    expect(menu("outro")).toEqual([])
    if (role !== "owner") return
    combat.children!.at(-1)!.run!()
    expect(send).toHaveBeenCalledExactlyOnceWith({ action: initiative === undefined ? "add" : "remove", key: "g" })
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
