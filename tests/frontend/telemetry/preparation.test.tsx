/** @vitest-environment happy-dom */
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { CampaignScope } from "@/features/campaigns/components/call/CampaignCallProvider"
import { PreparationPage } from "@/features/campaigns/components/preparation/PreparationPage"
import { PREPARATION_BROWSER_OPERATIONS } from "@/features/campaigns/preparation-telemetry-catalog"
import { trackCampaignAction } from "@/lib/observability/umami"
import { add, P, plan } from "../../backend/campaigns/plan/build"
import { Collected, client, collected, connectCollector, leavePage } from "./collector"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), request: vi.fn() }))
vi.mock("@/lib/observability/umami", () => ({ trackCampaignAction: vi.fn() }))
vi.mock("@/core/auth/server", () => ({ auth: async () => ({ userId: "u" }) }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ isSignedIn: true, isLoaded: true, userId: "u", user: null, can: () => false, canAny: () => false }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => window.location.pathname, useSearchParams: () => new URLSearchParams(window.location.search) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: () => ({ bind: vi.fn(), unbind: vi.fn() }), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
vi.mock("@/features/campaigns/hooks/useCampaignRealtime", () => ({ useCampaignRealtime: () => ({ revoke: vi.fn(), revoked: false }), useCampaignPresence: () => null, presenceLabel: () => "" }))
vi.mock("@/features/campaigns/components/recordings/RecordingProvider", () => ({ RecordingProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock("@/features/campaigns/components/journal/JournalWindow", () => ({ CampaignJournalButton: () => null }))
vi.mock("@xyflow/react", async () => (await import("../../helpers/xyflow")).xyflowMock())

const ok = <T,>(data: T) => ({ data: { success: true, data } })
const me = { userId: "u", id: "m1", name: "Ana", role: "owner", primaryColor: "#123456", avatarUrl: null }
const campaign = { id: "c1", name: "Ilha Secreta", ownerName: "Ana", system: "dnd", description: "", status: "active", kind: "campaign", accessVersion: 1, me, members: [me], updatedAt: "", coverUrl: null }
const story = plan(add("Taverna Secreta", "chapter"), add("Encontro", "session", "Taverna Secreta"))
const summary = { campaignId: "c1", name: "Ilha Secreta", color: "#8b5cf6", status: "active", canEdit: true, myMemberId: "m1", members: [], counts: {}, activeQuests: [], state: { scene: "", location: "", situation: "", pendingDecision: "", mentions: [], publishedAt: null } }
const counts = { character: 0, npc: 0, faction: 0, location: 0, item: 0, quest: 0, clue: 0, secret: 0 }

/** Respostas por rota; a que não estiver aqui fica sem resposta. */
let answers: Record<string, () => unknown>
const page = (
    <Collected>
        <CampaignScope id="c1">
            <PreparationPage campaignId="c1" />
        </CampaignScope>
    </Collected>
)
const openAt = (query: string) => {
    window.history.replaceState(null, "", `/campanhas/c1/preparacao${query}`)
    return render(page)
}
const uses = () => vi.mocked(trackCampaignAction).mock.calls.map(([action]) => action).sort()
const count = () => Object.fromEntries(PREPARATION_BROWSER_OPERATIONS.flatMap(({ name }) => ["ok", "error"].map((outcome) => [`${name}/${outcome}`, collected(name, outcome)])))
let before: ReturnType<typeof count>
const gained = async (expected: Record<string, number>) => {
    await waitFor(() => {
        leavePage()
        expect(Object.fromEntries(Object.entries(count()).map(([key, value]) => [key, value - before[key]!]).filter(([, value]) => value))).toEqual(expected)
    })
}
let send: ReturnType<typeof connectCollector>
beforeEach(() => {
    vi.clearAllMocks()
    client.clear()
    window.localStorage.clear()
    send = connectCollector()
    before = count()
    answers = {
        "/campaigns/c1": () => campaign,
        "/campaigns/c1/plan": () => ({ ...story, campaignId: "c1", revision: 4, canEdit: true, originalVersion: 1, facts: [], entries: [], scenes: [], images: [], issues: [] }),
        "/campaigns/c1/journal/summary": () => summary,
        "/campaigns/c1/network": () => ({ canEdit: true, at: null, nodes: [{ id: "1".repeat(24), kind: "npc", title: "Strahd Secreto", aliases: [], status: "alive", portraitUrl: null }], links: [], sessions: [] }),
        "/campaigns/c1/world/records": () => ({ items: [], next: null, counts }),
    }
    http.get.mockImplementation(async (url: string) => {
        const answer = answers[url]
        return answer ? ok(answer()) : new Promise(() => {})
    })
})
afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
})
const tab = (name: string) => fireEvent.click(within(screen.getAllByRole("tablist")[0]!).getByRole("tab", { name }))

it("abrir direto na linha do tempo conta uma abertura, mesmo com a página remontando quando a campanha chega", async () => {
    const view = openAt("?area=linha-do-tempo")
    await screen.findByRole("group", { name: "Como ver o plano" })
    await gained({ "preparation.timeline.open/ok": 1 })
    view.rerender(<Collected />)
    await gained({ "preparation.timeline.open/ok": 1 })
})

it("a rede que não carrega é uma abertura que falhou", async () => {
    answers["/campaigns/c1/network"] = () => {
        throw Object.assign(new Error("fora"), { isAxiosError: true, response: { status: 500, data: {} } })
    }
    openAt("")
    await screen.findByTestId("campaign-preparation-page")
    tab("Rede")
    await gained({ "preparation.network.open/error": 1 })
    expect(uses()).toEqual([])
})

it("voltar ao item do plano depois de outra área conta a volta, e cada recurso usado conta uma vez", async () => {
    openAt(`?area=linha-do-tempo&item=${P("Encontro")}`)
    await screen.findByTestId("plan-item-panel")
    tab("Rede")
    await screen.findByTestId("network-view")
    tab("Linha do tempo")
    await gained({ "preparation.timeline.open/ok": 1, "preparation.network.open/ok": 1, "preparation.scene.return/ok": 1 })
    expect(uses()).toEqual(["preparacao_cena_retomada", "preparacao_item_expandido", "preparacao_lista_usada", "preparacao_rede_aberta"])
})

it("nada do que a pessoa escreve ou lê sai no lote nem no evento de uso", async () => {
    openAt("?area=mundo")
    const search = await screen.findByRole("textbox", { name: "Buscar no mundo" })
    fireEvent.change(search, { target: { value: "assassino secreto" } })
    await waitFor(() => expect(uses()).toContain("preparacao_busca_vazia"))
    tab("Rede")
    await gained({ "preparation.network.open/ok": 1 })
    expect(uses()).toEqual(["preparacao_busca_feita", "preparacao_busca_vazia", "preparacao_rede_aberta"])
    const sent = JSON.stringify([send.mock.calls.map(([url, init]) => [url, init.body]), vi.mocked(trackCampaignAction).mock.calls])
    expect(sent).not.toMatch(/secret|\bc1\b|strahd|"u"/i)
})

it("com a coleta desligada, a central abre e nenhum lote sai", async () => {
    window.history.replaceState(null, "", "/campanhas/c1/preparacao?area=linha-do-tempo")
    render(
        <Collected enabled={false}>
            <CampaignScope id="c1">
                <PreparationPage campaignId="c1" />
            </CampaignScope>
        </Collected>,
    )
    await screen.findByRole("group", { name: "Como ver o plano" })
    leavePage()
    await act(async () => {})
    expect(send).not.toHaveBeenCalled()
})
