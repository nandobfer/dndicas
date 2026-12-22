/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { render, screen, within, fireEvent } from "@testing-library/react"
import type { Campaign } from "@/features/campaigns/types"
import { Panel } from "@/features/campaigns/components/recordings/RecordingPanel"
import { SessionPage } from "@/features/campaigns/components/recordings/SessionPage"
import { History } from "@/features/campaigns/components/recordings/History"
import type { Detail } from "@/features/campaigns/recordings/types"

const state = vi.hoisted(() => ({ send: vi.fn(), get: vi.fn(), pending: false }))
vi.mock("@/features/campaigns/hooks/useRecordings", () => ({ useCommand: () => state, useRecordings: state.get }))
vi.mock("@/features/campaigns/components/call/CampaignCallProvider", async () => ({
    CampaignQuery: (await import("react")).createContext({ data: { id: "c", status: "active", me: { id: "m" } } }),
}))
vi.mock("@/components/ui/glass-window", () => ({ GlassWindow: ({ children }: { children: React.ReactNode }) => children }))
// A transcrição (DND-101) tem testes próprios em transcript.test.tsx.
vi.mock("@/features/campaigns/components/recordings/Transcript", () => ({ Transcript: () => null }))
// A análise (DND-103) tem testes próprios em analysis/page.test.tsx.
vi.mock("@/features/campaigns/components/analysis/AnalysisPage", () => ({ SessionAnalysisCard: () => null }))
const c = { id: "c", me: { role: "owner" } } as Campaign
const current = { owner: true, revision: 0, now: 5000, days: 47, elapsed: 0 }
const props = { c, current, received: performance.now(), compact: false, uncertain: false }
const detail: Detail = {
    id: "s",
    revision: 7,
    owner: true,
    visibility: "owner",
    audioStatus: "available",
    expiresAt: Date.now() + 60000,
    status: "completed",
    people: [],
    markers: [],
    intervals: [],
    segments: [],
    count: 0,
    duration: 5000,
    startedAt: 0,
    endedAt: 5000,
}

it.each(["Iniciar gravação", "Encerrar gravação", "Marcar momento"])("confirma %s antes de enviar", (label) => {
    const start = label === "Iniciar gravação",
        marker = label === "Marcar momento"
    render(<Panel {...props} current={start ? current : { ...current, status: "recording", id: "s" }} />)
    fireEvent.click(screen.getByText(marker || start ? label : "Encerrar"))
    const dialog = within(screen.getByRole("dialog"))
    if (start) expect(dialog.getByText(/47 dias/)).toBeTruthy()
    if (marker) fireEvent.change(dialog.getByLabelText("Título opcional"), { target: { value: "Mapa" } })
    expect(state.send).not.toHaveBeenCalled()
    fireEvent.click(dialog.getByRole("button", { name: label }))
    expect(state.send).toHaveBeenCalledWith(
        start ? "" : marker ? "/s/markers" : "/s/end",
        0,
        marker ? { title: "Mapa", at: expect.any(Number) } : {},
        expect.any(Function),
    )
})
it("sinaliza lacuna indeterminada na lista e no detalhe mesmo sem segmento", () => {
    const item = { ...detail, uncertainGap: true, audioStatus: "unavailable" }
    state.get.mockReturnValue({ data: { value: { items: [item] } } })
    const view = render(<History campaign={c} />)
    fireEvent.click(screen.getByText("Sessões gravadas"))
    expect(screen.getByText("Lacuna indeterminada")).toBeTruthy()
    view.unmount()
    state.get.mockReturnValue({ data: { value: item } })
    render(<SessionPage rid="s" />)
    expect(screen.getByText(/Lacuna indeterminada: não foi possível confirmar/)).toBeTruthy()
})
it("abre o histórico e preserva a navegação mesmo com áudio excluído", () => {
    state.get.mockReturnValue({ data: { value: { items: [{ ...detail, audioStatus: "deleted" }] } } })
    render(<History campaign={c} />)
    fireEvent.click(screen.getByText("Sessões gravadas"))
    expect(screen.getByText("Áudio excluído")).toBeTruthy()
    expect(screen.getByRole("link")).toHaveAttribute("href", "/campanhas/c/sessoes/s")
})
it.each(["available", "pending"])("exige confirmação para excluir e remove os controles ao perder o acesso: %s", (audioStatus) => {
    state.get.mockReturnValue({ data: { value: { ...detail, audioStatus } } })
    const v = render(<SessionPage rid="s" />)
    if (audioStatus === "pending") expect(screen.getByText("Áudio em recuperação")).toBeTruthy()
    fireEvent.click(screen.getByText("Excluir áudio"))
    expect(state.send).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText("Confirmar exclusão"))
    expect(state.send.mock.calls[0][0]).toBe("/s/audio")
    state.get.mockReturnValue({ isError: true, data: { value: detail } })
    v.rerender(<SessionPage rid="s" />)
    expect(screen.queryByText("Reproduzir")).toBeNull()
    expect(screen.queryByText("Excluir áudio")).toBeNull()
})
