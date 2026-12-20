/** @vitest-environment happy-dom */
import { act, fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { TableDiceResults } from "@/features/campaigns/components/dice/TableDiceResults"
import { rollDice } from "@/features/dice-roller/server/dice-engine"
import type { DiceRollMode, DiceRollResponse } from "@/features/dice-roller/types"

function card(result: DiceRollResponse, reduced = false) {
    const row = { sequence: 1, author: { name: "Lia", primaryColor: "#60a5fa", memberId: "m" }, result }
    return <TableDiceResults rows={[row]} error="" rolling={[]} reduced={reduced} />
}

const success = "Sucesso crítico",
    failure = "Falha crítica"
it.each<[DiceRollMode, number, number, number, string | null]>([
    ["normal", 12, 0, 0, null],
    ["normal", 20, 0, 0, success],
    ["normal", 1, 0, 0, failure],
    ["normal", 15, 0, 5, null],
    ["normal", 6, 0, -5, null],
    ["normal", 20, 0, 5, success],
    ["normal", 1, 0, 5, failure],
    ["advantage", 17, 4, 0, null],
    ["disadvantage", 5, 16, 0, null],
    ["advantage", 15, 1, 0, null],
    ["disadvantage", 8, 20, 0, null],
    ["advantage", 20, 8, 0, success],
    ["disadvantage", 1, 12, 0, failure],
    ["advantage", 1, 1, 0, failure],
    ["disadvantage", 20, 20, 0, success],
])("%s: mantido %i, descarte %i, modificador %i → %s", (mode, kept, discarded, modifier, badge) => {
    const values = [kept, discarded]
    const result = rollDice({ terms: [{ dice: "d20", quantity: 1 }], mode, modifier }, { randomInt: () => values.shift()! })
    const { container } = render(card(result))
    expect(container.querySelector("b")).toHaveTextContent(String(kept + modifier))
    if (discarded) {
        expect(screen.getByText(mode === "advantage" ? "Vantagem" : "Desvantagem")).toBeTruthy()
        expect(container.querySelector("s")).toHaveTextContent(`Descartado ${discarded}`)
        expect(screen.getByText("Mantido").parentElement).toHaveTextContent(`Mantido ${kept}`)
    }
    if (badge) {
        expect(screen.getByText(badge)).toBeTruthy()
        expect(screen.getByTestId("critical-highlight")).toBeTruthy()
        expect(container.querySelector("[data-launch]")).toHaveAttribute("data-border-color", badge === success ? "#10B981" : "#EF4444")
    } else {
        expect(screen.queryByTestId("critical-highlight")).toBeNull()
        const border = container.querySelector("[data-launch]")?.getAttribute("data-border-color")
        expect(border).toBe(mode === "advantage" ? "#10B981" : mode === "disadvantage" ? "#EF4444" : null)
    }
})

it("libera os gestos fora do total e só recorta o halo durante transbordamento real", () => {
    let resize!: () => void
    vi.stubGlobal("ResizeObserver", class extends ResizeObserver {
        constructor(callback: ResizeObserverCallback) {
            super(callback)
            resize = () => callback([], this)
        }
    })
    try {
        const rows = [20, 5].map((value, sequence) => ({
            sequence,
            author: { name: "Lia", primaryColor: "#60a5fa", memberId: "m" },
            result: rollDice({ terms: [{ dice: "d20", quantity: 1 }], mode: "advantage" }, { randomInt: () => value }),
        }))
        const { container, rerender } = render(<TableDiceResults rows={rows} rolling={[rows[1].result.rollId]} error="" reduced={false} />)
        const strip = container.querySelector<HTMLElement>("[aria-live]")!
        expect(screen.getByTestId("critical-highlight")).toBeTruthy()
        expect(screen.getByText("Rolando…")).toBeTruthy()
        for (const card of strip.querySelectorAll("[data-launch]")) expect(card).toHaveClass("pointer-events-none")
        expect(strip.querySelectorAll(".pointer-events-auto")).toHaveLength(1)
        expect(strip.querySelector(".pointer-events-auto")).toHaveTextContent("20")
        expect(strip).toHaveClass("overflow-visible")
        const pending = Array.from({ length: 6 }, (_, i) => ({ ...rows[0], result: { ...rows[0].result, rollId: String(i) } }))
        rerender(<TableDiceResults rows={pending} rolling={pending.map((row) => row.result.rollId)} error="" reduced={false} />)
        expect(screen.getAllByText("Rolando…")).toHaveLength(6)
        const height = vi.spyOn(strip.firstElementChild as HTMLElement, "offsetHeight", "get").mockReturnValue(160)
        vi.spyOn(strip, "clientHeight", "get").mockReturnValue(128)
        act(resize)
        expect(strip).toHaveClass("overflow-y-auto")
        const down = screen.getByRole("button", { name: "Ver resultados abaixo" })
        expect(down.closest(".pointer-events-auto")).toBeTruthy()
        fireEvent.click(down)
        expect(strip.scrollTop).toBeGreaterThan(0)
        fireEvent.click(screen.getByRole("button", { name: "Ver resultados acima" }))
        expect(strip.scrollTop).toBe(0)
        height.mockReturnValue(128)
        act(resize)
        expect(down).not.toBeInTheDocument()
        expect(strip).toHaveClass("overflow-visible")
    } finally {
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
    }
})

it("mantém o crítico estático com movimento reduzido", () => {
    render(card(rollDice({ terms: [{ dice: "d20", quantity: 1 }], mode: "normal" }, { randomInt: () => 20 }), true))
    expect(screen.getByText(success)).toBeTruthy()
    expect(screen.queryByTestId("critical-highlight")).toBeNull()
})

it("preserva a neutralidade de múltiplos dados, dados mistos, d12 e dano fixo", () => {
    const d20 = { dice: "d20" as const, quantity: 1, results: [20] }
    const result = rollDice({ terms: [{ dice: "d12", quantity: 1 }], mode: "normal" }, { randomInt: () => 1 })
    const view = render(card(result))
    expect(screen.queryByTestId("critical-highlight")).toBeNull()
    for (const terms of [[{ ...d20, results: [20, 1], quantity: 2 }], [d20, { dice: "d4" as const, quantity: 1, results: [1] }]]) {
        view.rerender(card({ ...result, terms, diceTotal: 21, total: 21 }))
        expect(screen.queryByTestId("critical-highlight")).toBeNull()
    }
    view.rerender(card({ ...result, terms: [], diceTotal: 0, modifier: 20, total: 20 }))
    expect(screen.queryByTestId("critical-highlight")).toBeNull()
    expect(view.container.querySelector("b")).toHaveTextContent("20")
})
