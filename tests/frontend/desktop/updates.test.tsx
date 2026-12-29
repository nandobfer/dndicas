/** @vitest-environment happy-dom */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { info, installDesktop, removeDesktop, updateStatus } from "./fake-desktop"

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), warning: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const release = { version: "0.2.1", published: "2026-12-29T12:00:00Z", notes: '- Novidade\n\n<img src=x onerror="alert(1)"> [link](https://exemplo.com)' }
type Status = typeof updateStatus
type Answers = Parameters<typeof installDesktop>[0]
const calls = (invoke: ReturnType<typeof installDesktop>["invoke"], name: string) => invoke.mock.calls.filter(([command]) => command === `desktop_update_${name}`).map(([, args]) => args)

beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
})
afterEach(() => {
    removeDesktop()
    window.history.replaceState(null, "", "/")
})

async function open(status: Partial<Status> = {}, answers: Answers = {}, show = true) {
    const { invoke } = installDesktop({ desktop_update_status: () => ({ ...updateStatus, ...status }), ...answers })
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query")
    const { DesktopUpdates } = await import("@/features/desktop/components/DesktopUpdates")
    const { showUpdates } = await import("@/features/desktop/updates")
    const view = render(
        <QueryClientProvider client={new QueryClient()}>
            <DesktopUpdates />
        </QueryClientProvider>,
    )
    if (show) {
        await waitFor(() => expect(calls(invoke, "status").length).toBeGreaterThan(0))
        act(() => showUpdates(true))
        await screen.findByRole("dialog")
    }
    return { invoke, view }
}

it("instalação sem a capacidade segue sem central e sem chamadas", async () => {
    const { invoke, view } = await open({}, { desktop_info: () => ({ ...info, capabilities: ["desktop.info"] }) }, false)
    await waitFor(async () => expect((await import("@/features/desktop/runtime")).hasCapability("desktop.info")).toBe(true))
    expect(calls(invoke, "status")).toEqual([])
    expect(view.container.innerHTML).toBe("")
})

it("informa só categorias e responde à pergunta final com o estado do momento", async () => {
    window.history.replaceState(null, "", "/campanhas/6ae2827b3a8b66d141966500?mesa=1")
    const { invoke } = await open({}, {}, false)
    await waitFor(() => expect(calls(invoke, "activity")).toContainEqual({ page: 7, holds: ["table"], probe: null, frozen: false }))
    window.history.replaceState(null, "", "/")
    window.dispatchEvent(new CustomEvent("dndicas-desktop-activity", { detail: 4 }))
    await waitFor(() => expect(calls(invoke, "activity")).toContainEqual({ page: 7, holds: [], probe: 4, frozen: false }))
})

it("recusa por página antiga consulta o número atual e repete", async () => {
    let page = 7
    const { invoke } = await open({}, {
        desktop_update_status: () => ({ ...updateStatus, page }),
        desktop_update_activity: (args) => {
            if (args.probe === 5 && args.page === 7) {
                page = 8
                throw { code: "stale" }
            }
            return null
        },
    }, false)
    await waitFor(() => expect(calls(invoke, "activity").length).toBe(1))
    window.dispatchEvent(new CustomEvent("dndicas-desktop-activity", { detail: 5 }))
    await waitFor(() => expect(calls(invoke, "activity")).toContainEqual({ page: 8, holds: [], probe: 5, frozen: false }))
})

it("pronta: mostra novidades sem HTML nem links e pede a instalação sem dados", async () => {
    const { invoke } = await open({ phase: "ready", release })
    expect(screen.getByText("Novidade")).toBeTruthy()
    expect(document.querySelector('[role="dialog"] img, [role="dialog"] a')).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Atualizar agora" }))
    await waitFor(() => expect(calls(invoke, "request")).toEqual([{ request: "install-now" }]))
    await waitFor(() => expect((screen.getByRole("button", { name: "Atualizar ao sair" }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole("button", { name: "Atualizar ao sair" }))
    await waitFor(() => expect(calls(invoke, "request")).toEqual([{ request: "install-now" }, { request: "install-on-exit" }]))
})

it("atividade em andamento explica o motivo e desliga Atualizar agora", async () => {
    await open({ phase: "install-held", release, holds: ["call", "futura"] })
    expect(screen.getByText("Chamada em andamento")).toBeTruthy()
    expect(screen.getByText("Atividade em andamento")).toBeTruthy()
    expect((screen.getByRole("button", { name: "Atualizar agora" }) as HTMLButtonElement).disabled).toBe(true)
})

it("ao sair pode ser desfeito, e rede limitada pode ser aceita", async () => {
    const first = await open({ phase: "scheduled", release })
    fireEvent.click(screen.getByRole("button", { name: "Não atualizar ao sair" }))
    await waitFor(() => expect(calls(first.invoke, "cancel_schedule")).toHaveLength(1))
    first.view.unmount()
    vi.resetModules()
    const second = await open({ phase: "download-held", release, holds: ["metered"] })
    fireEvent.click(screen.getByRole("button", { name: "Baixar mesmo assim" }))
    await waitFor(() => expect(calls(second.invoke, "request")).toEqual([{ request: "download" }]))
})

it("falha é explicada e permite repetir; pedido recusado avisa", async () => {
    await open({ phase: "failed", failure: "signature" }, { desktop_update_check: () => Promise.reject({ code: "stale" }) })
    expect(screen.getByText(/conferência de segurança/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
})

it.each<[string, string[]]>([
    ["ready", []],
    ["download-held", ["metered"]],
    ["install-held", ["call"]],
    ["scheduled", []],
])("verificar continua à mão em %s", async (phase, holds) => {
    const { invoke } = await open({ phase, release, holds })
    fireEvent.click(screen.getByRole("button", { name: "Verificar agora" }))
    await waitFor(() => expect(calls(invoke, "check")).toHaveLength(1))
})

it.each(["checking", "downloading", "verifying", "installing", "unavailable"])("sem verificar durante %s", async (phase) => {
    await open({ phase, release })
    expect(screen.queryByRole("button", { name: "Verificar agora" })).toBeNull()
})

it("à espera da verificação, a central abre sozinha, explica e permite desistir", async () => {
    const { invoke } = await open({ phase: "installing", awaitingCheck: 5, release }, { desktop_update_cancel_exit: () => Promise.reject({ code: "stale" }) }, false)
    await waitFor(() => expect(calls(invoke, "status").length).toBeGreaterThan(0))
    expect(screen.queryByRole("dialog")).toBeNull()
    act(() => void window.dispatchEvent(new CustomEvent("dndicas-desktop-waiting")))
    expect(await screen.findByText("Esperando a verificação terminar para instalar")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Atualizar/ })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Cancelar atualização" }))
    // A saída já tinha terminado: a pessoa é avisada, e o agendamento não é tocado.
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(calls(invoke, "cancel_exit")).toEqual([{ exit: 5 }])
    expect(calls(invoke, "cancel_schedule")).toEqual([])
})

it("com a janela parada, a página não aceita ações e o texto em digitação ainda impede", async () => {
    const { invoke } = await open({}, {}, false)
    await waitFor(() => expect(calls(invoke, "activity").length).toBe(1))
    const area = document.body.appendChild(document.createElement("textarea"))
    area.value = "Olá"
    area.focus()
    const freeze = (detail: boolean) => window.dispatchEvent(new CustomEvent("dndicas-desktop-freeze", { detail }))
    freeze(true)
    expect(document.documentElement.hasAttribute("inert")).toBe(true)
    expect(document.activeElement).not.toBe(area)
    window.dispatchEvent(new CustomEvent("dndicas-desktop-activity", { detail: 9 }))
    await waitFor(() => expect(calls(invoke, "activity")).toContainEqual({ page: 7, holds: ["editing"], probe: 9, frozen: true }))
    freeze(false)
    expect(document.documentElement.hasAttribute("inert")).toBe(false)
    window.dispatchEvent(new CustomEvent("dndicas-desktop-activity", { detail: 10 }))
    await waitFor(() => expect(calls(invoke, "activity")).toContainEqual(expect.objectContaining({ probe: 10, frozen: false })))
    expect(document.activeElement).toBe(area)
    area.remove()
})

it("confirma a atualização uma vez e deixa as novidades na central", async () => {
    const { invoke } = await open({ outcome: { ending: "confirmed", version: "0.2.0", notes: "- Chegou" } })
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    expect(calls(invoke, "acknowledge")).toHaveLength(1)
    expect(await screen.findByText("Atualizado para a versão 0.2.0")).toBeTruthy()
    expect(screen.getByText("Chegou")).toBeTruthy()
})

it("nenhum aviso aparece durante a partida", async () => {
    window.history.replaceState(null, "", "/campanhas/6ae2827b3a8b66d141966500?mesa=1")
    const { invoke } = await open({ phase: "ready", release, outcome: { ending: "confirmed", version: "0.2.0", notes: "" } })
    await waitFor(() => expect(calls(invoke, "status").length).toBeGreaterThan(1))
    expect(toast).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
    expect(calls(invoke, "acknowledge")).toEqual([])
})

it("resposta fora do contrato não quebra a central", async () => {
    await open({}, { desktop_update_status: () => ({ phase: "outra" }) })
    expect(await screen.findByText(/não informou a situação/)).toBeTruthy()
})
