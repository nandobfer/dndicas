/** @vitest-environment happy-dom */
import { render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { info, installDesktop, removeDesktop } from "./fake-desktop"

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
