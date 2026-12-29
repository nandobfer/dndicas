/** @vitest-environment happy-dom */
import { render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { info, installDesktop, removeDesktop, report } from "./fake-desktop"

beforeEach(() => vi.resetModules())
afterEach(removeDesktop)

async function open(answers?: Parameters<typeof installDesktop>[0]) {
    if (answers) installDesktop(answers)
    const { DesktopDiagnostics } = await import("@/features/desktop/components/DesktopDiagnostics")
    await (await import("@/features/desktop/runtime")).connectDesktop()
    return render(<DesktopDiagnostics />)
}
const value = (label: string) => screen.getByText(label).nextElementSibling?.textContent

it("fora do aplicativo não aparece", async () => {
    expect((await open()).container.innerHTML).toBe("")
})

it("mostra versão, capacidades e medições, e diz Indisponível no que não foi medido", async () => {
    await open({})
    await screen.findByText("Memória privada do aplicativo (pico)")
    expect(value("Aplicativo")).toBe("0.1.0 (teste)")
    expect(value("Login pelo navegador")).toBe("Disponível")
    expect(value("Até a interface aparecer")).toBe("2,4 s")
    expect(value("Até a primeira mesa utilizável")).toBe("Ainda não medido")
    expect(value("Memória privada do aplicativo (pico)")).toBe("50 MB (60 MB)")
    expect(value("Memória privada do WebView2 (pico)")).toBe("Indisponível")
    expect(value("Quedas · retomadas · sem retomada")).toBe("1 · 1 · 0")
    expect(value("Atualizações")).toBe("Disponível")
})

it("mostra o consumo por quantidade de janelas, só quando o aplicativo o informa", async () => {
    const mb = (current: number, peak: number) => ({ current: current * 1024 ** 2, peak: peak * 1024 ** 2 })
    const windows = { detached: 3, restored: 1, failed: 1, open: 1, peak: 2, lastOpenMs: 300, slowestOpenMs: 1_200, memory: [mb(200, 210), mb(230, 250), null, null] }
    vi.stubGlobal("WebSocket", class extends EventTarget {})
    const { countConnections } = await import("@/features/desktop/windows/connections")
    countConnections(window)
    new WebSocket("wss://mesa")
    await open({ desktop_diagnostics: () => ({ ...report, windows }) })
    await screen.findByText("Janelas destacadas · restauradas · falhas")
    expect(value("Janelas destacadas · restauradas · falhas")).toBe("3 · 1 · 1")
    expect(value("Última abertura de janela · mais lenta")).toBe("0,3 s · 1,2 s")
    expect(value("Memória do WebView2 com 1 janela (pico)")).toBe("230 MB (250 MB)")
    expect(value("Memória do WebView2 com 2 janelas (pico)")).toBe("Ainda não medido")
    expect(value("Conexões da mesa sem janelas · com 1 · com 2 · com 3 ou mais (pico)")).toBe("1 · — · — · —")
    vi.unstubAllGlobals()
})

it("falha da coleta e resposta inválida não quebram a janela", async () => {
    await open({ desktop_diagnostics: () => ({ uptimeMs: "agora" }) })
    expect(await screen.findByText("O aplicativo não informou as medições.")).toBeTruthy()
})

it("contrato incompatível é explicado", async () => {
    await open({ desktop_info: () => ({ ...info, contract: 2 }) })
    expect(await screen.findByText(/não é compatível/)).toBeTruthy()
    expect(value("Contrato do aplicativo · do site")).toBe("2 · 1")
    expect(value("Links no navegador")).toBe("Indisponível")
})

it("mostra os indicadores locais das atualizações", async () => {
    await open({})
    const { startUpdates } = await import("@/features/desktop/updates")
    const stop = startUpdates()
    await screen.findByText("Falhas de atualização")
    expect(value("Falhas de atualização")).toBe("2")
    expect(value("Atualizações adiadas · respostas descartadas")).toBe("3 · 0")
    expect(value("Última verificação · último download")).toBe("0,4 s · 9 s")
    expect(value("Duração da instalação confirmada")).toBe("95 s")
    stop()
})
