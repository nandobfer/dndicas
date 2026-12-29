/** @vitest-environment happy-dom */
import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it } from "vitest"
import { DesktopDownload } from "@/features/desktop/components/DesktopDownload"

const release = { channel: "estavel" as const, version: "0.2.1", notes: "- Novidade", published: "2026-12-29T12:00:00Z", url: "https://github.com/a.exe", size: 5 * 1024 ** 2, sha256: "a".repeat(64) }

it("oferece a versão do canal escolhido e explica o canal vazio", () => {
    render(<DesktopDownload releases={{ estavel: { status: "available", release }, beta: { status: "none" } }} />)
    expect(screen.getByRole("link", { name: "Baixar para Windows" }).getAttribute("href")).toBe(release.url)
    expect(screen.getByText(/5 MB/)).toBeTruthy()
    fireEvent.click(screen.getByText("Beta"))
    expect(screen.queryByRole("link", { name: "Baixar para Windows" })).toBeNull()
    expect(screen.getByRole("status").textContent).toMatch(/ainda não está disponível/)
})

it("falha na consulta não parece canal vazio", () => {
    render(<DesktopDownload releases={{ estavel: { status: "error" }, beta: { status: "none" } }} />)
    expect(screen.getByRole("status").textContent).toMatch(/Não foi possível consultar/)
})
