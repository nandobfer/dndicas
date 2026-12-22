/** @vitest-environment happy-dom */
import { beforeEach, expect, it, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import { JournalSessions } from "@/features/campaigns/components/journal/JournalSessions"
import type { SessionsOverview } from "@/features/campaigns/analysis/types"

const state = vi.hoisted(() => ({ query: {} as Record<string, unknown> }))
vi.mock("@/features/campaigns/hooks/useSessionAnalysis", () => ({ useAnalyzedSessions: () => state.query }))
const show = (data: Partial<SessionsOverview>) => {
    state.query = { data: { owner: false, sessions: [], feats: [], hooks: [], ...data }, isError: false }
    render(<JournalSessions campaignId="c" />)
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
    expect(screen.queryByText("Para revisar")).toBeNull()
})

it("o mestre vê o que falta revisar", () => {
    show({ owner: true, drafts: [{ recordingId: "s", startedAt: 1_700_000_000_000, status: "review", pending: 4 }] })
    expect(screen.getByRole("list", { name: "Análises para revisar" }).textContent).toContain("Pronta para revisão · 4 pendentes")
    expect(screen.getByText("Nenhuma sessão publicada")).toBeTruthy()
})
