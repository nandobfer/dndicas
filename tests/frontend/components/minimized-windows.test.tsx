/** @vitest-environment happy-dom */
import { useContext, useLayoutEffect, useState } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { WindowProvider, useWindows } from "@/core/context/window-context"
import { MINIMIZED_WINDOWS_HEIGHT_VAR } from "@/core/context/minimized-windows"
import { PreparationCloseGuard, PreparationWindow } from "@/features/campaigns/components/table/PreparationWindow"
import { TableWindow } from "@/features/campaigns/components/window"

/** Janela com rascunho: enquanto ele existe, fechar pede confirmação dentro dela. */
function Draft() {
    const guardRef = useContext(PreparationCloseGuard)
    const [text, write] = useState(""),
        [asking, ask] = useState<(() => void) | null>(null)
    // Como o `useUnsavedGuard`: a guarda só existe enquanto há o que perder.
    useLayoutEffect(() => {
        if (!guardRef || !text) return
        guardRef.current = (close) => ask(() => close)
        return () => {
            guardRef.current = null
        }
    }, [guardRef, text])
    return (
        <>
            <input aria-label="Nota" value={text} onChange={(e) => write(e.target.value)} />
            {asking && <button onClick={asking}>Descartar</button>}
        </>
    )
}
const closed = vi.fn()
function Desk() {
    const { addWindow } = useWindows()
    const [open, set] = useState(["Escudo do Mestre", "Combate"])
    const close = (title: string) => () => {
        closed(title)
        set((all) => all.filter((other) => other !== title))
    }
    return (
        <>
            <button onClick={() => addWindow({ id: "ladino", title: "Ladino", content: "Classe" })}>Abrir Ladino</button>
            {open.includes("Escudo do Mestre") && (
                <PreparationWindow title="Escudo do Mestre" size="shield" close={close("Escudo do Mestre")}>
                    <Draft />
                </PreparationWindow>
            )}
            {open.includes("Combate") && (
                <PreparationWindow title="Combate" size="panel" close={close("Combate")}>
                    <p>Rodada 3</p>
                </PreparationWindow>
            )}
        </>
    )
}
const mount = () => render(<WindowProvider><Desk /></WindowProvider>)
const bar = () => screen.getByTestId("glass-windows-taskbar")
const entries = () => within(bar()).queryAllByRole("button", { name: /^Restaurar janela/ }).map((b) => b.getAttribute("aria-label")!.replace("Restaurar janela ", ""))
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
const inBar = (name: string) => fireEvent.click(within(bar()).getByRole("button", { name }))
const minimize = (...titles: string[]) => titles.forEach((title) => click(`Minimizar janela ${title}`))
/** A entrada que saiu ainda anima por um instante. */
const listed = (...titles: string[]) => waitFor(() => expect(entries()).toEqual(titles))

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    closed.mockReset()
})

it.each([
    [["Ladino", "Escudo do Mestre", "Combate"]],
    [["Combate", "Ladino", "Escudo do Mestre"]],
    [["Escudo do Mestre", "Combate", "Ladino"]],
])("põe entidades e janelas da mesa na mesma barra, na ordem em que saíram: %j", async (titles) => {
    mount()
    click("Abrir Ladino")
    minimize(...titles)
    await listed(...titles)
    expect(screen.queryByText(/^(Restaurar|Mostrar) ·/)).toBeNull()
    expect(screen.getAllByTestId("glass-windows-taskbar")).toHaveLength(1)
})
it("restaurar uma mantém as outras na barra e devolve a janela como estava", async () => {
    mount()
    click("Abrir Ladino")
    const note = screen.getByLabelText("Nota")
    fireEvent.change(note, { target: { value: "Goblins" } })
    minimize("Escudo do Mestre", "Ladino", "Combate")
    expect(note.closest("[hidden]")).toBeTruthy()
    inBar("Restaurar janela Escudo do Mestre")
    await listed("Ladino", "Combate")
    expect(screen.getByLabelText("Nota")).toBe(note)
    expect(note).toHaveValue("Goblins")
    expect(note.closest("[hidden]")).toBeNull()
    // Minimizada de novo, vai para o fim, sem entrada repetida.
    minimize("Escudo do Mestre")
    await listed("Ladino", "Combate", "Escudo do Mestre")
})
it("fechar pela barra sai direto sem alterações e pede confirmação na janela quando há rascunho", async () => {
    mount()
    fireEvent.change(screen.getByLabelText("Nota"), { target: { value: "Goblins" } })
    minimize("Escudo do Mestre", "Combate")
    inBar("Fechar janela Combate")
    expect(closed.mock.calls).toEqual([["Combate"]])
    await listed("Escudo do Mestre")
    inBar("Fechar janela Escudo do Mestre")
    expect(closed).toHaveBeenCalledTimes(1)
    const discard = screen.getByText("Descartar")
    expect(discard.closest("[hidden]")).toBeNull()
    expect(screen.getByLabelText("Nota")).toHaveValue("Goblins")
    await listed()
    fireEvent.click(discard)
    expect(closed).toHaveBeenLastCalledWith("Escudo do Mestre")
})
it("a janela de comando minimiza de verdade, e pedi-la de novo a traz de volta", async () => {
    const close = vi.fn()
    const tree = (attention: number) => (
        <WindowProvider>
            <TableWindow title="Gravação da sessão" size="recording" attention={attention} close={close}>
                <input aria-label="Título" />
            </TableWindow>
        </WindowProvider>
    )
    const { rerender } = render(tree(0))
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: "Sessão 4" } })
    minimize("Gravação da sessão")
    expect(close).not.toHaveBeenCalled()
    await listed("Gravação da sessão")
    rerender(tree(1))
    await listed()
    expect(screen.getByLabelText("Título")).toHaveValue("Sessão 4")
    expect(screen.getByLabelText("Título").closest("[hidden]")).toBeNull()
})
it("uma confirmação aberta por cima de outra janela não minimiza", () => {
    render(<WindowProvider><TableWindow front title="Encerrar?" size="confirm" close={vi.fn()}>Certeza?</TableWindow></WindowProvider>)
    expect(screen.queryByRole("button", { name: /^Minimizar/ })).toBeNull()
    expect(screen.getByRole("button", { name: "Fechar janela Encerrar?" })).toBeTruthy()
})
it("publica a altura só enquanto há janelas na barra", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(52)
    const height = () => document.documentElement.style.getPropertyValue(MINIMIZED_WINDOWS_HEIGHT_VAR)
    mount()
    expect(height()).toBe("")
    minimize("Combate")
    expect(height()).toBe("52px")
    await act(async () => inBar("Restaurar janela Combate"))
    expect(height()).toBe("")
})

it("um título longo encurta dentro da barra e deixa os botões da entrada inteiros", async () => {
    const title = "Preparação · Salão submerso do templo esquecido de Santo Expedito do Norte"
    render(
        <WindowProvider>
            <PreparationWindow title={title} close={() => {}}>a</PreparationWindow>
        </WindowProvider>,
    )
    minimize(title)
    await listed(title)
    // Do texto até a barra, cada nível tem teto ou pode encolher: um só sem isso leva a entrada até os botões globais.
    const text = within(bar()).getByText(title)
    expect(text).toHaveClass("truncate")
    expect(text.parentElement).toHaveClass("overflow-hidden", "flex-1")
    const item = text.closest<HTMLElement>("[data-glass-window]")!
    expect(item.firstElementChild).toHaveClass("max-w-full")
    expect(item.style.maxWidth).toBe("100%")
    expect(item.parentElement).toHaveClass("min-w-0", "max-w-full")
    expect(item.parentElement).not.toHaveClass("shrink-0")
    expect(within(item).getByRole("button", { name: `Fechar janela ${title}` }).parentElement).toHaveClass("shrink-0")
})
