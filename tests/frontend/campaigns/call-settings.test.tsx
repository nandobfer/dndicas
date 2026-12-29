/** @vitest-environment happy-dom */
import { expect, it, vi } from "vitest"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { CallContext } from "@/features/campaigns/components/call/CampaignCallProvider"
import { audioDefaults } from "@/features/campaigns/call/audio-preferences"
import { defaults } from "@/features/campaigns/call/preferences"
import { CallSettingsWindow } from "@/features/campaigns/components/call/CallSettingsWindow"

type State = NonNullable<React.ContextType<typeof CallContext>>
const member = (id: string, name: string, role: string) => ({ id, name, role, primaryColor: "#fff" })
function setup({ role = "owner", ...extra }: { role?: string } & Record<string, unknown> = {}) {
    const fns = { changeOnly: vi.fn(), changePtt: vi.fn(), set: vi.fn(), mute: vi.fn(), select: vi.fn(), setAudio: vi.fn(), pauseShortcut: vi.fn(), changeSilenced: vi.fn() }
    const state = {
        ...fns,
        campaign: { me: { id: "m", role } },
        prefs: { volume: { p: 40 }, order: ["p"], small: { p: true }, hidden: true, panel: { ...defaults.panel, orientation: "horizontal", tile: 300 } },
        people: [
            { peer: { local: true, mic: true }, member: member("m", "Ana", role) },
            { peer: { local: false, mic: true }, member: member("p", "Bia", "player") },
        ],
        devices: { devices: [], pending: false, outputSelection: false, selected: () => undefined, away: () => false, select: fns.select },
        busy: false,
        only: false,
        ptt: false,
        audio: audioDefaults,
        silenced: false,
        native: false,
        shortcutState: "off",
        error: "",
        ...extra,
    }
    const close = vi.fn()
    render(
        <CallContext.Provider value={state as unknown as State}>
            <CallSettingsWindow close={close} table />
        </CallContext.Provider>,
    )
    return { ...fns, close, window: within(screen.getByRole("dialog", { name: "Configurações da chamada" })) }
}

it("reúne dispositivos, modo e participantes, com os mesmos comandos de antes", () => {
    const { window, changeOnly, changePtt, set, mute } = setup()
    expect(window.getByRole("combobox", { name: "Microfone" })).toBeDisabled()
    expect(window.getAllByText("Sem dispositivo autorizado")).toHaveLength(2)
    expect(window.getByText("Este navegador usa a saída de áudio do sistema.")).toBeTruthy()
    fireEvent.click(window.getByRole("switch", { name: "Somente áudio" }))
    expect(changeOnly).toHaveBeenCalledOnce()
    fireEvent.click(window.getByRole("switch", { name: "Push-to-talk" }))
    expect(changePtt).toHaveBeenCalledOnce()
    fireEvent.click(window.getByRole("button", { name: "Reorganizar vídeos" }))
    expect(set).toHaveBeenLastCalledWith({ ...defaults, volume: { p: 40 } })
    fireEvent.click(window.getByRole("button", { name: "Opções de Bia" }))
    fireEvent.click(screen.getByRole("button", { name: "Silenciar microfone" }))
    expect(mute).toHaveBeenCalledWith("p")
})
it("o jogador ajusta só o próprio volume e não silencia o microfone de ninguém", () => {
    const { window, set } = setup({ role: "player" })
    fireEvent.click(window.getByRole("button", { name: "Opções de Bia" }))
    expect(screen.queryByRole("button", { name: "Silenciar microfone" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Silenciar para mim" }))
    expect(set).toHaveBeenLastCalledWith(expect.objectContaining({ volume: { p: 0 } }))
})
it("Esc fecha o menu do participante antes da janela, e o erro aparece dentro dela", () => {
    const { window, close } = setup({ error: "Microfone negado." })
    expect(window.getByRole("alert")).toHaveTextContent("Microfone negado.")
    fireEvent.click(window.getByRole("button", { name: "Opções de Bia" }))
    fireEvent.keyDown(screen.getByRole("button", { name: "Silenciar para mim" }), { key: "Escape" })
    expect(close).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: "Silenciar para mim" })).toBeNull()
    fireEvent.keyDown(window.getByRole("switch", { name: "Somente áudio" }), { key: "Escape" })
    expect(close).toHaveBeenCalledOnce()
})
it("o menu do participante muda a ordem sem arrastar, e não oferece o que não muda nada", () => {
    const { window, set } = setup()
    // Bia vem primeiro na ordem guardada, e Ana, que não estava nela, no fim.
    fireEvent.click(window.getByRole("button", { name: "Opções de Bia" }))
    const order = within(screen.getByRole("group", { name: "Ordem de Bia" }))
    expect(order.getByRole("button", { name: "Mover para antes" })).toBeDisabled()
    expect(order.getByRole("button", { name: "Mover para o início" })).toBeDisabled()
    fireEvent.click(order.getByRole("button", { name: "Mover para depois" }))
    expect(set).toHaveBeenLastCalledWith(expect.objectContaining({ order: ["m", "p"], hidden: false, volume: { p: 40 }, small: { p: true } }))
    fireEvent.keyDown(order.getByRole("button", { name: "Mover para depois" }), { key: "Escape" })
    fireEvent.click(window.getByRole("button", { name: "Opções de Ana" }))
    expect(screen.getByRole("button", { name: "Mover para depois" })).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "Mover para antes" }))
    expect(set).toHaveBeenLastCalledWith(expect.objectContaining({ order: ["m", "p"] }))
})
it("no navegador não oferece o que depende do aplicativo", () => {
    const { window } = setup({ ptt: true })
    expect(window.queryByRole("switch", { name: "Usar atalho global" })).toBeNull()
    expect(window.queryByRole("switch", { name: "Continuar ouvindo em segundo plano" })).toBeNull()
    expect(window.getByRole("switch", { name: "Silenciar microfone" })).toBeTruthy()
})
it("no aplicativo, troca o atalho pelo teclado, recusa tecla de escrita e Esc só cancela a edição", () => {
    const { window, setAudio, pauseShortcut, close } = setup({ ptt: true, native: true, audio: { ...audioDefaults, global: true } })
    expect(window.getByText("Ctrl + Shift + M")).toBeTruthy()
    const button = window.getByRole("button", { name: "Alterar atalho" })
    fireEvent.keyDown(button, { code: "F9", key: "F9" })
    expect(setAudio).not.toHaveBeenCalled()
    fireEvent.click(button)
    expect(pauseShortcut).toHaveBeenLastCalledWith(true)
    fireEvent.keyDown(button, { code: "KeyT", key: "t", keyCode: 84 })
    expect(window.getByText(/Use Ctrl ou Alt/)).toBeTruthy()
    fireEvent.keyDown(button, { key: "Escape" })
    expect(close).not.toHaveBeenCalled()
    expect(pauseShortcut).toHaveBeenLastCalledWith(false)
    fireEvent.click(button)
    fireEvent.keyDown(button, { code: "KeyT", key: "t", keyCode: 84, altKey: true })
    expect(setAudio).toHaveBeenCalledExactlyOnceWith({ shortcut: "Alt+KeyT" })
})
it("avisa quando a combinação está ocupada", () => {
    const { window } = setup({ ptt: true, native: true, shortcutState: "conflict", audio: { ...audioDefaults, global: true } })
    expect(window.getByRole("alert")).toHaveTextContent("Este atalho já está em uso ou não está disponível.")
})
