/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { info, installDesktop, removeDesktop } from "./fake-desktop"

beforeEach(() => vi.resetModules())
afterEach(() => {
    removeDesktop()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    document.body.innerHTML = ""
})
const load = () => import("@/features/desktop/runtime")

it("na web e na PWA não há chamada nativa nem interceptação de links", async () => {
    const { connectDesktop, hasCapability, isDesktop, markDesktop, openExternalLink } = await load()
    const { watchExternalLinks } = await import("@/features/desktop/links")
    const open = window.open
    watchExternalLinks(vi.fn())
    await connectDesktop()
    markDesktop("table-usable")
    expect(isDesktop()).toBe(false)
    expect(hasCapability("desktop.info")).toBe(false)
    expect(window.open).toBe(open)
    await expect(openExternalLink("https://exemplo.com")).rejects.toThrow()
})

it("negocia uma vez e ignora capacidades que o site não conhece", async () => {
    const { invoke } = installDesktop({ desktop_info: () => ({ ...info, capabilities: [...info.capabilities, "desktop.futura"] }) })
    const { connectDesktop, hasCapability } = await load()
    await Promise.all([connectDesktop(), connectDesktop()])
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(hasCapability("desktop.externalAuth")).toBe(true)
})

it("instalação antiga sem uma capacidade não recebe o comando dela", async () => {
    const { invoke } = installDesktop({ desktop_info: () => ({ ...info, capabilities: ["desktop.info"] }) })
    const { connectDesktop, openExternalAuth } = await load()
    await connectDesktop()
    await expect(openExternalAuth("r".repeat(32))).rejects.toThrow(/indisponível/)
    expect(invoke).toHaveBeenCalledTimes(1)
})

it.each([
    ["contrato de outra versão", () => ({ ...info, contract: 2 })],
    ["resposta fora do formato", () => ({ contract: "1" })],
    ["comando recusado", () => Promise.reject(new Error("negado"))],
])("%s desliga os recursos nativos", async (_name, answer) => {
    installDesktop({ desktop_info: answer })
    const { connectDesktop, hasCapability } = await load()
    await connectDesktop()
    expect(hasCapability("desktop.info")).toBe(false)
    expect(hasCapability("desktop.externalLinks")).toBe(false)
})

it("window.open vai para o navegador padrão e a recusa do aplicativo é avisada", async () => {
    const { invoke } = installDesktop({ desktop_external_link: ({ url }) => (String(url).includes("ruim") ? Promise.reject(new Error("invalid")) : null) })
    const { connectDesktop } = await load()
    const { watchExternalLinks } = await import("@/features/desktop/links")
    await connectDesktop()
    const refused = vi.fn()
    const original = window.open
    const stop = watchExternalLinks(refused)
    expect(window.open("https://exemplo.com/a")).toBeNull()
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("desktop_external_link", { url: "https://exemplo.com/a" }, undefined))
    expect(refused).not.toHaveBeenCalled()
    window.open("https://ruim.example")
    await vi.waitFor(() => expect(refused).toHaveBeenCalledOnce())
    stop()
    expect(window.open).toBe(original)
})

it("clique disparado por script não abre o navegador", async () => {
    const { invoke } = installDesktop()
    const { connectDesktop } = await load()
    const { watchExternalLinks } = await import("@/features/desktop/links")
    await connectDesktop()
    const stop = watchExternalLinks(vi.fn())
    document.body.innerHTML = '<a href="https://exemplo.com" target="_blank">x</a>'
    const event = new MouseEvent("click", { bubbles: true, cancelable: true })
    Object.defineProperty(event, "isTrusted", { value: false })
    document.querySelector("a")!.dispatchEvent(event)
    expect(invoke).not.toHaveBeenCalledWith("desktop_external_link", expect.anything(), undefined)
    stop()
})

it("no aplicativo, o service worker da PWA sai e não volta a ser registrado", async () => {
    installDesktop()
    const unregister = vi.fn(async () => true)
    const container = { register: vi.fn(), getRegistration: vi.fn(async () => ({ unregister })) }
    vi.stubGlobal("isSecureContext", true)
    vi.stubGlobal("navigator", { serviceWorker: container })
    vi.stubEnv("NODE_ENV", "production")
    const { registerPwa } = await import("@/features/pwa/registrations")
    registerPwa()
    await vi.waitFor(() => expect(unregister).toHaveBeenCalledOnce())
    expect(container.register).not.toHaveBeenCalled()
})

it("quem mede e quem mostra dividem a mesma leitura recente do aplicativo", async () => {
    let now = 1000
    vi.spyOn(performance, "now").mockImplementation(() => now)
    const { invoke } = installDesktop({ desktop_info: () => ({ ...info, capabilities: ["desktop.info", "desktop.diagnostics"] }), desktop_diagnostics: () => ({}) })
    const { connectDesktop, readDesktopReport, recentDesktopReport } = await load()
    const asked = () => invoke.mock.calls.filter(([command]) => command === "desktop_diagnostics").length
    await connectDesktop()
    await readDesktopReport()
    now += 4000
    await recentDesktopReport(5000)
    expect(asked()).toBe(1)
    now += 1000
    await recentDesktopReport(5000)
    expect(asked()).toBe(2)
    // Quem zerou a amostra neste instante não aceita o que começou antes.
    await recentDesktopReport(5000, now)
    expect(asked()).toBe(3)
    vi.restoreAllMocks()
})
