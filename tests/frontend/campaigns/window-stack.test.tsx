/** @vitest-environment happy-dom */
import { useState, type ContextType } from "react"
import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { CallContext } from "@/features/campaigns/components/call/CampaignCallProvider"
import { CallSettingsWindow } from "@/features/campaigns/components/call/CallSettingsWindow"
import { Panel } from "@/features/campaigns/components/recordings/RecordingPanel"
import { PreparationWindow } from "@/features/campaigns/components/table/PreparationWindow"
import { TableWindow } from "@/features/campaigns/components/window"
import { WindowProvider } from "@/core/context/window-context"
import type { Campaign } from "@/features/campaigns/types"

vi.mock("@/features/campaigns/hooks/useRecordings", () => ({
    useCommand: () => ({ send: vi.fn(), pending: false }),
    useRecordings: () => ({ data: undefined, isError: false, refetch: vi.fn() }),
}))
const call = {
    campaign: { me: { id: "m", role: "owner" } },
    prefs: { volume: {}, order: [], positions: {}, small: {}, hidden: false },
    people: [],
    devices: { devices: [], pending: false, outputSelection: false, selected: () => undefined, away: () => false, select: vi.fn() },
    busy: false,
    only: false,
    ptt: false,
    error: "",
} as unknown as NonNullable<ContextType<typeof CallContext>>
const recording = { id: "s", status: "recording" as const, owner: false, days: 30, elapsed: 12000, revision: 3, now: 20000 }

function Settings() {
    const [attention, open] = useState(0)
    return (
        <CallContext.Provider value={call}>
            <button onClick={() => open(attention + 1)}>Abrir chamada</button>
            {attention > 0 && <CallSettingsWindow close={() => open(0)} table attention={attention} />}
        </CallContext.Provider>
    )
}
const windows = {
    "Gravação da sessão": {
        node: <Panel c={{} as Campaign} received={0} compact uncertain={false} current={recording} />,
        open: () => fireEvent.click(document.querySelector('[aria-haspopup="dialog"]')!),
    },
    "Configurações da chamada": { node: <Settings />, open: () => fireEvent.click(screen.getByText("Abrir chamada")) },
}
const titles = ["Cenas", "Som da mesa", "Escudo do Mestre", ...Object.keys(windows)]
const bar = () => screen.getByTestId("glass-windows-taskbar")
const titleOf = (name: string) => screen.queryAllByText(name, { selector: "[data-window-title]" }).find((title) => !bar().contains(title))
const rootOf = (name: string) => titleOf(name)!.closest<HTMLElement>("[data-window-group]")!
/** Quem recebe o clique: a maior camada e, nela, a última no DOM. */
const front = () => {
    const open = titles.filter((name) => titleOf(name) && !rootOf(name).hidden)
    const layer = (name: string) => Number(/z-\[(\d+)\]/.exec(rootOf(name).className)![1])
    return open.sort((a, b) => layer(a) - layer(b) || (rootOf(a).compareDocumentPosition(rootOf(b)) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)).at(-1)!
}
const next = () => rootOf(front()).querySelector<HTMLElement>('[data-window-actions] [aria-label^="Mostrar ·"]')
/** O happy-dom não faz Tab nem Enter: aqui o botão precisa aceitar o foco, e o foco precisa seguir na janela que veio. */
function go() {
    const button = next()!
    const name = button.getAttribute("aria-label")!.replace("Mostrar · ", "")
    expect(button.tabIndex).toBe(0)
    button.focus()
    expect(document.activeElement).toBe(button)
    fireEvent.click(button)
    expect(front()).toBe(name)
    expect(document.activeElement).toBe(titleOf(name))
    return name
}
const mount = (name: keyof typeof windows, scenes = false) => {
    render(
        <WindowProvider>
            {scenes && <PreparationWindow title="Cenas" close={() => {}}>a</PreparationWindow>}
            <PreparationWindow compact title="Som da mesa" close={() => {}}>b</PreparationWindow>
            <PreparationWindow title="Escudo do Mestre" size="shield" close={() => {}}>c</PreparationWindow>
            {windows[name].node}
        </WindowProvider>,
    )
    windows[name].open()
}

it.each(Object.keys(windows) as (keyof typeof windows)[])("%s, Som e Escudo: a da frente leva às outras duas e volta", (name) => {
    mount(name)
    expect(front()).toBe(name)
    // Do som à Gravação o caminho é o rodapé dele; o ícone segue para o Escudo.
    expect([go(), go()]).toEqual(["Som da mesa", "Escudo do Mestre"])
    expect(go()).toBe(name)
    go()
    const footer = screen.getByRole("button", { name: `Mostrar · ${name}` })
    fireEvent.click(footer)
    expect(front()).toBe(name)
    expect(document.activeElement).toBe(titleOf(name))
})
it("duas janelas do mesmo grupo também se alternam, sem prender a volta entre elas", () => {
    mount("Gravação da sessão", true)
    const passed = new Set<string>()
    for (let i = 0; i < 6; i++) passed.add(front() === "Som da mesa" ? (fireEvent.click(screen.getByText(/^Mostrar · /)), front()) : go())
    expect([...passed].sort()).toEqual(["Cenas", "Escudo do Mestre", "Gravação da sessão", "Som da mesa"])
})
it("clicar numa janela encoberta do mesmo grupo traz a própria janela", () => {
    mount("Gravação da sessão", true)
    fireEvent.pointerDown(titleOf("Cenas")!)
    expect(front()).toBe("Cenas")
    fireEvent.pointerDown(titleOf("Gravação da sessão")!)
    expect(front()).toBe("Gravação da sessão")
})
it("minimizada, sai da oferta; restaurada, volta à frente das outras", () => {
    mount("Gravação da sessão", true)
    fireEvent.click(screen.getByRole("button", { name: "Minimizar janela Gravação da sessão" }))
    expect(screen.queryByRole("button", { name: "Mostrar · Gravação da sessão" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Restaurar janela Gravação da sessão" }))
    expect(front()).toBe("Gravação da sessão")
    expect(next()).toBeTruthy()
})
it("a confirmação aberta de dentro de outra janela fica acima da pilha e fora dela", () => {
    render(
        <WindowProvider>
            <TableWindow title="Gravação da sessão" size="recording" close={() => {}}>a</TableWindow>
            <TableWindow title="Encerrar" size="confirm" front close={() => {}}>b</TableWindow>
        </WindowProvider>,
    )
    expect(titleOf("Encerrar")!.closest(".fixed")!.className).toContain("z-[52]")
    expect(screen.queryByRole("button", { name: /^Mostrar ·/ })).toBeNull()
})
