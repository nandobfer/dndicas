/** @vitest-environment happy-dom */
import { beforeEach, expect, it, vi } from "vitest"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { JournalSessions } from "@/features/campaigns/components/journal/JournalSessions"
import type { SessionsOverview } from "@/features/campaigns/analysis/types"

const state = vi.hoisted(() => ({ query: {} as Record<string, unknown> }))
vi.mock("@/features/campaigns/components/closing/RegisterPlayDialog", () => ({ RegisterPlayDialog: () => <div role="dialog" aria-label="Registrar sessão" /> }))
vi.mock("@/features/campaigns/hooks/useSessionAnalysis", () => ({ useAnalyzedSessions: () => state.query }))
const show = (data: Partial<SessionsOverview>) => {
    state.query = { data: { owner: false, sessions: [], feats: [], hooks: [], ...data }, isError: false }
    render(<JournalSessions campaignId="c" editable />)
}
beforeEach(() => {
    state.query = {}
})

it("lista as sessões publicadas com os feitos e as pontas soltas, ligados à análise", () => {
    show({
        sessions: [{ recordingId: "s", startedAt: 1_700_000_000_000, version: 1, publishedAt: 1, title: "A ponte", summary: "A ponte caiu." }],
        feats: [{ member: { id: "b", name: "Bia" }, feats: [{ recordingId: "s", title: "Mais 20 naturais", objective: true }, { recordingId: "s", title: "Última na ponte", objective: false }] }],
        hooks: [{ recordingId: "s", section: "mystery", text: "Quem abriu o portão?" }],
    })
    expect(screen.getByRole("link", { name: "A ponte" }).getAttribute("href")).toBe("/campanhas/c/sessoes/s/analise")
    const feats = within(screen.getByRole("region", { name: "Feitos por jogador" }))
    expect(feats.getByText("Bia (2)")).toBeTruthy()
    expect(feats.getAllByText("(sugerido pela IA)")).toHaveLength(1)
    expect(within(screen.getByRole("region", { name: "Pontas soltas" })).getByText(/Quem abriu o portão\?/)).toBeTruthy()
    expect(screen.queryByText("Para revisar ou publicar")).toBeNull()
    expect(screen.queryByRole("button", { name: "Registrar sessão" })).toBeNull()
})

it("o mestre vê o que falta revisar", () => {
    show({ owner: true, drafts: [{ recordingId: "s", startedAt: 1_700_000_000_000, title: "O altar", status: "review", pending: 4 }, { recordingId: "t", startedAt: 1_700_000_000_000, title: "A taverna", status: "review", pending: 0 }] })
    expect(screen.getByRole("list", { name: "Análises para revisar" }).textContent).toContain("O altar de 14/11/2023 · Pronta para revisão · 4 pendentes")
    expect(screen.getByRole("list", { name: "Análises para revisar" }).textContent).toContain("A taverna de 14/11/2023 · Revisada, ainda não publicada")
    expect(screen.getByText("Nenhuma sessão publicada")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Registrar sessão" }))
    expect(screen.getByRole("dialog", { name: "Registrar sessão" })).toBeTruthy()
})

it("a sessão reconstruída nunca mostra um dia que ninguém sabe", () => {
    show({
        owner: true,
        drafts: [{ recordingId: "t", startedAt: 1_700_000_000_000, when: { precision: "unknown", text: "" }, title: "A taverna", status: "review", pending: 1 }],
        sessions: [{ recordingId: "s", startedAt: 1_700_000_000_000, when: { precision: "approximate", text: "verão de 2024" }, version: 1, publishedAt: 1, title: "A ponte", summary: "" }],
    })
    expect(screen.getByRole("link", { name: "A taverna de data desconhecida" })).toBeTruthy()
    expect(screen.getByText("por volta de verão de 2024")).toBeTruthy()
    expect(document.body.textContent).not.toContain("14/11/2023")
})
