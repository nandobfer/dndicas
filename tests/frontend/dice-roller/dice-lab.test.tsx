/** @vitest-environment happy-dom */
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { DiceLab } from "@/features/dice-roller/components/lab/dice-lab"
import { requestDiceRoll } from "@/features/dice-roller/dice-api"

const { roll } = vi.hoisted(() => ({ roll: vi.fn(async () => []) }))
vi.mock("@/features/dice-roller/dice-api", () => ({ requestDiceRoll: vi.fn() }))
vi.mock("@/features/dice-roller/visual/adapters", async importOriginal => ({
    ...await importOriginal<typeof import("@/features/dice-roller/visual/adapters")>(),
    createBox: async () => ({ roll, clearDice: vi.fn() }),
}))

describe("Laboratório de dados 3D", () => {
    it("envia uma requisição por lançamento, compara as três animações e repete sem novo sorteio", async () => {
        vi.mocked(requestDiceRoll).mockResolvedValue({rollId: "id", terms: [{dice: "d20", quantity: 1, results: [18]}, {dice: "d4", quantity: 1, results: [3]}],
            mode: "advantage", selectedD20: {kept: 18, discarded: 5, reason: "advantage"}, total: 21, diceTotal: 21, modifier: 0, createdAt: ""})
        render(<DiceLab />)
        const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", {name}))
        click("Orientação")
        click("Vantagem")
        click(/Lançar/)
        await waitFor(() => expect(roll).toHaveBeenCalledTimes(3))
        expect(requestDiceRoll).toHaveBeenCalledWith(expect.objectContaining({mode: "advantage", terms: [{dice: "d20", quantity: 1}, {dice: "d4", quantity: 1}]}))
        expect(screen.getByText(/Mantido 18 · Descartado 5/)).toBeInTheDocument()
        click("Repetir animação")
        await waitFor(() => expect(roll).toHaveBeenCalledTimes(6))
        expect(vi.mocked(roll).mock.calls.every(args => args.at(0) === "1d20+1d20+1d4@18,5,3!!")).toBe(true)
        expect(requestDiceRoll).toHaveBeenCalledTimes(1)
        click(/Retirar #1/)
        expect(screen.queryByText(/Mantido 18/)).not.toBeInTheDocument()
    })
})
