/** @vitest-environment happy-dom */
import { useState } from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { GlassDropdownMenuItem } from "@/components/ui/glass-dropdown-menu"
import { EntityPopover, EntityPopoverActions } from "@/features/rules/components/entity-popover"

const opened = vi.fn()
const names: Record<string, string> = { a: "Ana", b: "Brumas", c: "Coroa", d: "Dora" }

/** Cada entidade cita as outras: A → B → A é um ciclo e A → B → C → D passa do limite. */
function Mention({ id, cites }: { id: string; cites: Record<string, string[]> }) {
    const menu = <GlassDropdownMenuItem onSelect={() => opened(`menu:${id}`)}>Copiar</GlassDropdownMenuItem>
    return (
        <EntityPopover
            entityKey={id}
            delayDuration={0}
            onOpen={() => opened(id)}
            menu={menu}
            content={({ close }) => (
                <div data-testid={`tooltip-${id}`}>
                    {(cites[id] ?? []).map((other) => (
                        <Mention key={other} id={other} cites={cites} />
                    ))}
                    <EntityPopoverActions onOpen={() => opened(id)} menu={menu} close={close} />
                </div>
            )}
        >
            <button type="button">{names[id]}</button>
        </EntityPopover>
    )
}

const mention = (name: string) => screen.getByRole("button", { name, hidden: true })
async function enter(name: string, id: string) {
    act(() => mention(name).focus())
    fireEvent.keyDown(mention(name), { key: "ArrowDown" })
    await screen.findByTestId(`tooltip-${id}`)
}

afterEach(() => {
    opened.mockClear()
    vi.useRealTimers()
})

describe("EntityPopover", () => {
    it("mouse: abre ao passar, continua aberto dentro do tooltip e fecha ao sair", async () => {
        vi.useFakeTimers()
        render(<Mention id="a" cites={{}} />)
        fireEvent.mouseEnter(mention("Ana"))
        act(() => void vi.advanceTimersByTime(50))
        const tooltip = screen.getByTestId("tooltip-a")
        fireEvent.mouseLeave(mention("Ana"))
        fireEvent.mouseEnter(tooltip.closest("[data-mention-interaction-surface]")!)
        act(() => void vi.advanceTimersByTime(2000))
        expect(screen.getByTestId("tooltip-a")).toBeTruthy()
        fireEvent.mouseLeave(tooltip.closest("[data-mention-interaction-surface]")!)
        act(() => void vi.advanceTimersByTime(2000))
        expect(screen.queryByTestId("tooltip-a")).toBeNull()
    })

    it("mouse: clique abre os detalhes e o botão direito abre o menu", async () => {
        render(<Mention id="a" cites={{}} />)
        fireEvent.click(mention("Ana"))
        expect(opened).toHaveBeenCalledWith("a")
        fireEvent.contextMenu(mention("Ana"))
        fireEvent.click(await screen.findByRole("menuitem", { name: "Copiar" }))
        expect(opened).toHaveBeenCalledWith("menu:a")
    })

    it("teclado: a seta entra no tooltip e o Escape devolve o foco ao gatilho", async () => {
        render(<Mention id="a" cites={{}} />)
        await enter("Ana", "a")
        await waitFor(() => expect(document.activeElement?.textContent).toContain("Abrir"))
        fireEvent.keyDown(document.activeElement!, { key: "Escape" })
        await waitFor(() => expect(screen.queryByTestId("tooltip-a")).toBeNull())
        expect(document.activeElement).toBe(mention("Ana"))
    })

    it("toque: abre o tooltip em vez dos detalhes, que ficam no botão Abrir", async () => {
        render(<Mention id="a" cites={{}} />)
        fireEvent.pointerDown(mention("Ana"), { pointerType: "touch" })
        fireEvent.pointerUp(mention("Ana"), { pointerType: "touch" })
        fireEvent.click(mention("Ana"))
        await screen.findByTestId("tooltip-a")
        expect(opened).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole("button", { name: "Abrir" }))
        expect(opened).toHaveBeenCalledWith("a")
    })

    it("toque longo abre o menu e não conta como toque", async () => {
        vi.useFakeTimers()
        render(<Mention id="a" cites={{}} />)
        fireEvent.pointerDown(mention("Ana"), { pointerType: "touch" })
        act(() => void vi.advanceTimersByTime(1000))
        fireEvent.pointerUp(mention("Ana"), { pointerType: "touch" })
        fireEvent.click(mention("Ana"))
        expect(screen.getByRole("menuitem", { name: "Copiar" })).toBeTruthy()
        expect(screen.queryByTestId("tooltip-a")).toBeNull()
        expect(opened).not.toHaveBeenCalled()
    })

    it("ciclo A → B → A: a entidade já aberta só oferece os detalhes", async () => {
        render(<Mention id="a" cites={{ a: ["b"], b: ["a"] }} />)
        await enter("Ana", "a")
        await enter("Brumas", "b")
        const again = screen.getByTestId("tooltip-b").querySelector("button")!
        act(() => again.focus())
        fireEvent.keyDown(again, { key: "ArrowDown" })
        expect(screen.getAllByTestId("tooltip-a")).toHaveLength(1)
        fireEvent.click(again)
        expect(opened).toHaveBeenCalledWith("a")
    })

    it("vai até três níveis, e o Escape volta um por vez", async () => {
        render(<Mention id="a" cites={{ a: ["b"], b: ["c"], c: ["d"] }} />)
        await enter("Ana", "a")
        await enter("Brumas", "b")
        await enter("Coroa", "c")
        act(() => mention("Dora").focus())
        fireEvent.keyDown(mention("Dora"), { key: "ArrowDown" })
        expect(screen.queryByTestId("tooltip-d")).toBeNull()

        fireEvent.keyDown(mention("Dora"), { key: "Escape" })
        await waitFor(() => expect(screen.queryByTestId("tooltip-c")).toBeNull())
        expect(document.activeElement).toBe(mention("Coroa"))
        expect(screen.getByTestId("tooltip-b")).toBeTruthy()
        fireEvent.keyDown(mention("Coroa"), { key: "Escape" })
        await waitFor(() => expect(screen.queryByTestId("tooltip-b")).toBeNull())
        expect(document.activeElement).toBe(mention("Brumas"))
        expect(screen.getByTestId("tooltip-a")).toBeTruthy()
    })

    it("não aciona o card clicável em volta", () => {
        const card = vi.fn()
        function Card() {
            const [count, setCount] = useState(0)
            return (
                <div onClick={() => (card(), setCount(count + 1))}>
                    <Mention id="a" cites={{}} />
                </div>
            )
        }
        render(<Card />)
        fireEvent.click(mention("Ana"))
        expect(card).not.toHaveBeenCalled()
    })
})
