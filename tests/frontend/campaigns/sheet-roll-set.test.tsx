/** @vitest-environment happy-dom */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SheetRoll, SheetRollContext, SheetRollSet, SheetRollSuffix } from "@/features/campaign-shared/components/sheet-roll"
import { CalcTooltip } from "@/features/character-sheets/components/calc-tooltip"
import { announceAnchorMove } from "@/features/rules/utils/anchor-move"

const motion = vi.hoisted(() => ({ reduced: false }))
vi.mock("framer-motion", async (original) => ({ ...(await original<typeof import("framer-motion")>()), useReducedMotion: () => motion.reduced }))

const launch = vi.fn(),
    row = vi.fn()
let top = 100
beforeEach(() => {
    top = 100
    motion.reduced = false
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        if (this.matches("[data-window-scroll], [data-window-group]")) return new DOMRect(0, 0, 1000, 700)
        return new DOMRect(400, top, 24, 24)
    })
})
afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
})

const sheet = (waiting = false) => (
    <div data-window-group="preparation">
        <div data-window-scroll onClick={row}>
            <SheetRollContext.Provider value={launch}>
                <SheetRollSuffix.Provider value={() => " em segredo"}>
                    <SheetRollSet.Provider value={{ waiting }}>
                        <CalcTooltip formula="1 + 2" result="+3">
                            <span>Percepção</span>
                            <SheetRoll label="Percepção" roll="skill" choice="Percepção" />
                        </CalcTooltip>
                        <SheetRoll label="Furtividade" roll="skill" choice="Furtividade" />
                        <SheetRoll label="dano" roll="damage" choice="a" />
                    </SheetRollSet.Provider>
                </SheetRollSuffix.Provider>
            </SheetRollContext.Provider>
        </div>
    </div>
)
const die = (name = "Percepção") => screen.getByRole("button", { name: `Rolar ${name} em segredo` })
const side = (hint: "Desvantagem" | "Vantagem", name = "Percepção") => screen.getByRole("button", { name: `${hint}: rolar ${name} em segredo` })
const sides = () => document.querySelectorAll("[data-roll-side]:not([inert])")
const mouse = { pointerType: "mouse" },
    touch = { pointerType: "touch", clientX: 10, clientY: 10 }
const enter = (element: Element, from: Element = document.body) => {
    fireEvent.pointerOut(from, { ...mouse, relatedTarget: element })
    fireEvent.pointerOver(element, { ...mouse, relatedTarget: from })
}
const leave = (element: Element) => fireEvent.pointerOut(element, { ...mouse, relatedTarget: document.body })
const picked = { roll: "skill", choice: "Percepção" }

describe("ponteiro", () => {
    it("em repouso só existe o dado, e passar o mouse abre os três sem lançar", async () => {
        render(sheet())
        expect(sides()).toHaveLength(0)
        enter(die())
        await waitFor(() => expect(side("Desvantagem")).toBeVisible())
        await waitFor(() => expect(side("Vantagem")).toBeVisible())
        expect(launch).not.toHaveBeenCalled()
    })

    it("com movimento reduzido, os lados já aparecem no lugar", () => {
        const { unmount } = render(sheet())
        enter(die())
        expect(side("Vantagem").style.transform).toContain("translateX(-26px)")
        unmount()
        motion.reduced = true
        render(sheet())
        enter(die())
        expect(side("Vantagem")).toBeVisible()
        expect(side("Vantagem").style.transform).not.toContain("translateX")
    })

    it("ir de um lado ao outro mantém tudo aberto, e sair recolhe e retira os lados", async () => {
        vi.useFakeTimers()
        render(sheet())
        enter(die())
        const [left, right] = [side("Desvantagem"), side("Vantagem")]
        enter(left, die())
        enter(die(), left)
        enter(right, die())
        act(() => vi.advanceTimersByTime(500))
        expect(sides()).toHaveLength(2)
        leave(right)
        act(() => vi.advanceTimersByTime(40))
        // Voltar dentro da tolerância não pisca.
        enter(right)
        act(() => vi.advanceTimersByTime(500))
        expect(sides()).toHaveLength(2)
        leave(right)
        act(() => vi.advanceTimersByTime(80))
        expect(sides()).toHaveLength(0)
        vi.useRealTimers()
        await waitFor(() => expect(document.querySelector("[data-roll-side]")).toBeNull())
        expect(launch).not.toHaveBeenCalled()
    })

    it("cada botão lança uma vez no próprio modo, sem acionar a linha de baixo", () => {
        render(sheet())
        enter(die())
        fireEvent.click(side("Desvantagem"))
        fireEvent.click(die())
        fireEvent.click(side("Vantagem"))
        expect(launch.mock.calls).toEqual([
            [picked, "disadvantage"],
            [picked, "normal"],
            [picked, "advantage"],
        ])
        expect(row).not.toHaveBeenCalled()
    })

    it("a vantagem vale só para aquela rolagem", () => {
        render(sheet())
        enter(die())
        fireEvent.click(side("Vantagem"))
        fireEvent.click(die("Furtividade"))
        expect(launch).toHaveBeenLastCalledWith({ roll: "skill", choice: "Furtividade" }, "normal")
    })

    it("o centro lança sem ninguém ter passado o mouse", () => {
        render(sheet())
        fireEvent.click(die())
        expect(launch).toHaveBeenCalledExactlyOnceWith(picked, "normal")
    })

    it("abrir outro dado fecha o anterior", () => {
        render(sheet())
        act(() => die().focus())
        enter(die("Furtividade"))
        expect(sides()).toHaveLength(2)
        expect(side("Vantagem", "Furtividade").closest("[inert]")).toBeNull()
    })

    it("os lados ficam na camada da janela, seguem a rolagem e fecham quando o dado sai da vista", () => {
        render(sheet())
        enter(die())
        const area = side("Vantagem").parentElement!
        expect(area.parentElement).toHaveAttribute("data-window-group")
        expect(area.style.top).toBe("100px")
        top = 60
        act(() => announceAnchorMove())
        expect(area.style.top).toBe("60px")
        top = -200
        act(() => announceAnchorMove())
        expect(sides()).toHaveLength(0)
    })

    it("a roda sobre um lado recolhe o conjunto e, com Ctrl, não amplia a página", () => {
        render(sheet())
        enter(die())
        const wheel = new WheelEvent("wheel", { ctrlKey: true, bubbles: true, cancelable: true })
        // O happy-dom não repassa o Ctrl do construtor.
        Object.defineProperty(wheel, "ctrlKey", { value: true })
        act(() => void side("Vantagem").dispatchEvent(wheel))
        expect(wheel.defaultPrevented).toBe(true)
        expect(sides()).toHaveLength(0)
    })

    it("dano continua um botão só, sem modo", () => {
        render(sheet())
        enter(die("dano"))
        expect(sides()).toHaveLength(0)
        fireEvent.click(die("dano"))
        expect(launch).toHaveBeenCalledExactlyOnceWith({ roll: "damage", choice: "a" })
    })

    it("as dicas dizem só o modo, e a de cálculo se esconde enquanto o conjunto está aberto", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
        render(sheet())
        const name = screen.getByText("Percepção")
        fireEvent.mouseOver(name)
        expect(screen.getByText("Resultado")).toBeInTheDocument()
        enter(die())
        expect(screen.queryByText("Resultado")).toBeNull()
        for (const hint of ["Desvantagem", "Vantagem"] as const) {
            enter(side(hint), die())
            expect(screen.getByRole("tooltip")).toHaveTextContent(new RegExp(`^${hint}$`))
            enter(die(), side(hint))
        }
        leave(die())
        act(() => vi.advanceTimersByTime(80))
        expect(screen.getByText("Resultado")).toBeInTheDocument()
    })
})

describe("teclado", () => {
    it("o foco abre, as setas andam entre os três e Esc recolhe e volta ao centro", () => {
        render(sheet())
        act(() => die().focus())
        expect(sides()).toHaveLength(2)
        fireEvent.keyDown(die(), { key: "ArrowLeft" })
        expect(side("Desvantagem")).toHaveFocus()
        fireEvent.keyDown(side("Desvantagem"), { key: "ArrowRight" })
        expect(die()).toHaveFocus()
        fireEvent.keyDown(die(), { key: "ArrowRight" })
        expect(side("Vantagem")).toHaveFocus()
        expect(sides()).toHaveLength(2)
        fireEvent.click(side("Vantagem"))
        expect(launch).toHaveBeenCalledExactlyOnceWith(picked, "advantage")
        fireEvent.keyDown(side("Vantagem"), { key: "Escape" })
        expect(die()).toHaveFocus()
        expect(sides()).toHaveLength(0)
        // Recolhido, a seta abre de novo já no lado pedido.
        fireEvent.keyDown(die(), { key: "ArrowRight" })
        expect(side("Vantagem")).toHaveFocus()
    })

    it("levar o foco para outro dado recolhe o anterior", () => {
        render(sheet())
        act(() => die().focus())
        act(() => die("dano").focus())
        expect(sides()).toHaveLength(0)
    })
})

describe("toque", () => {
    beforeEach(() => void vi.useFakeTimers())
    const tap = (element: Element) => {
        fireEvent.pointerDown(element, touch)
        fireEvent.pointerUp(element, touch)
        fireEvent.click(element, { detail: 1 })
    }

    it("tocar lança normalmente, sem abrir", () => {
        render(sheet())
        tap(die())
        act(() => vi.advanceTimersByTime(1000))
        expect(launch).toHaveBeenCalledExactlyOnceWith(picked, "normal")
        expect(sides()).toHaveLength(0)
    })

    it("o toque longo só abre, com as duas dicas, e a escolha lança e recolhe", () => {
        render(sheet())
        fireEvent.pointerDown(die(), touch)
        act(() => vi.advanceTimersByTime(400))
        expect(sides()).toHaveLength(2)
        expect(screen.getAllByRole("tooltip").map((tip) => tip.textContent)).toEqual(expect.arrayContaining(["Desvantagem", "Vantagem"]))
        fireEvent.pointerUp(die(), touch)
        fireEvent.click(die(), { detail: 1 })
        expect(launch).not.toHaveBeenCalled()
        tap(side("Desvantagem"))
        expect(launch).toHaveBeenCalledExactlyOnceWith(picked, "disadvantage")
        expect(sides()).toHaveLength(0)
    })

    it("tocar fora fecha sem lançar, e arrastar cancela o toque longo", () => {
        render(sheet())
        fireEvent.pointerDown(die(), touch)
        act(() => vi.advanceTimersByTime(400))
        fireEvent.pointerUp(die(), touch)
        fireEvent.pointerDown(screen.getByText("Percepção"), touch)
        expect(sides()).toHaveLength(0)

        fireEvent.pointerDown(die(), touch)
        fireEvent.pointerMove(die(), { ...touch, clientY: 19 })
        act(() => vi.advanceTimersByTime(1000))
        expect(sides()).toHaveLength(0)
        expect(launch).not.toHaveBeenCalled()
    })
})

it("esperando a confirmação, os botões ficam à vista com o foco e não lançam", () => {
    const { rerender } = render(sheet())
    act(() => die().focus())
    fireEvent.keyDown(die(), { key: "ArrowRight" })
    rerender(sheet(true))
    expect(side("Vantagem")).toHaveFocus()
    for (const button of [side("Vantagem"), side("Desvantagem"), die(), die("dano")]) {
        expect(button).toHaveAttribute("aria-disabled", "true")
        fireEvent.click(button)
    }
    expect(launch).not.toHaveBeenCalled()
    rerender(sheet())
    fireEvent.click(side("Vantagem"))
    expect(launch).toHaveBeenCalledExactlyOnceWith(picked, "advantage")
})
