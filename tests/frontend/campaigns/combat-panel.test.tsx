/** @vitest-environment happy-dom */
import { expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { CombatPanel } from "@/features/campaigns/components/combat/CombatPanel"
import type { Campaign } from "@/features/campaigns/types"
import type { Snapshot } from "@/features/campaigns/combat/schema"
it("acompanha a vez e mostra navegação só para o mestre", () => {
    const send = vi.fn(),
        open = vi.fn(),
        view: Snapshot = {
            round: 1,
            status: "running",
            revision: 3,
            encounter: "a",
            sequence: 10,
            actors: [
                {
                    kind: "character",
                    id: "a",
                    key: "a",
                    name: "Ana",
                    active: true,
                    initiative: 0,
                    public: true,
                    edit: true,
                    tokens: [],
                    hp: { max: 10, current: 7, temp: 3 },
                    conditions: ["prone"],
                    focus: true,
                },
            ],
        }
    const panel = (role: string) => (
        <CombatPanel
            campaign={{ me: { role }, members: [] } as unknown as Campaign}
            view={view}
            sheets={false}
            open={open}
            roll={vi.fn()}
            disabled={false}
            rollsDisabled={role === "owner"}
            prepare={vi.fn()}
            send={send}
        />
    )
    const { rerender } = render(panel("player"))
    expect(screen.getByText("Ana").closest("article")).toHaveAttribute("aria-current", "step")
    expect(screen.getByText("7/10 PV")).toBeVisible()
    expect(screen.queryByText("Próximo turno")).toBeNull()
    fireEvent.click(screen.getByText("Abrir ficha"))
    expect(open).toHaveBeenCalledWith(view.actors[0])
    rerender(panel("owner"))
    expect(screen.getByText("Rolar iniciativa")).toBeDisabled()
    expect(screen.getByText("Abrir ficha")).toBeEnabled()
    expect(screen.getByText("Encerrar combate")).toBeEnabled()
    expect(screen.getByText("Próximo turno")).toBeEnabled()
    fireEvent.click(screen.getByText("Próximo turno"))
    expect(send).toHaveBeenCalledWith({ action: "next" })
})
