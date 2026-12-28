/** @vitest-environment happy-dom */
import { StrictMode, useEffect, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TableHeader } from "@/features/campaigns/components/table/TableHeader"
import { HEADER_CLOSE_MS } from "@/features/campaigns/hooks/useTableHeader"
import { closeDock, showDock } from "@/features/campaigns/table/dock"
import { useHeaderAlert } from "@/features/campaigns/table/header-alerts"

const life = { mounts: 0, unmounts: 0 }
function Action() {
    const [count, add] = useState(0)
    const [menu, open] = useState(false)
    useEffect(() => {
        life.mounts++
        return () => void life.unmounts++
    }, [])
    return (
        <>
            <button onClick={() => add(count + 1)}>Escudo {count}</button>
            <button aria-haspopup="menu" aria-expanded={menu} onClick={() => open(!menu)}>
                Qualidade
            </button>
            {/* Janela aberta por um botão do cabeçalho: no React é filha dele; no DOM, não. */}
            {createPortal(<div data-testid="window">Janela</div>, document.body)}
        </>
    )
}
function Alert({ text, live }: { text?: string; live?: boolean }) {
    useHeaderAlert("a", text, live)
    return null
}
const tree = (compact = false, extra?: ReactNode) => (
    <>
        <TableHeader back="/campanhas/c" campaign="Ilha" title="Na mesa: Torre" participants={<span>Ana · Na mesa</span>} call={null} compact={compact}>
            <Action />
        </TableHeader>
        <div data-testid="map" />
        {extra}
    </>
)
const strip = () => document.querySelector<HTMLElement>("[data-table-strip]")!
const toggle = () => within(strip()).getByRole("button", { name: "Ações da mesa" })
const isOpen = () => toggle().getAttribute("aria-expanded") === "true"
const mouse = { pointerType: "mouse", buttons: 0 }
const over = (element: Element, init = {}) => fireEvent.pointerOver(element, { ...mouse, ...init })
const leave = () => fireEvent.pointerOut(strip(), { ...mouse, relatedTarget: screen.getByTestId("map") })
const wait = (ms = HEADER_CLOSE_MS) => act(() => void vi.advanceTimersByTime(ms))
/** Um toque: o ponteiro some ao soltar e só depois vem o clique. Assíncrono para o observador de atributos responder. */
const tap = (element: Element) =>
    act(async () => {
        fireEvent.pointerDown(element, { pointerType: "touch", buttons: 1 })
        fireEvent.pointerUp(element, { pointerType: "touch" })
        fireEvent.pointerOut(element, { pointerType: "touch", relatedTarget: null })
        fireEvent.click(element, { detail: 1 })
    })
/** O happy-dom não distingue foco de teclado: aqui ele é declarado. */
const tabTo = (element: HTMLElement) => {
    const matches = element.matches.bind(element)
    element.matches = (selector: string) => selector === ":focus-visible" || matches(selector)
    act(() => element.focus())
}

beforeEach(() => {
    vi.useFakeTimers()
    life.mounts = life.unmounts = 0
})
afterEach(() => {
    cleanup()
    act(() => closeDock("more", "people"))
    vi.useRealTimers()
    vi.restoreAllMocks()
})

describe("com o mouse", () => {
    it("recolhido, a faixa mostra só voltar, título, participantes e o ícone", () => {
        render(tree())
        expect(isOpen()).toBe(false)
        expect(within(strip()).getByRole("link", { name: "Voltar ao lobby" }).getAttribute("href")).toBe("/campanhas/c")
        expect(within(strip()).getByRole("heading").textContent).toBe("Na mesa: Torre")
        expect(within(strip()).getByText("Ana · Na mesa")).toBeTruthy()
        expect(within(strip()).getAllByRole("button")).toEqual([toggle()])
        const actions = document.querySelector("[data-table-actions]")!
        expect(actions.className).toContain("opacity-0")
        expect(actions.className).not.toContain("pointer-events-auto")
    })
    it.each([
        ["o título", () => screen.getByRole("heading")],
        ["um participante", () => screen.getByText("Ana · Na mesa")],
        ["o espaço vazio", strip],
        ["o ícone", toggle],
    ])("abre ao passar por %s", (_, target) => {
        render(tree())
        over(target())
        expect(isOpen()).toBe(true)
    })
    it("não abre com um arraste passando por cima, nem com o que acontece numa janela", () => {
        render(tree())
        over(strip(), { buttons: 1 })
        expect(isOpen()).toBe(false)
        const window = screen.getByTestId("window")
        over(window)
        fireEvent.click(window, { detail: 1 })
        expect(isOpen()).toBe(false)
    })
    it("espera antes de recolher, e voltar a tempo a mantém aberta", () => {
        render(tree())
        over(strip())
        leave()
        wait(HEADER_CLOSE_MS - 1)
        over(screen.getByText(/^Escudo/))
        wait()
        expect(isOpen()).toBe(true)
        leave()
        wait()
        expect(isOpen()).toBe(false)
    })
    it("fica aberta com um menu dela aberto e recolhe depois que ele fecha", async () => {
        render(tree())
        over(strip())
        fireEvent.click(screen.getByText("Qualidade"), { detail: 1 })
        leave()
        wait()
        expect(isOpen()).toBe(true)
        // O observador de atributos responde numa microtarefa.
        await act(async () => void fireEvent.click(screen.getByText("Qualidade"), { detail: 1 }))
        wait()
        expect(isOpen()).toBe(false)
    })
    it("recolher não desmonta as ações nem perde o estado delas", () => {
        render(tree())
        over(strip())
        fireEvent.click(screen.getByText("Escudo 0"), { detail: 1 })
        leave()
        wait()
        expect(isOpen()).toBe(false)
        expect(screen.getByText("Escudo 1")).toBeTruthy()
        expect(life).toEqual({ mounts: 1, unmounts: 0 })
    })
})

describe("com o teclado", () => {
    it("chegar a uma ação abre a faixa, que fica aberta enquanto o foco estiver nela", () => {
        render(tree(false, <button>Fora</button>))
        tabTo(screen.getByText("Escudo 0"))
        expect(isOpen()).toBe(true)
        wait(HEADER_CLOSE_MS * 4)
        expect(isOpen()).toBe(true)
        act(() => screen.getByText("Fora").focus())
        wait()
        expect(isOpen()).toBe(false)
    })
    it("Esc recolhe e devolve o foco ao ícone; o ponteiro parado sobre a faixa não a reabre", () => {
        render(tree())
        over(strip())
        tabTo(screen.getByText("Escudo 0"))
        fireEvent.keyDown(document.activeElement!, { key: "Escape" })
        expect(isOpen()).toBe(false)
        expect(document.activeElement).toBe(toggle())
        fireEvent.pointerMove(strip(), mouse)
        expect(isOpen()).toBe(false)
        leave()
        over(strip())
        expect(isOpen()).toBe(true)
    })
})

describe("com o toque", () => {
    it.each([false, true])("abre no toque na faixa e recolhe no toque fora (tela pequena: %s)", async (compact) => {
        render(tree(compact))
        await tap(screen.getByRole("heading"))
        wait(HEADER_CLOSE_MS * 4)
        expect(isOpen()).toBe(true)
        // Abrir e fechar um menu das ações também não a recolhe.
        await tap(screen.getByText("Qualidade"))
        await tap(screen.getByText("Qualidade"))
        wait(HEADER_CLOSE_MS * 4)
        expect(isOpen()).toBe(true)
        fireEvent.pointerDown(screen.getByTestId("map"), { pointerType: "touch" })
        expect(isOpen()).toBe(false)
    })
    it("aberta por toque e recolhida, volta a seguir o mouse", async () => {
        render(tree())
        await tap(screen.getByRole("heading"))
        fireEvent.pointerDown(screen.getByTestId("map"), { pointerType: "touch" })
        over(strip())
        expect(isOpen()).toBe(true)
        leave()
        wait()
        expect(isOpen()).toBe(false)
    })
    it("Voltar é ação direta: não abre a faixa", async () => {
        render(tree())
        const link = screen.getByRole("link", { name: "Voltar ao lobby" })
        link.addEventListener("click", (e) => e.preventDefault())
        await tap(link)
        expect(isOpen()).toBe(false)
    })
    it("em tela pequena ocupa a vez dos outros painéis do dock", async () => {
        render(tree(true))
        act(() => showDock("people"))
        expect(isOpen()).toBe(false)
        await tap(toggle())
        expect(isOpen()).toBe(true)
        await tap(toggle())
        expect(isOpen()).toBe(false)
    })
})

it("expandir não muda a medida publicada para os controles do mapa", () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute("data-table-strip") ? 44 : 180
    })
    const height = () => document.documentElement.style.getPropertyValue("--table-header-height")
    const { unmount } = render(tree())
    expect(height()).toBe("44px")
    over(strip())
    expect(isOpen()).toBe(true)
    expect(height()).toBe("44px")
    unmount()
    expect(height()).toBe("")
})

it("um aviso vira ponto no ícone e texto para leitor de tela; a gravação vem antes dos outros", () => {
    function Second() {
        useHeaderAlert("b", "Esta sessão está sendo gravada", true)
        return null
    }
    const dot = () => document.querySelector("[data-table-alert]")?.getAttribute("data-table-alert")
    const { rerender } = render(<StrictMode>{tree(false, <Alert />)}</StrictMode>)
    expect(dot()).toBeUndefined()
    rerender(<StrictMode>{tree(false, <Alert text="Uma faixa de som não tocou" />)}</StrictMode>)
    expect(dot()).toBe("notice")
    rerender(<StrictMode>{tree(false, <><Alert text="Uma faixa de som não tocou" /><Second /></>)}</StrictMode>)
    expect(dot()).toBe("live")
    expect(within(strip()).getByRole("status").textContent).toBe("Esta sessão está sendo gravada. Uma faixa de som não tocou")
    expect(toggle().getAttribute("aria-describedby")).toBe(within(strip()).getByRole("status").id)
    rerender(<StrictMode>{tree()}</StrictMode>)
    expect(dot()).toBeUndefined()
})
