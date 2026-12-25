/** @vitest-environment happy-dom */
import { useEffect, useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { PreparationVisitContext } from "@/features/campaigns/hooks/usePreparationTelemetry"
import { visiting } from "../../telemetry/visit"
import { ViewAsContext } from "@/features/campaigns/hooks/useViewAs"
import { NetworkPreparation } from "@/features/campaigns/components/network/NetworkPreparation"
import { JournalNetwork } from "@/features/campaigns/components/network/JournalNetwork"
import { CampaignJournalNavigationProvider, INITIAL_CAMPAIGN_JOURNAL_STATE, type CampaignJournalNavigationState } from "@/features/campaigns/components/journal/journal-navigation"
import { NETWORK_START } from "@/features/campaigns/network/links"
import type { NetworkDto } from "@/features/campaigns/network/types"
import type { Campaign } from "@/features/campaigns/types"
import { parsePreparation, preparationQuery, PREPARATION_START, type PreparationLocation } from "@/features/campaigns/world/links"

const http = vi.hoisted(() => ({ get: vi.fn(), request: vi.fn() }))
vi.mock("@xyflow/react", async () => (await import("../../../helpers/xyflow")).xyflowMock())
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/campanhas/c1", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), api: http }))

const ID = (n: number) => n.toString(16).padStart(24, "0")
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const members = [{ memberId: "m2", name: "Bia", avatarUrl: null }]
const summary = { campaignId: "c1", name: "Brumas", color: "#8b5cf6", status: "active", canEdit: true, myMemberId: "m1", members, counts: {}, activeQuests: [], state: { scene: "", location: "", situation: "", pendingDecision: "", mentions: [], publishedAt: null } }
const network = (canEdit: boolean): NetworkDto => ({
    canEdit,
    at: null,
    nodes: [
        { id: ID(1), kind: "npc", title: "Strahd", aliases: [], status: "alive", portraitUrl: null },
        { id: ID(2), kind: "npc", title: "Ireena", aliases: [], status: "alive", portraitUrl: null },
    ],
    links: [{ id: `${ID(1)}:k`, key: "k", from: ID(1), to: ID(2), type: "rivalry", detail: null, mutual: false, label: "", context: "", doubtful: false, ended: false, since: null, until: null }],
    sessions: [],
})
const reads = () => http.get.mock.calls.filter(([url]) => url === "/campaigns/c1/network").map(([, config]) => (config as { params?: object }).params)

beforeEach(() => {
    vi.clearAllMocks()
    http.get.mockImplementation(async (url: string, config?: { params?: { as?: string } }) => ok(url === "/campaigns/c1/network" ? network(!config?.params?.as) : summary))
})

let location: PreparationLocation
let go: (next: Partial<PreparationLocation>) => void
function Preparation() {
    const [state, setState] = useState<PreparationLocation>({ ...PREPARATION_START, area: "rede", network: { ...NETWORK_START, focus: ID(1), at: null } })
    useEffect(() => {
        location = state
        go = (next) => setState((before) => ({ ...before, ...next }))
    }, [state])
    return <NetworkPreparation campaign={{ id: "c1", name: "Brumas" } as Campaign} active navigation={{ location: state, windowed: false, go: (next: Partial<PreparationLocation>) => setState((before) => ({ ...before, ...next })) } as never} />
}

describe("preparação", () => {
    it("“Ver como” pede a leitura daquele jogador e desliga a edição", async () => {
        renderWithQueryClient(<Preparation />)
        expect(await screen.findByRole("button", { name: "Vínculo" })).toBeTruthy()
        fireEvent.click(screen.getByRole("combobox", { name: "Ver como" }))
        fireEvent.click(await screen.findByRole("option", { name: "Ver como Bia" }))
        expect(await screen.findByText(/exatamente o que Bia recebe/)).toBeTruthy()
        await waitFor(() => expect(reads().at(-1)).toEqual({ as: "m2" }))
        await screen.findByTestId("network-view")
        expect(screen.queryByRole("button", { name: "Vínculo" })).toBeNull()
        expect(location.network.focus).toBe(ID(1))
    })

    it("a coleta não dá como aberta a rede que ainda mostra a leitura anterior", async () => {
        const view = visiting({ area: "rede", view: "network" })
        let answer = () => {}
        const get = http.get.getMockImplementation()!
        http.get.mockImplementation(async (url: string, config?: object) => {
            if (url === "/campaigns/c1/network") await new Promise<void>((resolve) => (answer = resolve))
            return get(url, config)
        })
        const tree = (visit: typeof view.visit) => (
            <PreparationVisitContext.Provider value={visit}>
                <Preparation />
            </PreparationVisitContext.Provider>
        )
        const { rerender } = renderWithQueryClient(tree(view.visit))
        await waitFor(() => expect(reads()).toHaveLength(1))
        expect(view.measured()).toEqual([])
        act(() => answer())
        await waitFor(() => expect(view.measured()).toEqual(["preparation.network.open/ok"]))
        // Outra visita chega enquanto a tela troca de momento e ainda mostra o anterior.
        act(() => go({ network: { ...location.network, at: ID(9) } }))
        await waitFor(() => expect(reads()).toHaveLength(2))
        const next = visiting({ area: "rede", view: "network" })
        rerender(tree(next.visit))
        expect(screen.getByTestId("network-view")).toBeTruthy()
        expect(next.measured()).toEqual([])
        act(() => answer())
        await waitFor(() => expect(next.measured()).toEqual(["preparation.network.open/ok"]))
    })

    it("a posição e o caminho de volta da linha do tempo passam pela URL", () => {
        const spot = { ...NETWORK_START, focus: ID(1), pair: `${ID(1)}-${ID(2)}`, ended: true }
        const read = (location: Partial<PreparationLocation>) => parsePreparation(new URLSearchParams(preparationQuery({ ...PREPARATION_START, network: spot, ...location })))
        expect(read({ area: "rede" })).toMatchObject({ area: "rede", network: spot, fromNetwork: false })
        expect(read({ area: "linha-do-tempo", entity: ID(1), fromNetwork: true })).toMatchObject({ area: "linha-do-tempo", entity: ID(1), network: spot, fromNetwork: true })
        expect(read({ area: "mundo", fromNetwork: true }).fromNetwork).toBe(false)
    })
})

describe("diário", () => {
    it("o jogador explora só leitura, com o que o servidor mandou", async () => {
        http.get.mockResolvedValue(ok(network(false)))
        function Journal() {
            const [state, setState] = useState<CampaignJournalNavigationState>({ ...INITIAL_CAMPAIGN_JOURNAL_STATE, tab: "rede" })
            return (
                <CampaignJournalNavigationProvider value={{ ...state, local: true, goNetwork: (next: object) => setState((before) => ({ ...before, network: { ...before.network, ...next } })) } as never}>
                    <JournalNetwork campaignId="c1" members={[]} />
                </CampaignJournalNavigationProvider>
            )
        }
        renderWithQueryClient(<Journal />)
        fireEvent.click(await screen.findByRole("button", { name: /Strahd.*1 ligação/ }))
        expect((await screen.findByTestId(`network-row-${ID(2)}`)).textContent).toContain("Rivalidade")
        expect(screen.queryByRole("button", { name: "Vínculo" })).toBeNull()
        expect(reads()[0]).not.toHaveProperty("as")
    })

    it("no “Ver como” do diário, a rede é pedida como aquela pessoa e não abre as entradas do mestre", async () => {
        const state = { ...INITIAL_CAMPAIGN_JOURNAL_STATE, tab: "rede" as const }
        renderWithQueryClient(
            <ViewAsContext.Provider value="m2">
                <CampaignJournalNavigationProvider value={{ ...state, local: true, goNetwork: vi.fn() } as never}>
                    <JournalNetwork campaignId="c1" members={[]} />
                </CampaignJournalNavigationProvider>
            </ViewAsContext.Provider>,
        )
        expect(await screen.findByRole("button", { name: /Strahd.*1 ligação/ })).toBeTruthy()
        expect(reads()).toEqual([{ as: "m2" }])
        expect(screen.queryByRole("button", { name: "Vínculo" })).toBeNull()
    })
})
