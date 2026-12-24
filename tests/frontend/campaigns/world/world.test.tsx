/** @vitest-environment happy-dom */
import type { ReactElement } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import type { Campaign } from "@/features/campaigns/types"
import type { JournalEntryDraftDto, JournalEntryDto, JournalSummaryDto } from "@/features/campaigns/journal/types"
import type { PreparationOverviewDto, WorldMatchDto, WorldRecordDetailDto, WorldRecordDto, WorldUnlinkedDto } from "@/features/campaigns/world/types"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: nav.push, replace: nav.replace, refresh: vi.fn() }),
    usePathname: () => "/campanhas/c1/preparacao",
    useSearchParams: () => new URLSearchParams(window.location.search),
}))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), api: http }))
vi.mock("@/features/campaigns/hooks/useCampaignMedia", () => ({ readMedia: vi.fn(async () => ({ items: [], more: false })) }))
vi.mock("@/features/campaigns/components/maps/CampaignMaps", () => ({ CampaignMaps: () => <p>Mapas da campanha</p> }))
vi.mock("@/features/campaigns/components/scenes/CampaignScenes", () => ({ CampaignScenes: () => <p>Cenas da campanha</p> }))
vi.mock("@/features/campaigns/components/media/ImageSourcePicker", () => ({ Library: () => <p>Biblioteca da campanha</p>, ImageSourcePicker: () => null, ImageSourceDialog: () => null }))
vi.mock("@/features/campaigns/components/preparation/CampaignCharacters", () => ({ CampaignCharacters: () => <p>Fichas de personagens</p> }))
vi.mock("@/features/campaigns/components/preparation/CampaignNpcs", async () => {
    const { SheetWorldButton } = await import("@/features/campaigns/components/preparation/world/SheetWorldButton")
    return {
        CampaignNpcs: function Npcs({ campaign }: { campaign: Campaign }) {
            return (
                <div>
                    Fichas de NPCs
                    <SheetWorldButton campaign={campaign} sheet={{ kind: "npc", id: ID(50), name: "Bartolomeu" }} />
                    <SheetWorldButton campaign={campaign} sheet={{ kind: "npc", id: ID(51), name: "Goblin" }} />
                </div>
            )
        },
    }
})
vi.mock("@/features/character-sheets/components/sheet-form", () => ({ SheetForm: ({ sheet, editMode }: { sheet: { race: string }; editMode: string }) => <p>{`${sheet.race} (${editMode})`}</p> }))

const ID = (n: number) => n.toString(16).padStart(24, "0")
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const failure = (status: number, error = "falhou") => Object.assign(new Error(error), { response: { status, data: { success: false, error } } })

const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign
const zero = { character: 0, npc: 0, faction: 0, location: 0, item: 0, quest: 0, event: 0, clue: 0, secret: 0, encounter: 0, document: 0 }
const master = { visibility: { mode: "master" as const, memberIds: [] }, pending: false, happened: false, revision: 3, secretAliases: [], unseen: [], portraitFailed: false }

const entry = (over: Partial<JournalEntryDto> = {}): JournalEntryDto => ({
    id: ID(1), kind: "npc", status: "alive", title: "Bartolomeu", body: "Taverneiro gordo.", tags: [], aliases: [], relations: [], attachments: [], subject: null, portraitUrl: null, sources: [], timeline: null, publishedAt: null, mentions: [], images: [], details: null, master, ...over,
})
const record = (over: Partial<WorldRecordDto> = {}): WorldRecordDto => ({ entry: entry(), imageUrl: null, catalog: null, sheet: null, sheetRemoved: false, removedRelations: [], duplicates: [], ...over })
const faction = record({ entry: entry({ id: ID(2), kind: "faction", status: null, title: "Mão Negra", body: "Guilda secreta." }) })

let summary: JournalSummaryDto
let overview: PreparationOverviewDto
let records: WorldRecordDto[]
let detail: WorldRecordDetailDto
let unlinked: WorldUnlinkedDto[]
const goblins = (numbers: number[], over: Partial<WorldUnlinkedDto> = {}): WorldUnlinkedDto => ({
    kind: "npc", name: "Goblin", origin: "monster", originName: "Goblin", memberId: null, detail: "ND 1/4", matches: [], sheets: numbers.map((n) => ({ id: ID(50 + n), revision: 1, instanceNumber: n, portraitUrl: null, createdAt: null })), ...over,
})
let matches: WorldMatchDto[]
let fail: Record<string, Error>

beforeEach(() => {
    vi.clearAllMocks()
    window.sessionStorage.clear()
    window.history.replaceState(null, "", "/campanhas/c1/preparacao")
    const state = { scene: "A ponte em chamas.", location: "", situation: "", pendingDecision: "", mentions: [], publishedAt: null, draft: { scene: "A ponte em chamas.", location: "", situation: "", pendingDecision: "", dirty: false, revision: 1 } }
    summary = { campaignId: "c1", name: "Brumas", color: "#8b5cf6", status: "active", canEdit: true, myMemberId: "m1", counts: { ...zero, chapter: 0, relation: 0, reference: 0, notes: 0, images: 0 }, state, activeQuests: [], members: [] }
    overview = { campaignId: "c1", status: "active", failed: [], state, session: null, chapter: { id: ID(9), title: "A taverna", excerpt: "O grupo fugiu.", masterOnly: false }, scene: { id: "s1", name: "Porto" }, nextSession: null, counts: { ...zero, npc: 1 }, recent: [], next: "record" }
    records = [record(), faction]
    detail = { ...record(), incoming: [] }
    unlinked = []
    matches = []
    fail = {}
    http.get.mockImplementation(async (url: string, config?: { params?: Record<string, string> }) => {
        if (fail[url]) throw fail[url]
        if (url === "/campaigns/c1/journal/summary") return ok(summary)
        if (url === "/campaigns/c1/journal/subjects")
            return ok([
                { kind: "npc", id: ID(50), name: "Bartolomeu", entry: { id: ID(1), title: "Bartolomeu" } },
                { kind: "npc", id: ID(51), name: "Goblin", entry: null },
            ])
        if (url === "/campaigns/c1/world/overview") return ok(overview)
        if (url === "/campaigns/c1/world/records") {
            const { kind, q } = config?.params ?? {}
            return ok({ items: records.filter((r) => (!kind || r.entry.kind === kind) && (!q || r.entry.title.includes(q))), next: null, counts: { ...zero, npc: 1, faction: 1 } })
        }
        if (url === `/campaigns/c1/world/records/${detail.entry.id}`) return ok(detail)
        if (url === `/campaigns/c1/world/records/${ID(2)}`) return ok({ ...faction, incoming: [] })
        if (url === "/campaigns/c1/world/unlinked") return ok(unlinked)
        if (url === "/campaigns/c1/world/matches") return ok(matches)
        if (url === `/campaigns/c1/journal/entries/${ID(1)}/draft`)
            return ok({ id: ID(1), kind: "npc", status: "alive", title: "Bartolomeu", body: "Taverneiro gordo.", tags: [], aliases: [], relations: [], attachments: [], subject: null, catalog: null, sources: [], timeline: null, details: null, mentions: [], images: [], mapName: null, monsters: {}, visibility: { mode: "master", memberIds: [] }, revision: 3, pending: false, happened: false, unseen: [], portraitFailed: false } satisfies JournalEntryDraftDto)
        if (url === "/campaigns/c1/journal/entries" || url === "/campaigns/c1/journal/recordings") return ok({ items: [], next: null })
        throw failure(500, `rota inesperada ${url}`)
    })
})

const { CampaignPreparation } = await import("@/features/campaigns/components/preparation/CampaignPreparation")
const { PreparationPage } = await import("@/features/campaigns/components/preparation/PreparationPage")
const { useSessionPreparationNavigation, useUrlPreparationNavigation } = await import("@/features/campaigns/components/preparation/preparation-navigation")
const { JournalEntryCard } = await import("@/features/campaigns/components/journal/JournalEntryCard")
const { JournalStateAside } = await import("@/features/campaigns/components/journal/JournalStateAside")
const { onOpenPreparation } = await import("@/features/campaigns/world/open-preparation")
const { WindowProvider } = await import("@/core/context/window-context")
const { CampaignQuery } = await import("@/features/campaigns/components/call/CampaignCallProvider")

function Windowed({ value = campaign }: { value?: Campaign }) {
    return <CampaignPreparation campaign={value} navigation={useSessionPreparationNavigation("u-ana", "c1")} />
}
function Paged() {
    return <CampaignPreparation campaign={campaign} navigation={useUrlPreparationNavigation()} />
}
const tab = (name: string) => screen.getByRole("tab", { name })
const openWorld = async (ui: ReactElement = <Windowed />) => {
    renderWithQueryClient(ui)
    fireEvent.click(tab("Mundo"))
    return screen.findByTestId(`world-card-${ID(1)}`)
}

describe("áreas da central", () => {
    it("o mestre recebe Visão geral, Linha do tempo, Sessões, Mundo, Atlas, Rede, Materiais e Estruturar antes das áreas de sempre, sem áreas que ainda não existem", async () => {
        renderWithQueryClient(<Windowed />)
        expect(screen.getAllByRole("tab").map((element) => element.textContent)).toEqual(["Visão geral", "Linha do tempo", "Arcos e tempo", "Coerência", "Sessões", "Mundo", "Atlas", "Rede", "Materiais", "Estruturar", "Histórico", "Personagens", "NPCs", "Mapas", "Cenas", "Biblioteca"])
        expect(await screen.findByText("Registre alguém do seu mundo")).toBeTruthy()
    })

    it("sem navegação (lobby e combate) continuam as cinco abas e nada do mundo é consultado", () => {
        renderWithQueryClient(<CampaignPreparation campaign={campaign} />)
        expect(screen.getAllByRole("tab").map((element) => element.textContent)).toEqual(["Personagens", "NPCs", "Mapas", "Cenas", "Biblioteca"])
        expect(http.get).not.toHaveBeenCalled()
    })

    it("um jogador nunca recebe a central, mesmo com a navegação", () => {
        renderWithQueryClient(<Windowed value={{ ...campaign, me: { ...me, role: "player" } } as Campaign} />)
        expect(screen.queryByRole("tab", { name: "Mundo" })).toBeNull()
        expect(http.get).not.toHaveBeenCalled()
    })

    it("a página avisa o jogador e não consulta a preparação", () => {
        const query = { data: { ...campaign, me: { ...me, role: "player" } }, isLoading: false, isError: false, error: null }
        renderWithQueryClient(
            <CampaignQuery.Provider value={query as never}>
                <PreparationPage campaignId="c1" />
            </CampaignQuery.Provider>,
        )
        expect(screen.getByText("Só o mestre prepara a campanha")).toBeTruthy()
        expect(http.get).not.toHaveBeenCalled()
    })
})

describe("retomar de onde parou", () => {
    it("a janela da mesa reabre na mesma área, com filtro e registro aberto", async () => {
        await openWorld()
        fireEvent.click(screen.getByRole("button", { name: /^NPCs/ }))
        await waitFor(() => expect(screen.queryByTestId(`world-card-${ID(2)}`)).toBeNull())
        fireEvent.click(await screen.findByTestId(`world-card-${ID(1)}`))
        await screen.findByText("Taverneiro gordo.")
        cleanup()
        renderWithQueryClient(<Windowed />)
        expect(tab("Mundo").getAttribute("aria-selected")).toBe("true")
        expect(await screen.findByText("Taverneiro gordo.")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Voltar ao mundo" }))
        expect(screen.getByRole("button", { name: /^NPCs/ }).getAttribute("aria-pressed")).toBe("true")
        expect(window.location.search).toBe("")
    })

    it("na página a posição vai para a URL e o voltar do navegador fecha o registro", async () => {
        fireEvent.click(await openWorld(<Paged />))
        await screen.findByText("Taverneiro gordo.")
        expect(window.location.search).toBe(`?area=mundo&registro=${ID(1)}`)
        act(() => {
            window.history.replaceState(null, "", "/campanhas/c1/preparacao?area=mundo")
            window.dispatchEvent(new PopStateEvent("popstate"))
        })
        expect(screen.queryByTestId("world-record")).toBeNull()
        expect(tab("Mundo").getAttribute("aria-selected")).toBe("true")
    })
})

describe("área atual com registro guardado", () => {
    it.each([["a página recarregada", Paged], ["a janela reaberta", Windowed]])("%s fica na Visão geral, sem voltar ao registro", async (_name, View) => {
        fireEvent.click(await openWorld(<View />))
        await screen.findByText("Taverneiro gordo.")
        fireEvent.click(tab("Visão geral"))
        cleanup()
        renderWithQueryClient(<View />)
        expect(tab("Visão geral").getAttribute("aria-selected")).toBe("true")
        // O registro continua guardado para quando o mestre voltar ao Mundo.
        fireEvent.click(tab("Mundo"))
        expect(await screen.findByText("Taverneiro gordo.")).toBeTruthy()
    })
})

describe("visão geral", () => {
    it("mostra a próxima sessão planejada e a abre na linha do tempo; sem plano, convida a planejar", async () => {
        const item = "00000000-0000-4000-8000-000000000001"
        overview = { ...overview, nextSession: { id: item, title: "Baile de máscaras", summary: "O duque chega.", chapter: "A corte", prepared: true } }
        renderWithQueryClient(<Windowed />)
        const block = await screen.findByRole("region", { name: "Próxima sessão" })
        expect(within(block).getByText("A corte · Preparada")).toBeTruthy()
        fireEvent.click(within(block).getByRole("button", { name: "Baile de máscaras" }))
        await waitFor(() => expect(screen.getByRole("tab", { name: "Linha do tempo" }).getAttribute("aria-selected")).toBe("true"))
        cleanup()
        window.sessionStorage.clear()

        overview = { ...overview, nextSession: null }
        renderWithQueryClient(<Windowed />)
        expect(await screen.findByRole("button", { name: "Planejar na linha do tempo" })).toBeTruthy()
    })

    it("mostra o rascunho do mestre, e não a situação publicada, dizendo o que o grupo vê", async () => {
        const published = { ...summary.state, scene: "O grupo está na taverna.", publishedAt: "2026-01-01T00:00:00.000Z" }
        const draft = { ...summary.state.draft!, scene: "O grupo está no porto.", dirty: true }
        summary = { ...summary, state: { ...published, draft } }
        renderWithQueryClient(<Windowed />)
        expect(await screen.findByText("O grupo está no porto.")).toBeTruthy()
        expect(screen.queryByText("O grupo está na taverna.")).toBeNull()
        expect(screen.getByText("Alterações não publicadas")).toBeTruthy()
        cleanup()

        summary = { ...summary, state: { ...published, scene: "", publishedAt: null, draft } }
        renderWithQueryClient(<Windowed />)
        expect(await screen.findByText("O grupo está no porto.")).toBeTruthy()
        expect(screen.getByText("Só na preparação")).toBeTruthy()
        cleanup()

        summary = { ...summary, status: "archived", canEdit: false, state: { ...published, draft } }
        renderWithQueryClient(<Windowed value={{ ...campaign, status: "archived" }} />)
        expect(await screen.findByText("O grupo está no porto.")).toBeTruthy()
        expect(screen.queryByRole("button", { name: /situação atual/ })).toBeNull()
        cleanup()

        // No diário continua a situação que o grupo lê.
        renderWithQueryClient(<JournalStateAside summary={{ ...summary, state: { ...published, draft } }} color="#8b5cf6" />)
        expect(screen.getByText("O grupo está na taverna.")).toBeTruthy()
        expect(screen.queryByText("O grupo está no porto.")).toBeNull()
    })

    it("mostra a situação, onde o grupo parou e leva à próxima ação", async () => {
        renderWithQueryClient(<Windowed />)
        expect(await screen.findByText("A ponte em chamas.")).toBeTruthy()
        expect(screen.getByText("A taverna")).toBeTruthy()
        expect(screen.getByText("Porto")).toBeTruthy()
        fireEvent.click(within(screen.getByTestId("preparation-next")).getByRole("button", { name: "Abrir o mundo" }))
        expect(tab("Mundo").getAttribute("aria-selected")).toBe("true")
    })

    it("um bloco que falha avisa e mantém os demais", async () => {
        overview = { ...overview, failed: ["session"], next: null }
        renderWithQueryClient(<Windowed />)
        expect(await screen.findByText("Parte da visão geral não carregou.")).toBeTruthy()
        expect(screen.getByText("Não foi possível consultar.")).toBeTruthy()
        expect(screen.getByText("A taverna")).toBeTruthy()
    })

    it("erro total oferece nova tentativa e se recupera", async () => {
        fail["/campaigns/c1/world/overview"] = failure(500)
        renderWithQueryClient(<Windowed />)
        await screen.findByText("Não foi possível carregar a visão geral.")
        fail = {}
        fireEvent.click(screen.getByRole("button", { name: /Tentar/ }))
        expect(await screen.findByTestId("preparation-next")).toBeTruthy()
    })
})

describe("mundo", () => {
    it("o cartão diz quem vê e avisa quando os jogadores ainda leem o texto anterior", async () => {
        records = [record(), record({ entry: entry({ id: ID(3), title: "Ireena", master: { ...master, visibility: { mode: "party", memberIds: [] }, pending: true } }) })]
        const card = await openWorld()
        expect(card.textContent).toContain("Só mestre")
        expect(card.textContent).not.toContain("texto anterior")
        const other = screen.getByTestId(`world-card-${ID(3)}`)
        expect(other.textContent).toContain("Grupo")
        expect(other.textContent).toContain("Jogadores ainda leem o texto anterior")
        expect(screen.getByRole("combobox", { name: "Quem vê" })).toBeTruthy()
        expect(other.textContent).not.toMatch(/ublicad/)
    })

    it("a entrada só do mestre aparece com o texto em opacidade normal", () => {
        renderWithQueryClient(<JournalEntryCard entry={entry()} campaignId="c1" color="#8b5cf6" highlighted={false} />)
        const card = screen.getByTestId(`journal-entry-${ID(1)}`)
        expect(card.textContent).toContain("Só mestre")
        expect(card.className).not.toContain("opacity-")
    })

    it("o cartão resume as relações, com limite", async () => {
        const relation = (n: number, title: string, label: string) => ({ entryId: ID(n), kind: "location" as const, title, label })
        records = [record({ entry: entry({ relations: [relation(20, "Vallaki", "mora em"), relation(21, "Guarda do Barão", "serve a"), relation(22, "Izek", ""), relation(23, "Torre", ""), relation(24, "Ponte", "")] }) }), faction]
        const card = await openWorld()
        expect(card.textContent).toContain("mora em: Vallaki · serve a: Guarda do Barão · Izek · +2")
        expect(screen.getByTestId(`world-card-${ID(2)}`).textContent).not.toContain("+")
    })

    it("abre o registro, segue uma relação dentro da central e não navega para fora", async () => {
        detail = { ...record({ entry: entry({ relations: [{ entryId: ID(2), kind: "faction", title: "Mão Negra", label: "membro" }] }), removedRelations: [{ entryId: ID(8), label: "irmão" }] }), incoming: [] }
        fireEvent.click(await openWorld())
        expect(await screen.findByText(/irmão: Registro removido/)).toBeTruthy()
        fireEvent.click(screen.getByRole("link", { name: /Mão Negra/ }))
        expect(await screen.findByText("Guilda secreta.")).toBeTruthy()
        expect(nav.push).not.toHaveBeenCalled()
    })

    it("mostra as três camadas e só muda o nome da ficha depois da confirmação", async () => {
        detail = { ...record({ sheet: { kind: "npc", id: ID(50), name: "Goblin", revision: 7, instanceNumber: 2 }, catalog: { kind: "monster", id: ID(60), name: "Goblin comum" } }), incoming: [] }
        http.patch.mockResolvedValue(ok({}))
        fireEvent.click(await openWorld())
        const layers = await screen.findByLabelText("Camadas do registro")
        expect(within(layers).getByText("Goblin comum")).toBeTruthy()
        expect(within(layers).getByText("Bartolomeu")).toBeTruthy()
        expect(within(layers).getByText("Goblin")).toBeTruthy()
        fireEvent.click(within(layers).getByRole("button", { name: "Usar este nome na ficha" }))
        expect(http.patch).not.toHaveBeenCalled()
        fireEvent.click(await screen.findByRole("button", { name: "Mudar nome" }))
        await waitFor(() => expect(http.patch).toHaveBeenCalledWith(`/campaigns/c1/npcs/${ID(50)}`, { statBlock: { name: "Bartolomeu" } }, { headers: { "If-Match": "7" } }))
    })

    it("vazio, sem resultado e registro excluído têm mensagens próprias", async () => {
        records = []
        renderWithQueryClient(<Windowed />)
        fireEvent.click(tab("Mundo"))
        expect(await screen.findByText("O mundo ainda está em branco.")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: /^Pistas/ }))
        expect(await screen.findByText("Nenhum registro encontrado.")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Limpar filtros" }))
        expect(await screen.findByText("O mundo ainda está em branco.")).toBeTruthy()
        cleanup()
        fail[`/campaigns/c1/world/records/${ID(1)}`] = failure(404)
        window.sessionStorage.setItem("preparacao:u-ana:c1", `area=mundo&registro=${ID(1)}`)
        renderWithQueryClient(<Windowed />)
        expect(await screen.findByText("Registro não encontrado")).toBeTruthy()
    })

    it("campanha arquivada é só consulta", async () => {
        summary = { ...summary, status: "archived" }
        unlinked = [goblins([1])]
        fireEvent.click(await openWorld(<Windowed value={{ ...campaign, status: "archived" }} />))
        await screen.findByText("Taverneiro gordo.")
        expect(screen.queryByRole("button", { name: /Novo registro|Editar|Publicar|Excluir|Adicionar/ })).toBeNull()
    })

    it("o conflito ao salvar mantém o texto digitado", async () => {
        http.patch.mockRejectedValue(failure(409, "Esta entrada mudou."))
        fireEvent.click(await openWorld())
        fireEvent.click(await screen.findByRole("button", { name: "Editar" }))
        const title = (await screen.findByDisplayValue("Bartolomeu")) as HTMLInputElement
        fireEvent.change(title, { target: { value: "Bartolomeu, o Velho" } })
        fireEvent.click(screen.getByTestId("journal-entry-save"))
        await waitFor(() => expect(http.patch).toHaveBeenCalled())
        expect(await screen.findByDisplayValue("Bartolomeu, o Velho")).toBeTruthy()
    })
})

describe("fichas fora do mundo", () => {
    const match: WorldMatchDto = { id: ID(1), kind: "npc", title: "Goblin", excerpt: "Batedor.", revision: 3, linkable: true }

    it("com homônimo, pergunta antes: vincular usa o registro existente", async () => {
        unlinked = [goblins([1, 2], { matches: [match] })]
        matches = [match]
        http.post.mockResolvedValue(ok({ id: ID(1) }))
        await openWorld()
        fireEvent.click(await screen.findByRole("button", { name: /Fichas fora do mundo/ }))
        expect(screen.getByText("×2")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Adicionar Goblin ao mundo" }))
        fireEvent.click(await screen.findByRole("button", { name: "Vincular a Goblin" }))
        await waitFor(() => expect(http.post).toHaveBeenCalledWith("/campaigns/c1/world/links", { subject: { kind: "npc", id: ID(51) }, entry: { id: ID(1), revision: 3 } }, { headers: { "X-Operation": expect.any(String) } }))
        expect(await screen.findByTestId("world-record")).toBeTruthy()
    })

    it("homônimos de origens diferentes são linhas distintas, e a escolhida é a vinculada", async () => {
        const single = (n: number, createdAt: string, instanceNumber: number | null = null) => [{ id: ID(n), revision: 1, instanceNumber, portraitUrl: null, createdAt }]
        const player = { kind: "character" as const, name: "Lia", origin: null, originName: null, memberId: "m1", detail: "Bardo, nível 3" }
        unlinked = [
            goblins([], { name: "Izek", sheets: single(61, "2026-01-02T12:00:00.000Z", 1) }),
            goblins([], { name: "Izek", origin: "custom", originName: null, detail: "ND 3", sheets: single(62, "2026-01-03T12:00:00.000Z", 1) }),
            goblins([], { ...player, sheets: single(63, "2026-01-04T12:00:00.000Z") }),
            goblins([], { ...player, sheets: single(64, "2026-01-05T12:00:00.000Z") }),
        ]
        http.post.mockResolvedValue(ok({ id: ID(1) }))
        await openWorld()
        fireEvent.click(await screen.findByRole("button", { name: /Fichas fora do mundo/ }))
        expect(screen.getByRole("button", { name: /Adicionar Izek \(NPC do catálogo de monstros: Goblin · ND 1\/4/ })).toBeTruthy()
        // Mesmo dono, classe e nível: a data de criação ainda as separa.
        expect(screen.getByRole("button", { name: /Adicionar Lia \(Personagem de Ana · Bardo, nível 3 · criada em 04\/01\/26/ })).toBeTruthy()
        expect(screen.getByRole("button", { name: /Adicionar Lia .*criada em 05\/01\/26/ })).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: /Adicionar Izek \(NPC criado na campanha · ND 3 · nº 1/ }))
        await waitFor(() => expect(http.post).toHaveBeenCalledWith("/campaigns/c1/world/links", { subject: { kind: "npc", id: ID(62) }, entry: null }, expect.anything()))
    })

    describe("mesma categoria de origem, ND, número e minuto de criação", () => {
        const at = "2026-01-02T12:00:00.000Z"
        const twin = (n: number, over: Partial<WorldUnlinkedDto>) => goblins([], { name: "Izek", sheets: [{ id: ID(n), revision: 4, instanceNumber: 1, portraitUrl: null, createdAt: at }], ...over })
        const openList = async () => {
            renderWithQueryClient(
                <WindowProvider>
                    <Windowed />
                </WindowProvider>,
            )
            fireEvent.click(tab("Mundo"))
            fireEvent.click(await screen.findByRole("button", { name: /Fichas fora do mundo/ }))
        }

        it("a origem específica distingue as linhas, e a ficha pode ser conferida antes de vincular", async () => {
            unlinked = [twin(61, { originName: "Goblin" }), twin(62, { originName: "Kobold" })]
            const get = http.get.getMockImplementation()!
            http.get.mockImplementation(async (url: string, config?: unknown) =>
                url === `/campaigns/c1/npcs/${ID(62)}`
                    ? ok({ sourceKind: "monster", source: { _id: ID(62), name: "Izek", description: "Escamas vermelhas.", type: "humanoid", size: "S", alignment: "LE", armorClass: "12", hitPointsFormula: "2d6", challengeRating: "1/4", conditionImmunities: [], attributes: { strength: 7, dexterity: 15, constitution: 9, intelligence: 8, wisdom: 7, charisma: 8 } } })
                    : get(url, config),
            )
            http.post.mockResolvedValue(ok({ id: ID(1) }))
            await openList()
            expect(screen.getByRole("button", { name: /Adicionar Izek \(NPC do catálogo de monstros: Goblin · ND 1\/4 · nº 1/ })).toBeTruthy()

            fireEvent.click(screen.getByRole("button", { name: /Ver ficha de Izek \(NPC do catálogo de monstros: Kobold/ }))
            const dialog = await screen.findByTestId("world-sheet")
            expect(within(dialog).getByText(/monstros: Kobold · ND 1\/4 · nº 1/)).toBeTruthy()
            expect(await within(dialog).findByText(/Escamas vermelhas/)).toBeTruthy()
            expect(http.post).not.toHaveBeenCalled()
            fireEvent.click(within(dialog).getByRole("button", { name: "Fechar" }))
            await waitFor(() => expect(screen.queryByTestId("world-sheet")).toBeNull())

            fireEvent.click(screen.getByRole("button", { name: /Adicionar Izek \(NPC do catálogo de monstros: Kobold/ }))
            await waitFor(() => expect(http.post).toHaveBeenCalledWith("/campaigns/c1/world/links", { subject: { kind: "npc", id: ID(62) }, entry: null }, expect.anything()))
        })

        it("quando nem a origem distingue, o código da ficha entra na descrição", async () => {
            const lia = { kind: "character" as const, name: "Lia", origin: null, originName: null, memberId: "m1", detail: "Bardo, nível 3" }
            unlinked = [twin(61, { originName: null }), twin(62, { originName: null }), twin(63, lia), twin(64, lia)]
            await openList()
            const names = screen.getAllByRole("button", { name: /^Adicionar (Izek|Lia)/ }).map((button) => button.getAttribute("aria-label"))
            expect(new Set(names).size).toBe(4)
            expect(names[1]).toContain("origem excluída")
            expect(names[1]).toContain("ficha 00003E")
        })

        it("códigos curtos iguais dão lugar ao id inteiro, e a ficha escolhida é a vinculada", async () => {
            const [first, second] = ["65a1b2c3aaaaaaaaaa00003e", "65a1b2c3bbbbbbbbbb00003e"]
            unlinked = [first, second].map((id) => twin(0, { originName: null, sheets: [{ id, revision: 1, instanceNumber: 1, portraitUrl: null, createdAt: at }] }))
            http.post.mockResolvedValue(ok({ id: ID(1) }))
            await openList()
            const button = (id: string) => screen.getByRole("button", { name: new RegExp(`^Adicionar Izek .*ficha ${id.toUpperCase()}\\)`) })
            expect(button(first)).not.toBe(button(second))
            expect(screen.getByText(new RegExp(`ficha ${second.toUpperCase()}$`))).toBeTruthy()
            expect(screen.getByRole("button", { name: new RegExp(`^Ver ficha de Izek .*ficha ${second.toUpperCase()}\\)`) })).toBeTruthy()
            fireEvent.click(button(second))
            await waitFor(() => expect(http.post).toHaveBeenCalledWith("/campaigns/c1/world/links", { subject: { kind: "npc", id: second }, entry: null }, expect.anything()))
        })

        it("a ficha do personagem abre só para consulta", async () => {
            unlinked = [twin(63, { kind: "character", name: "Lia", origin: null, originName: null, memberId: "m1", detail: "Bardo, nível 3" })]
            const request = vi.fn(async (_url: string) => Response.json({ success: true, data: { _id: ID(63), name: "Lia", race: "Elfa", canEdit: true } }, { headers: { "X-Revision": "4" } }))
            vi.stubGlobal("fetch", request)
            try {
                await openList()
                fireEvent.click(screen.getByRole("button", { name: "Ver ficha de Lia" }))
                expect(await screen.findByText("Elfa (read-only)")).toBeTruthy()
                expect(request.mock.calls[0]![0]).toBe(`/api/campaigns/c1/characters/${ID(63)}`)
                expect(screen.getByText(/Somente leitura/)).toBeTruthy()
            } finally {
                vi.unstubAllGlobals()
            }
        })
    })

    it("sem homônimo cria direto; a ficha já ligada abre o registro", async () => {
        http.post.mockResolvedValue(ok({ id: ID(2) }))
        renderWithQueryClient(<Windowed />)
        fireEvent.click(tab("NPCs"))
        fireEvent.click(await screen.findByRole("button", { name: "Adicionar Goblin ao mundo" }))
        await waitFor(() => expect(http.post).toHaveBeenCalledWith("/campaigns/c1/world/links", { subject: { kind: "npc", id: ID(51) }, entry: null }, expect.anything()))
        expect(await screen.findByText("Guilda secreta.")).toBeTruthy()
        fireEvent.click(tab("NPCs"))
        fireEvent.click(screen.getByRole("button", { name: "Ver Bartolomeu no mundo" }))
        expect(await screen.findByText("Taverneiro gordo.")).toBeTruthy()
    })
})

describe("abrir na preparação pelo diário", () => {
    it("a mesa atende sem navegar; sem ninguém para atender, segue o link", () => {
        const asked = vi.fn((request: { recordId: string }) => request.recordId === ID(1))
        const stop = onOpenPreparation(asked)
        renderWithQueryClient(<JournalEntryCard entry={entry()} campaignId="c1" color="#fff" highlighted={false} />)
        const link = screen.getByRole("link", { name: "Abrir na preparação" })
        expect(link.getAttribute("href")).toBe(`/campanhas/c1/preparacao?area=mundo&registro=${ID(1)}`)
        expect(fireEvent.click(link)).toBe(false)
        expect(asked).toHaveBeenCalledTimes(1)
        stop()
    })

    it("o jogador não recebe o atalho", () => {
        renderWithQueryClient(<JournalEntryCard entry={entry({ master: undefined })} campaignId="c1" color="#fff" highlighted={false} />)
        expect(screen.queryByText("Abrir na preparação")).toBeNull()
    })
})
