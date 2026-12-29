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

it("mostra as recuperações de áudio em ms e as recusas do atalho, sem aparelho nem combinação", async () => {
    vi.useFakeTimers()
    const { DeviceRecovery, RECOVERY_LIMIT_MS } = await import("@/features/desktop/audio-diagnostics")
    const recovery = new DeviceRecovery()
    recovery.lost("audioinput")
    await vi.advanceTimersByTimeAsync(400)
    recovery.lost("audioinput")
    await vi.advanceTimersByTimeAsync(400)
    recovery.recovered("audioinput")
    recovery.recovered("audioinput")
    recovery.lost("audiooutput")
    await vi.advanceTimersByTimeAsync(RECOVERY_LIMIT_MS)
    recovery.lost("audioinput")
    recovery.settle()
    vi.useRealTimers()
    await open({ desktop_diagnostics: () => ({ ...report, audio: { conflicts: 2, invalid: 0, failed: 1 } }) })
    await screen.findByText("Conflitos do atalho global")
    expect(value("Aparelhos de áudio recuperados · sem recuperação")).toBe("1 · 1")
    expect(value("Última recuperação de áudio · mais lenta")).toBe("800 ms · 800 ms")
    expect(value("Conflitos do atalho global")).toBe("2")
    expect(value("Atalho recusado · falha do sistema")).toBe("0 · 1")
    expect(value("Diagnósticos de áudio descartados")).toBe("1")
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
