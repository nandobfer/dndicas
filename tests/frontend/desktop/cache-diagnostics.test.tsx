/** @vitest-environment happy-dom */
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { info, installDesktop, removeDesktop } from "./fake-desktop"

const full = {
    available: true, bytes: 3 * 1024 ** 2, limit: 512 * 1024 ** 2, files: 2, pending: 0,
    discards: { replaced: 1, space: 0, expired: 0, corrupt: 0, revoked: 0, cleared: 0 }, faults: { read: 0, write: 0, integrity: 0, space: 0, index: 0 }, late: 0,
}
const cleared = { ...full, bytes: 0, files: 0 }
beforeEach(() => vi.resetModules())
afterEach(removeDesktop)
async function open(answers: Parameters<typeof installDesktop>[0] = {}, extra = ["desktop.mapCache", "desktop.nativeEngine"]) {
    const { invoke } = installDesktop({ desktop_info: () => ({ ...info, capabilities: [...info.capabilities, ...extra] }), desktop_cache_status: () => full, ...answers })
    const { DesktopCacheDiagnostics } = await import("@/features/desktop/components/DesktopCacheDiagnostics")
    await (await import("@/features/desktop/runtime")).connectDesktop()
    render(<DesktopCacheDiagnostics />)
    return invoke
}
const value = (label: string) => screen.getByText(label).nextElementSibling?.textContent
const button = (name: string) => screen.findByRole("button", { name })

it("mostra a ocupação e diz quando ainda não há medição", async () => {
    await open()
    expect(screen.getByText("Consultando o armazenamento…")).toBeTruthy()
    await screen.findByText("Arquivos guardados")
    expect(value("Espaço ocupado · limite atual")).toBe("3 MB · 512 MB")
    expect(value("Taxa de reaproveitamento")).toBe("Ainda não medido")
    expect(screen.getByText(/Ainda não há medições suficientes/)).toBeTruthy()
})
it("só com consultas inelegíveis não mostra uma taxa de 0%", async () => {
    await open()
    ;(await import("@/features/desktop/cache-telemetry")).desktopUsage.finished("miss", false)
    await waitFor(() => expect(value("Taxa de reaproveitamento")).toBe("Sem consulta elegível concluída"))
    expect(value("Consultas nesta página · elegíveis concluídas")).toBe("1 · 0")
})
it("instalação anterior não mostra nada nem é consultada", async () => {
    const invoke = await open({}, [])
    expect(screen.queryByText("Cache de mapas")).toBeNull()
    expect(invoke.mock.calls.some(([command]) => command.startsWith("desktop_cache"))).toBe(false)
})
it("limpa só depois de confirmar, anuncia o resultado e devolve o foco", async () => {
    let files = full
    const invoke = await open({ desktop_cache_status: () => files, desktop_cache_clear: () => (files = cleared) })
    const cleaned = () => invoke.mock.calls.filter(([command]) => command === "desktop_cache_clear").length
    fireEvent.click(await button("Limpar cache de mapas"))
    expect(await screen.findByText(/A campanha não será alterada/)).toBeTruthy()
    expect(cleaned()).toBe(0)
    fireEvent.click(await button("Limpar cache"))
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Cache limpo."))
    expect(cleaned()).toBe(1)
    expect(screen.getByText("Cache vazio.")).toBeTruthy()
    const back = await button("Limpar cache de mapas")
    await waitFor(() => expect(document.activeElement).toBe(back))
})
it.each([
    ["sobra arquivo preso", () => ({ ...cleared, pending: 1 }), "Não foi possível limpar todos os arquivos. O que sobrou não é mais usado."],
    ["o aplicativo recusa", () => Promise.reject("failed"), "Não foi possível limpar o cache."],
])("quando %s, avisa e deixa tentar de novo", async (_, answer, text) => {
    await open({ desktop_cache_clear: answer })
    fireEvent.click(await button("Limpar cache de mapas"))
    fireEvent.click(await button("Limpar cache"))
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe(text))
    expect(await button("Tentar novamente")).toBeTruthy()
})
it("sem resposta do armazenamento, diz que está indisponível", async () => {
    await open({ desktop_cache_status: () => Promise.reject("failed") })
    expect(await screen.findByText(/Cache indisponível/)).toBeTruthy()
})
