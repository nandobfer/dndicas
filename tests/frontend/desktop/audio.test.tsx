/** @vitest-environment happy-dom */
import { readFileSync } from "node:fs"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { info, installAudio, installDesktop, removeDesktop } from "./fake-desktop"

const send = vi.fn()
const sent = () => send.mock.calls.flat()
let focused = true
beforeEach(() => {
    vi.resetModules()
    send.mockReset()
    focused = true
    vi.spyOn(document, "hasFocus").mockImplementation(() => focused)
})
afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
    removeDesktop()
})
const focus = (on: boolean) => {
    focused = on
    window.dispatchEvent(new Event(on ? "focus" : "blur"))
}

async function mount(props: { shortcut: string | null; listening: boolean } = { shortcut: "F9", listening: true }) {
    const { Transmission } = await import("@/features/campaigns/call/transmission")
    const { useDesktopCallAudio } = await import("@/features/campaigns/hooks/useDesktopCallAudio")
    await (await import("@/features/desktop/runtime")).connectDesktop()
    const tx = new Transmission(send)
    tx.configure(true, true)
    return { tx, ...renderHook((p: typeof props) => useDesktopCallAudio({ ...p, tx }), { initialProps: props }) }
}

it("página e aplicativo aceitam as mesmas combinações", async () => {
    const { isShortcut, shortcutLabel, shortcutOf } = await import("@/features/desktop/shortcut")
    const { valid, invalid } = JSON.parse(readFileSync("desktop/src-tauri/tests/fixtures/shortcuts.json", "utf8")) as Record<"valid" | "invalid", string[]>
    expect(valid.filter((text) => !isShortcut(text))).toEqual([])
    expect(invalid.filter(isShortcut)).toEqual([])
    expect(shortcutLabel("Ctrl+Shift+KeyM")).toBe("Ctrl + Shift + M")
    // Num teclado francês, a tecla física KeyQ escreve A.
    expect(shortcutOf({ code: "KeyQ", keyCode: 65, ctrlKey: true, altKey: false, shiftKey: false, metaKey: false })).toBe("Ctrl+KeyA")
})

it("fala enquanto o atalho está apertado, mesmo sem foco, e ignora avisos antigos ou inválidos", async () => {
    const { hold, notify, state } = installAudio()
    const { result } = await mount()
    await waitFor(() => expect(result.current.shortcutState).toBe("ready"))
    focus(false)
    act(() => hold(true))
    expect(sent()).toEqual([true])
    for (const detail of [{ id: state.registration!.id, sequence: 1, held: false }, { id: 99, sequence: 50, held: false }, { held: false }]) act(() => void notify(detail))
    expect(sent()).toEqual([true])
    act(() => hold(false))
    expect(sent()).toEqual([true, false])
})

it("solta quando o aviso de soltura se perde", async () => {
    const { hold } = installAudio()
    const { result } = await mount()
    await waitFor(() => expect(result.current.shortcutState).toBe("ready"))
    act(() => hold(true))
    hold(false, true)
    await waitFor(() => expect(sent()).toEqual([true, false]))
})

it("trocar a combinação solta a fala e deixa um registro; sair remove o último", async () => {
    const { hold, calls, state } = installAudio()
    const { result, rerender, unmount } = await mount()
    await waitFor(() => expect(result.current.shortcutState).toBe("ready"))
    act(() => hold(true))
    rerender({ shortcut: "F10", listening: true })
    expect(sent()).toEqual([true, false])
    await waitFor(() => expect(calls("register")).toEqual([{ shortcut: "F9" }, { shortcut: "F10" }]))
    await waitFor(() => expect(result.current.shortcutState).toBe("ready"))
    expect(calls("unregister")).toEqual([{ id: 1 }])
    unmount()
    await waitFor(() => expect(state.registration).toBeNull())
})

it("sair durante um registro pendente remove o registro quando ele termina", async () => {
    const pending = Promise.withResolvers<number>()
    const { calls } = installAudio({ desktop_audio_register: () => pending.promise })
    const { unmount } = await mount()
    await waitFor(() => expect(calls("register")).toHaveLength(1))
    unmount()
    pending.resolve(7)
    await waitFor(() => expect(calls("unregister")).toEqual([{ id: 7 }]))
})

it.each([
    [{ code: "conflict" }, "conflict"],
    [new Error("sem resposta"), "failed"],
])("recusa do aplicativo vira aviso, e outra combinação funciona", async (error, state) => {
    let refuse = true
    installAudio({ desktop_audio_register: () => (refuse ? Promise.reject(error) : 3) })
    const { result, rerender } = await mount()
    await waitFor(() => expect(result.current.shortcutState).toBe(state))
    refuse = false
    rerender({ shortcut: "F10", listening: true })
    await waitFor(() => expect(result.current.shortcutState).toBe("ready"))
    expect(send).not.toHaveBeenCalled()
})

it("em segundo plano, silencia só com a escuta desligada; pergunta nativa do aplicativo não conta", async () => {
    const { state } = installAudio()
    const { result, rerender } = await mount({ shortcut: null, listening: true })
    act(() => focus(false))
    expect(result.current.silent).toBe(false)
    act(() => focus(true))
    state.foreground = true
    rerender({ shortcut: null, listening: false })
    act(() => focus(false))
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(result.current.silent).toBe(false)
    state.foreground = false
    await waitFor(() => expect(result.current.silent).toBe(true))
    act(() => focus(true))
    expect(result.current.silent).toBe(false)
})

it.each([
    ["aplicativo antigo", () => installDesktop()],
    ["contrato incompatível", () => installDesktop({ desktop_info: () => ({ ...info, contract: 2, capabilities: ["desktop.audio"] }) })],
    ["navegador", () => undefined],
])("%s: nenhum comando de áudio, e a chamada segue como na web", async (_, install) => {
    const desktop = install()
    const { result } = await mount({ shortcut: "F9", listening: false })
    act(() => focus(false))
    expect(result.current).toEqual({ available: false, shortcutState: "off", silent: false })
    expect(desktop?.invoke.mock.calls.filter(([command]) => command.startsWith("desktop_audio")) ?? []).toEqual([])
})
