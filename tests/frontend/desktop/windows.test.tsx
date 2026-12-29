/** @vitest-environment happy-dom */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useContext, useEffect, useState, type ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { info, installWindows, removeDesktop } from "./fake-desktop"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))

const SHEET = { kind: "sheet", key: "sheet:character:1" } as const
let views: Window[] = []
/** Montagens do conteúdo, contadas a partir de quando ele é destacado. */
let fresh: ReturnType<typeof vi.fn>[] = []

async function setup({ saved, old = false }: { saved?: Parameters<typeof installWindows>[0]; old?: boolean } = {}) {
    const desktop = installWindows(saved, old ? { desktop_info: () => info } : {})
    const { calls, opening } = desktop
    views = desktop.views
    await (await import("@/features/desktop/runtime")).connectDesktop()
    const { DesktopWindows, DesktopWindowsMenu } = await import("@/features/desktop/windows/DesktopWindows")
    const { PreparationWindow, PreparationCloseGuard } = await import("@/features/campaigns/components/table/PreparationWindow")
    const { useRestoredWindows } = await import("@/features/desktop/windows/useDetachable")
    const mounts = vi.fn(),
        unmounts = vi.fn(),
        guard = { current: null as ((close: () => void) => void) | null }
    fresh = [mounts, unmounts]
    function Draft() {
        const ref = useContext(PreparationCloseGuard)
        useEffect(() => {
            if (ref) ref.current = guard.current
        })
        useEffect(() => {
            mounts()
            return () => void unmounts()
        }, [])
        return <input aria-label="Nome" defaultValue="Arannis" />
    }
    function Table({ start = false }: { start?: boolean }) {
        const [open, set] = useState(start)
        useRestoredWindows("sheet", true, (key) => {
            if (key === SHEET.key) set(true)
            return key === SHEET.key
        })
        return open ? (
            <PreparationWindow title="Arannis" detach={SHEET} close={() => set(false)}>
                <Draft />
            </PreparationWindow>
        ) : null
    }
    const mesa = (children: ReactNode, role = "owner", simulating = false) => (
        <DesktopWindows userId="u1" campaignId="c1" role={role} simulating={simulating}>
            <DesktopWindowsMenu />
            {children}
        </DesktopWindows>
    )
    return { Table, mesa, calls, invoke: desktop.invoke, opening, open: desktop.open, mounts, unmounts, guard }
}
const signals = (invoke: Awaited<ReturnType<typeof setup>>["invoke"]) => invoke.mock.calls.filter(([command]) => command === "desktop_diagnostics_mark").map(([, args]) => args?.signal)
const notice = (detail: object) => act(async () => void window.dispatchEvent(new CustomEvent("dndicas-desktop-window", { detail })))
const field = (view: Window) => view.document.querySelector<HTMLInputElement>("input")
const detach = async () => {
    fresh.forEach((mock) => mock.mockClear())
    fireEvent.click(await screen.findByRole("button", { name: "Destacar janela: Arannis" }))
    await waitFor(() => expect(views[0] && field(views[0])).toBeTruthy())
}

beforeEach(() => {
    vi.resetModules()
    views = []
})
afterEach(() => {
    cleanup()
    removeDesktop()
    vi.restoreAllMocks()
})

it("na web e nas instalações anteriores, a janela não muda", async () => {
    const { Table, mesa, calls } = await setup({ old: true })
    render(mesa(<Table start />))
    expect(screen.getByLabelText("Nome")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Destacar janela/ })).toBeNull()
    expect(screen.queryByRole("button", { name: /^Janelas/ })).toBeNull()
    expect(calls("saved")).toEqual([])
})

it("destacar e reintegrar levam o mesmo conteúdo, com o que foi digitado", async () => {
    const { Table, mesa, calls, mounts, unmounts } = await setup()
    render(mesa(<Table start />))
    const input = screen.getByLabelText<HTMLInputElement>("Nome")
    fireEvent.change(input, { target: { value: "Rascunho" } })
    await detach()
    expect(calls("prepare")).toEqual([{ ...SHEET, context: "u1:c1:owner", restored: false }])
    expect(field(views[0])).toBe(input)
    expect(views[0].document.title).toBe("Arannis")
    await waitFor(() => expect(calls("control")).toContainEqual({ id: 1, action: "ready" }))

    const back = views[0].document.querySelector<HTMLElement>("[aria-label='Reintegrar à mesa: Arannis']")!
    fireEvent.click(back)
    await waitFor(() => expect(document.body.contains(input)).toBe(true))
    expect(input.value).toBe("Rascunho")
    expect(calls("control")).toContainEqual({ id: 1, action: "close" })
    expect(calls("save").at(-1)).toMatchObject({ key: SHEET.key, detached: false })
    expect(mounts).not.toHaveBeenCalled()
    expect(unmounts).not.toHaveBeenCalled()
})

it("se a janela não abrir, o conteúdo continua na mesa e dá para tentar de novo", async () => {
    const { Table, mesa, calls, unmounts, opening } = await setup()
    opening.mockReturnValueOnce(null)
    const { toast } = await import("sonner")
    render(mesa(<Table start />))
    fireEvent.click(screen.getByRole("button", { name: "Destacar janela: Arannis" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledOnce())
    expect(screen.getByLabelText("Nome")).toBeTruthy()
    // Uma falha, contada pelo aplicativo. Fechar por vontade da pessoa é outra ação.
    expect(calls("control")).toEqual([{ id: 1, action: "failed" }])
    await detach()
    expect(unmounts).not.toHaveBeenCalled()
})

it("fechar pelo sistema passa pela guarda da janela", async () => {
    const { Table, mesa, calls, guard } = await setup()
    let proceed: (() => void) | undefined
    guard.current = (close) => (proceed = close)
    render(mesa(<Table start />))
    await detach()
    await notice({ type: "close", id: 1 })
    expect(proceed).toBeTypeOf("function")
    expect(field(views[0])).toBeTruthy()
    await act(async () => proceed!())
    expect(field(views[0])).toBeNull()
    expect(document.querySelector("input")).toBeNull()
    expect(calls("control")).toContainEqual({ id: 1, action: "close" })
    expect(calls("save").at(-1)).toMatchObject({ detached: false })
})

it("janela encerrada por fora devolve o conteúdo à mesa", async () => {
    const { Table, mesa, unmounts } = await setup()
    render(mesa(<Table start />))
    await detach()
    await notice({ type: "closed", id: 1 })
    expect(screen.getByLabelText("Nome")).toBeTruthy()
    expect(unmounts).not.toHaveBeenCalled()
})

it("restaura o que estava destacado e ignora o que a pessoa não pode mais ver", async () => {
    const saved = [
        { ...SHEET, detached: true, zoom: null },
        { kind: "sheet", key: "sheet:character:9", detached: true, zoom: null },
        { kind: "shield", key: "shield", detached: false, zoom: null },
    ]
    const { Table, mesa, calls } = await setup({ saved })
    render(mesa(<Table />))
    await waitFor(() => expect(views[0] && field(views[0])).toBeTruthy())
    expect(calls("prepare")).toEqual([{ ...SHEET, context: "u1:c1:owner", restored: true }])
    const { windowsState } = await import("@/features/desktop/windows/coordinator")
    expect(windowsState().pending).toEqual([])
})

it("a mesa que remonta a ficha usa a mesma janela", async () => {
    const { Table, mesa, calls } = await setup()
    const view = render(mesa(<Table key="a" start />))
    await detach()
    view.rerender(mesa(<Table key="b" />))
    await waitFor(() => expect(field(views[0])).toBeTruthy())
    expect(views).toHaveLength(1)
    expect(calls("control")).not.toContainEqual({ id: 1, action: "close" })
})

it("trocar de papel ou sair da mesa fecha as janelas sem apagar a organização", async () => {
    const { Table, mesa, calls } = await setup()
    const view = render(mesa(<Table start />))
    await detach()
    view.unmount()
    await waitFor(() => expect(calls("control")).toContainEqual({ id: 1, action: "close" }))
    expect(calls("save")).toEqual([])
    expect(field(views[0])).toBeNull()
})

it("quem troca de papel sem sair da mesa volta com o conteúdo para ela", async () => {
    const { Table, mesa, calls } = await setup()
    const view = render(mesa(<Table start />))
    await detach()
    view.rerender(mesa(<Table start />, "player"))
    await waitFor(() => expect(calls("control")).toContainEqual({ id: 1, action: "close" }))
    expect(screen.getByLabelText("Nome")).toBeTruthy()
    expect(calls("saved").at(-1)).toEqual({ context: "u1:c1:player" })
})

it("sair com alterações por salvar pergunta; sem elas, sai direto", async () => {
    const { mesa, calls } = await setup()
    const { holdUpdates } = await import("@/features/desktop/update-activity")
    render(mesa(null))
    const table = holdUpdates("table")
    await notice({ type: "exit", id: null })
    await waitFor(() => expect(calls("leave")).toEqual([{ decision: "leave" }]))

    const release = holdUpdates("sheet")
    await notice({ type: "exit", id: null })
    fireEvent.click(await screen.findByRole("button", { name: "Voltar" }))
    await waitFor(() => expect(calls("leave").slice(1)).toEqual([{ decision: "wait" }, { decision: "stay" }]))
    release()
    table()
})

it("com a principal minimizada, os quadros de animação saem de uma janela à vista", async () => {
    const own = { request: vi.fn(() => 7), cancel: vi.fn() }
    const frames: NonNullable<Window["__DNDICAS_FRAMES__"]> = { ...own }
    window.__DNDICAS_FRAMES__ = frames
    const { connectView } = await import("@/features/desktop/windows/bridge")
    const view = installWindows().open()
    const shown = vi.fn(() => 3)
    view.requestAnimationFrame = shown
    const link = connectView(view)
    const callback = vi.fn()
    frames.request(callback)
    expect(own.request).toHaveBeenCalledOnce()

    const page = Object.getPrototypeOf(document) as object
    Object.defineProperty(page, "hidden", { configurable: true, value: true })
    Object.defineProperty(view.document, "hidden", { configurable: true, value: false })
    document.dispatchEvent(new Event("visibilitychange"))
    // O que já estava pedido também muda de janela.
    expect(own.cancel).toHaveBeenCalledWith(7)
    expect(shown).toHaveBeenCalledOnce()
    ;(shown.mock.calls[0] as unknown as [FrameRequestCallback])[0](0)
    expect(callback).toHaveBeenCalledOnce()
    // A mesa continua em uso enquanto alguma janela dela está à vista.
    expect(document.hidden).toBe(false)
    link.stop()
    expect(document.hidden).toBe(true)
    Reflect.deleteProperty(page, "hidden")
    Reflect.deleteProperty(window, "__DNDICAS_FRAMES__")
})

it("redefinir durante a abertura vence: a janela atrasada não abre nem volta a ser salva", async () => {
    const { Table, mesa, calls, opening, open, unmounts } = await setup()
    const { resetWindows } = await import("@/features/desktop/windows/coordinator")
    // A página da janela demora a carregar.
    opening.mockImplementationOnce(() => {
        const view = open()
        view.document.body.innerHTML = ""
        return view
    })
    render(mesa(<Table start />))
    const button = await screen.findByRole("button", { name: "Destacar janela: Arannis" })
    unmounts.mockClear()
    fireEvent.click(button)
    await waitFor(() => expect(views).toHaveLength(1))
    await act(async () => {
        const reset = resetWindows()
        views[0].document.body.innerHTML = "<p data-desktop-surface></p>"
        await reset
    })
    expect(calls("control")).toEqual([{ id: 1, action: "close" }])
    expect(calls("save").every((save) => save?.detached === false)).toBe(true)
    expect(calls("reset")).toHaveLength(1)
    expect(field(views[0])).toBeNull()
    expect(screen.getByLabelText("Nome")).toBeTruthy()
    expect(unmounts).not.toHaveBeenCalled()
})

it("ver como jogador recolhe a janela sem perder o que foi digitado, e ela volta ao sair", async () => {
    const saved = [{ ...SHEET, detached: true, zoom: null }]
    const { Table, mesa, calls, unmounts } = await setup({ saved })
    const view = render(mesa(<Table />))
    await waitFor(() => expect(views[0] && field(views[0])).toBeTruthy())
    fireEvent.change(field(views[0])!, { target: { value: "Rascunho" } })
    unmounts.mockClear()

    view.rerender(mesa(<Table />, "owner", true))
    // No mesmo desenho em que a visão muda, sem esperar o aplicativo.
    expect(field(views[0])).toBeNull()
    expect(document.querySelector("input")).toBeNull()
    await waitFor(() => expect(calls("control")).toContainEqual({ id: 1, action: "close" }))
    expect(calls("save")).toEqual([])

    view.rerender(mesa(<Table />))
    await waitFor(() => expect(views[1] && field(views[1])?.value).toBe("Rascunho"))
    expect(unmounts).not.toHaveBeenCalled()
})

it("a dica de cálculo aparece na janela em que a ficha está e cabe nela", async () => {
    const { mesa } = await setup()
    const { PreparationWindow } = await import("@/features/campaigns/components/table/PreparationWindow")
    const { CalcTooltip } = await import("@/features/character-sheets/components/calc-tooltip")
    const { PointerTooltip } = await import("@/features/character-sheets/components/pointer-tooltip")
    render(
        mesa(
            <PreparationWindow title="Arannis" detach={SHEET} close={vi.fn()}>
                <input />
                <CalcTooltip formula="10 + Des" parts={[]} result="12">
                    <b>CA</b>
                </CalcTooltip>
                <PointerTooltip content="Pontos de vida">
                    <b>PV</b>
                </PointerTooltip>
            </PreparationWindow>,
        ),
    )
    await detach()
    const { document: other } = views[0]
    Object.defineProperty(views[0], "innerWidth", { configurable: true, value: 300 })
    const target = (text: string) => [...other.querySelectorAll("b")].find((b) => b.textContent === text)!.parentElement!
    fireEvent.mouseOver(target("CA"))
    fireEvent.mouseMove(target("CA"), { clientX: 280, clientY: 20 })
    fireEvent.mouseOver(target("PV"))
    const tip = [...other.querySelectorAll<HTMLElement>("[style*='fixed']")]
    expect(tip.map((element) => element.textContent)).toEqual([expect.stringContaining("10 + Des"), "Pontos de vida"])
    expect(document.body.textContent).not.toContain("10 + Des")
    // Sem espaço à direita nos 300 px desta janela, ela abre para a esquerda do ponteiro.
    expect(parseFloat(tip[0].style.left)).toBeLessThan(280)
})

it("conta as conexões da mesa por quantidade de janelas", async () => {
    class Socket extends EventTarget {}
    vi.stubGlobal("WebSocket", Socket)
    const { Table, mesa } = await setup()
    const { countConnections, connectionUses } = await import("@/features/desktop/windows/connections")
    countConnections(window)
    countConnections(window)
    const first = new WebSocket("wss://mesa")
    expect(first).toBeInstanceOf(Socket)
    render(mesa(<Table start />))
    await detach()
    await waitFor(() => expect(connectionUses()[1]).toEqual({ current: 1, peak: 1 }))
    new WebSocket("wss://extra")
    first.dispatchEvent(new Event("close"))
    expect(connectionUses()).toEqual([{ current: 1, peak: 1 }, { current: 1, peak: 2 }, null, null])
    vi.unstubAllGlobals()
})

it("redefinir vale já para o que ainda ia ser restaurado, mesmo antes de o aplicativo responder", async () => {
    const saved = [{ ...SHEET, detached: true, zoom: null }]
    const { mesa, calls, invoke } = await setup({ saved })
    const { PreparationWindow } = await import("@/features/campaigns/components/table/PreparationWindow")
    const { resetWindows, windowsState } = await import("@/features/desktop/windows/coordinator")
    const view = render(mesa(null))
    await waitFor(() => expect(windowsState().pending).toHaveLength(1))
    const answer = invoke.getMockImplementation()!
    let finish = () => {}
    invoke.mockImplementation((command, args) => (command === "desktop_window_reset" ? new Promise((done) => (finish = () => done(null))) : answer(command, args)))
    let reset: Promise<void>
    await act(async () => void (reset = resetWindows()))
    await waitFor(() => expect(calls("reset")).toHaveLength(1))
    // O módulo termina de carregar com a redefinição ainda sem resposta.
    view.rerender(mesa(<PreparationWindow title="Arannis" detach={SHEET} close={vi.fn()}><input /></PreparationWindow>))
    await act(async () => {
        finish()
        await reset
    })
    expect(calls("prepare")).toEqual([])
    expect(views).toHaveLength(0)
    // Desistir não é uma tentativa recusada.
    expect(signals(invoke)).toEqual([])
})

it("a leitura da organização que começou antes da redefinição não vale mais", async () => {
    const { Table, mesa, calls, invoke } = await setup()
    const { resetWindows, restoreWindows, windowsState } = await import("@/features/desktop/windows/coordinator")
    render(mesa(<Table start />))
    await waitFor(() => expect(calls("saved")).toHaveLength(1))
    const answer = invoke.getMockImplementation()!
    let read = () => {}
    invoke.mockImplementation((command, args) => (command === "desktop_window_saved" ? new Promise((done) => (read = () => done([{ ...SHEET, detached: true, zoom: null }]))) : answer(command, args)))
    await act(async () => {
        const restoring = restoreWindows()
        await waitFor(() => expect(calls("saved")).toHaveLength(2))
        await resetWindows()
        read()
        expect(await restoring).toBe(0)
    })
    expect(windowsState().pending).toEqual([])
    expect(calls("prepare")).toEqual([])
})

it("restaurar enquanto a redefinição espera não traz a organização antiga de volta", async () => {
    const NOTE = { kind: "journal-item", key: "journal-item:note:2" } as const
    const saved: NonNullable<Parameters<typeof installWindows>[0]> = []
    const { Table, mesa, calls, invoke, opening, open } = await setup({ saved })
    const { PreparationWindow } = await import("@/features/campaigns/components/table/PreparationWindow")
    const { resetWindows, restoreWindows, windowsState } = await import("@/features/desktop/windows/coordinator")
    opening.mockImplementationOnce(() => {
        const view = open()
        view.document.body.innerHTML = ""
        return view
    })
    const note = <PreparationWindow title="Pista" detach={NOTE} close={vi.fn()}><textarea /></PreparationWindow>
    const view = render(mesa(<Table start />))
    fireEvent.click(await screen.findByRole("button", { name: "Destacar janela: Arannis" }))
    await waitFor(() => expect(views).toHaveLength(1))
    saved.push({ ...NOTE, detached: true, zoom: null })
    const answer = invoke.getMockImplementation()!
    let finish = () => {}
    invoke.mockImplementation((command, args) => {
        if (command !== "desktop_window_reset") return answer(command, args)
        return new Promise((done) => (finish = () => done(void saved.splice(0))))
    })

    // A redefinição ainda espera a abertura anterior se desfazer.
    let reset = Promise.resolve()
    await act(async () => {
        reset = resetWindows()
        expect(await restoreWindows()).toBe(0)
    })
    expect(windowsState().pending).toEqual([])
    view.rerender(mesa(<><Table start />{note}</>))
    await waitFor(() => expect(calls("reset")).toHaveLength(1))
    // Agora ela espera só a resposta do aplicativo.
    await act(async () => expect(await restoreWindows()).toBe(0))
    await act(async () => {
        finish()
        await reset
    })
    expect(calls("prepare").map((asked) => asked?.key)).toEqual([SHEET.key])
    expect(document.querySelector("textarea")).toBeTruthy()

    // Terminada, inclusive com erro, restaurar volta a funcionar.
    invoke.mockImplementation((command, args) => (command === "desktop_window_reset" ? Promise.reject(new Error("falhou")) : answer(command, args)))
    await act(async () => void (await expect(resetWindows()).rejects.toThrow("falhou")))
    saved.push({ ...SHEET, detached: true, zoom: null })
    await act(async () => expect(await restoreWindows()).toBe(1))
    await waitFor(() => expect(calls("prepare").map((asked) => asked?.key)).toEqual([SHEET.key, SHEET.key]))
})
