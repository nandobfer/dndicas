/** @vitest-environment happy-dom */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { Window as OtherWindow } from "happy-dom"
import { useContext, useEffect, useState, type ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { info, installDesktop, removeDesktop } from "./fake-desktop"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))

const SHEET = { kind: "sheet", key: "sheet:character:1" } as const
const capable = { ...info, capabilities: [...info.capabilities, "desktop.windows"] }
let views: Window[] = []
/** Montagens do conteúdo, contadas a partir de quando ele é destacado. */
let fresh: ReturnType<typeof vi.fn>[] = []

/** Superfície vazia, como a que o aplicativo abre. */
function surface() {
    const view = new OtherWindow({ url: window.location.origin }) as unknown as Window
    view.document.body.innerHTML = "<p data-desktop-surface>Aguardando a mesa…</p>"
    views.push(view)
    return view
}

type Saved = { key: string; kind: string; detached: boolean; zoom: number | null }
async function setup({ saved = [], capabilities = capable, opens = surface }: { saved?: Saved[]; capabilities?: typeof info; opens?: () => Window | null } = {}) {
    let id = 0
    const { invoke } = installDesktop({
        desktop_info: () => capabilities,
        desktop_window_prepare: () => ({ id: ++id, ticket: `t${id}` }),
        desktop_window_saved: () => saved,
    })
    vi.spyOn(window, "open").mockImplementation(opens)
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
    const mesa = (children: ReactNode, role = "owner") => (
        <DesktopWindows userId="u1" campaignId="c1" role={role}>
            <DesktopWindowsMenu />
            {children}
        </DesktopWindows>
    )
    const calls = (command: string) => invoke.mock.calls.filter(([name]) => name === `desktop_window_${command}`).map(([, args]) => args)
    return { Table, mesa, calls, mounts, unmounts, guard }
}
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
    const { Table, mesa, calls } = await setup({ capabilities: info })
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
    let refuse = true
    const { Table, mesa, calls, unmounts } = await setup({ opens: () => (refuse ? null : surface()) })
    const { toast } = await import("sonner")
    render(mesa(<Table start />))
    fireEvent.click(screen.getByRole("button", { name: "Destacar janela: Arannis" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledOnce())
    expect(screen.getByLabelText("Nome")).toBeTruthy()
    expect(calls("control")).toEqual([{ id: 1, action: "close" }])
    refuse = false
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
    const view = surface()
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
