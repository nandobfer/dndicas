/** @vitest-environment happy-dom */
import { useState, type ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { SheetRoll } from "@/features/campaign-shared/components/sheet-roll"
import { CombatProvider, useCombatMenu } from "@/features/campaigns/components/combat/CombatProvider"
import { DiceContext, type TableDice } from "@/features/campaigns/hooks/useCampaignDice"
import { useCampaignCombat } from "@/features/campaigns/hooks/useCampaignCombat"
import { useSheetAttacksAndTraitsSections } from "@/features/character-sheets/components/sheet-attacks-and-traits"
import type { CharacterSheet } from "@/features/character-sheets/types/character-sheet.types"
import { TooltipProvider } from "@/core/ui/tooltip"
import type { Snapshot } from "@/features/campaigns/combat/schema"
import type { Campaign } from "@/features/campaigns/types"

vi.mock("@/features/campaigns/hooks/useCampaignCombat", () => ({ useCampaignCombat: vi.fn() }))
vi.mock("@/features/campaigns/components/table/PreparationWindow", () => ({
    PreparationWindow: ({ children, close }: { children: ReactNode; close: () => void }) => (
        <div data-window-group="preparation">
            <button onClick={close}>Fechar</button>
            {children}
        </div>
    ),
}))
vi.mock("@/features/campaigns/components/combat/CharacterSheetWindow", () => ({
    CharacterSheetWindow: ({ toolbar, close }: { toolbar: ReactNode; close: () => void }) => (
        <div data-window-group="preparation">
            <button onClick={close}>Fechar</button>
            <div data-testid="barra">{toolbar}</div>
            <SheetCombat />
            <SheetRoll label="Percepção" roll="skill" choice="Percepção" />
        </div>
    ),
}))
vi.mock("@/features/campaigns/components/preparation/CampaignNpcs", () => ({ CampaignNpcs: () => null }))
vi.mock("@/features/campaigns/components/preparation/CampaignPreparation", () => ({ CampaignPreparation: () => null }))

vi.mock("@/features/character-sheets/api/character-sheets-queries", () => {
    const mutation = () => ({ mutate: vi.fn(), isPending: false })
    return { usePatchSheet: mutation, useAddAttack: mutation, usePatchAttack: mutation, useRemoveAttack: mutation, useAttacks: () => ({ data: [] }) }
})

/** O cartão real da ficha, onde fica o dado de iniciativa. */
function SheetCombat() {
    const form = { watch: () => ({}), setFieldLocally: vi.fn(), patchField: vi.fn() } as unknown as Parameters<typeof useSheetAttacksAndTraitsSections>[0]["form"]
    return <TooltipProvider>{useSheetAttacksAndTraitsSections({ sheet: { _id: "x", dexterity: 14 } as CharacterSheet, form }).combatStatsCard}</TooltipProvider>
}

const hero = `character:${"a".repeat(24)}`,
    goblin = `npc:${"b".repeat(24)}`

function table({ role = "owner", isPublic = true, dice: state = {} }: { role?: "owner" | "player"; isPublic?: boolean; dice?: Partial<TableDice> } = {}) {
    const actors = [
        { id: hero, key: hero, name: "Aria", kind: "character", tokens: ["aria"] },
        { id: goblin, key: goblin, name: "Goblin", kind: "npc", tokens: ["goblin"] },
    ].map((actor) => ({ ...actor, revision: 3, initiative: null, active: false, public: isPublic, edit: false, conditions: [], focus: false }))
    const snapshot = { encounter: "e", status: "active", round: 1, revision: 1, sequence: 1, actors } as unknown as Snapshot
    vi.mocked(useCampaignCombat).mockReturnValue({ snapshot, suspended: false, busy: false, send: vi.fn() })
    const roll = vi.fn()
    let menu: ReturnType<typeof useCombatMenu> = () => [],
        update: (next: Partial<TableDice>) => void = () => {}
    function Probe() {
        menu = useCombatMenu()
        return null
    }
    function Room() {
        const [change, set] = useState(state)
        update = set
        const [to, setTo] = useState<TableDice["to"]>({ visibility: "public" })
        const dice = { enabled: true, waiting: false, error: "", players: [], master: role === "owner", destination: { suffix: "" }, to, setTo, sheet: roll, ...change } as unknown as TableDice
        return (
            <DiceContext.Provider value={dice}>
                <CombatProvider campaign={{ id: "c", me: { role, userId: "u" }, members: [] } as unknown as Campaign}>
                    <Probe />
                </CombatProvider>
            </DiceContext.Provider>
        )
    }
    render(
        <QueryClientProvider client={new QueryClient()}>
            <Room />
        </QueryClientProvider>,
    )
    return {
        roll,
        set: (next: Partial<TableDice>) => act(() => update(next)),
        open: (token: string) => act(() => void menu(token)[0].run?.()),
    }
}
const button = (name: string | RegExp) => screen.queryByRole("button", { name })
const hover = (element: Element) => fireEvent.pointerOver(element, { pointerType: "mouse", relatedTarget: document.body })

describe("ficha de personagem na mesa", () => {
    it.each(["owner", "player"] as const)("%s: sem seção nem seletor de modo, com destino e erro, e a iniciativa só na ficha", (role) => {
        const { open, roll } = table({ role, dice: { error: "Confira a ficha" } })
        open("aria")
        expect(screen.queryByText("Rolagens")).toBeNull()
        expect(screen.queryByRole("group", { name: "Vantagem nas rolagens" })).toBeNull()
        expect(screen.getByRole("group", { name: "Quem vê a rolagem" })).toBeVisible()
        expect(screen.getByText("Confira a ficha")).toBeVisible()
        expect(within(screen.getByTestId("barra")).queryByRole("button", { name: /iniciativa/ })).toBeNull()
        hover(button("Rolar iniciativa")!)
        for (const name of ["Desvantagem: rolar iniciativa", "Rolar iniciativa", "Vantagem: rolar iniciativa"]) fireEvent.click(button(name)!)
        expect(roll.mock.calls.map(([input]) => input)).toEqual(
            ["disadvantage", "normal", "advantage"].map((mode) => expect.objectContaining({ key: hero, roll: "initiative", mode, encounter: "e" })),
        )
    })

    it("o modo clicado vai no pedido", () => {
        const { open, roll } = table({ role: "player" })
        open("aria")
        hover(button("Rolar Percepção")!)
        fireEvent.click(button("Vantagem: rolar Percepção")!)
        fireEvent.click(button("Desvantagem: rolar Percepção")!)
        fireEvent.click(button("Rolar Percepção")!)
        expect(roll.mock.calls.map(([input]) => input.mode)).toEqual(["advantage", "disadvantage", "normal"])
        expect(roll).toHaveBeenLastCalledWith(expect.objectContaining({ key: hero, revision: 3, roll: "skill", choice: "Percepção" }))
    })

    it("a espera da confirmação mantém os botões; sala fora do ar os retira", () => {
        const { open, roll, set } = table()
        open("aria")
        hover(button("Rolar Percepção")!)
        const right = button("Vantagem: rolar Percepção")!
        set({ enabled: false, waiting: true })
        expect(button("Vantagem: rolar Percepção")).toBe(right)
        fireEvent.click(right)
        expect(roll).not.toHaveBeenCalled()
        set({ enabled: false, waiting: false })
        expect(button(/Percepção/)).toBeNull()
    })

    it("sem token público, avisa; em segredo, o mestre rola", () => {
        const { open, roll } = table({ isPublic: false })
        open("aria")
        expect(screen.getByText(/Sem token público/)).toBeVisible()
        expect(button("Rolar Percepção")).toBeNull()
        fireEvent.click(screen.getByText("Secreta"))
        expect(screen.queryByText(/Sem token público/)).toBeNull()
        fireEvent.click(button("Rolar Percepção")!)
        expect(roll).toHaveBeenCalledOnce()
    })
})

describe("NPC na mesa", () => {
    it("mantém a seção com destino, modo, iniciativa, salvaguardas e perícias, e o dado é um botão só", () => {
        const { open, roll } = table()
        open("goblin")
        expect(screen.getByText("Rolagens")).toBeVisible()
        expect(screen.getByRole("group", { name: "Quem vê a rolagem" })).toBeVisible()
        expect(button("Rolar salvaguarda de Destreza")).toBeInTheDocument()
        expect(button("Rolar Furtividade")).toBeInTheDocument()
        hover(button("Rolar iniciativa")!)
        expect(document.querySelector("[data-roll-side]")).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: "Desvantagem" }))
        fireEvent.click(button("Rolar iniciativa")!)
        expect(roll).toHaveBeenLastCalledWith(expect.objectContaining({ key: goblin, roll: "initiative", mode: "disadvantage", encounter: "e" }))
    })

    it("o modo escolhido no NPC não passa para a ficha de personagem", async () => {
        const { open, roll } = table()
        open("goblin")
        fireEvent.click(screen.getByRole("button", { name: "Vantagem" }))
        fireEvent.click(screen.getByText("Fechar"))
        await waitFor(() => expect(screen.queryByText("Rolagens")).toBeNull())
        open("aria")
        fireEvent.click(button("Rolar Percepção")!)
        expect(roll).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ key: hero, mode: "normal" }))
    })
})
