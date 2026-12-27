/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import type { CastDto, CastEstimateDto, CastMemberDto, CastSheetDto } from "@/features/campaigns/cast/dto"
import { castStatus } from "@/features/campaigns/cast/view"
import { CastPage } from "@/features/campaigns/components/preparation/cast/CastPage"
import type { PreparationNavigation } from "@/features/campaigns/components/preparation/preparation-navigation"
import type { Campaign } from "@/features/campaigns/types"
import { parsePreparation, PREPARATION_START, preparationQuery } from "@/features/campaigns/world/links"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))

const ok = <T,>(data: T) => ({ data: { success: true, data } })
const refused = (status: number, error: string, code: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error, code } } })
const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign
const path = "/campaigns/c1/cast/s1"

const sheet = (n: number, over: Partial<CastSheetDto> = {}): CastSheetDto => ({ n, state: "ready", npcId: `n${n}`, name: `Goblin ${n}`, hp: { current: 7, max: 7, temp: 0 }, image: null, scenes: [], ...over })
const member = (name: string, over: Partial<CastMemberDto> = {}): CastMemberDto => ({
    id: name.toLowerCase(),
    revision: 2,
    name,
    places: [],
    listed: true,
    person: false,
    keep: false,
    count: 1,
    scripted: 1,
    entry: null,
    doubt: null,
    sheet: { choice: { kind: "catalog", id: "g" }, guidance: "", state: "idle", failure: null, rewriting: false, creature: "Goblin" },
    image: { kind: "none", chosen: false, assetId: null, prompt: "", state: "idle", failure: null, url: null, catalog: false },
    token: { name: null, side: null, hidden: true, size: 1 },
    control: { memberId: null, permissions: { read: false, edit: false, move: false } },
    hp: "average",
    sheets: [sheet(1, { state: "pending", npcId: null, hp: null })],
    trace: [],
    warnings: [],
    issues: [],
    fix: { available: false, tried: false },
    suggestion: [],
    review: false,
    spent: [],
    busy: false,
    ...over,
})
const LIFE = { kind: "life", field: "hitPointsFormula", label: null, written: 105, computed: 60 } as const
const tobias = () => member("Tobias", { person: true, sheet: { ...member("x").sheet, choice: null, creature: null }, doubt: { entries: [{ id: "e1", name: "Tobias, o ferreiro" }, { id: "e2", name: "Tobias, o guarda" }], creatures: [] } })

let dto: CastDto
let estimate: CastEstimateDto
let rejects: Error[]
const go = vi.fn()
const navigation = { go, location: PREPARATION_START } as unknown as PreparationNavigation
const sent = (end: string) => http.post.mock.calls.filter(([url]) => url === `${path}/${end}`).map(([, body, config]) => ({ body, seen: (config as { headers?: Record<string, string> } | undefined)?.headers?.["If-Match"] }))
const show = async () => {
    renderWithQueryClient(<CastPage campaign={campaign} navigation={navigation} sessionId="s1" title="Descida" />)
    await screen.findByText("Elenco da mesa")
}
const card = (name: string) => screen.getAllByTestId("cast-card").find((row) => within(row).queryByRole("button", { name: new RegExp(`^${name}`) }))!
const open = async (name: string) => {
    fireEvent.click(within(card(name)).getByRole("button", { name: new RegExp(`^${name}`) }))
    return screen.findByTestId("cast-detail")
}

beforeEach(() => {
    vi.clearAllMocks()
    rejects = []
    estimate = { participants: 2, sheets: 4, records: 1, writes: 1, fixes: 0, usd: 0.02, images: 0, generator: true }
    dto = {
        campaignId: "c1",
        sessionId: "s1",
        canEdit: true,
        ai: { available: true, reason: null },
        members: [tobias(), member("Mira", { person: true, sheet: { ...member("x").sheet, choice: { kind: "ai" }, creature: null } }), member("Goblin", { count: 3, scripted: 3, sheets: [1, 2, 3].map((n) => sheet(n, { hp: { current: n, max: 7, temp: 0 } })) })],
        scenes: [{ id: "c-1", name: "Portão", linked: true, open: true }, { id: "c-2", name: "Vila", linked: false, open: false }],
        players: [{ id: "m2", name: "Bruno" }],
        sources: {} as CastDto["sources"],
    }
    http.get.mockImplementation(async (url: string) => (url.endsWith("/distribution") ? Promise.reject(refused(502, "Indisponível.", "X")) : ok(dto)))
    http.post.mockImplementation(async (url: string) => {
        if (url.endsWith("/estimate")) return ok(estimate)
        if (rejects.length) throw rejects.shift()!
        return ok(url.endsWith("/place") ? { cast: dto, placed: 2, skipped: 1 } : dto)
    })
})

describe("elenco da mesa", () => {
    it("agrupa pelo que precisa de atenção e diz de onde vem a ficha e quem é cada um", async () => {
        await show()
        expect(within(screen.getByRole("region", { name: "Precisa de escolha" })).getByText("Tobias")).toBeTruthy()
        expect(within(screen.getByRole("region", { name: "Falta preparar" })).getByText("Mira")).toBeTruthy()
        const goblin = within(screen.getByRole("region", { name: "Prontos" }))
        expect(goblin.getByText("Catálogo: Goblin")).toBeTruthy()
        expect(goblin.getByText("Grupo de 3")).toBeTruthy()
        expect(goblin.getByText(/3 de 3 fichas prontas/)).toBeTruthy()
        expect(within(card("Mira")).getByText("Recorrente")).toBeTruthy()
    })
    it("explica a tela vazia, a falha e a perda de acesso", async () => {
        dto = { ...dto, members: [] }
        const first = renderWithQueryClient(<CastPage campaign={campaign} navigation={navigation} sessionId="s1" title={null} />)
        expect(await screen.findByText("Ninguém no roteiro ainda")).toBeTruthy()
        first.unmount()
        http.get.mockRejectedValue(refused(502, "Elenco indisponível. Tente novamente.", "X"))
        const second = renderWithQueryClient(<CastPage campaign={campaign} navigation={navigation} sessionId="s1" title={null} />)
        expect(await screen.findByText("Elenco indisponível. Tente novamente.")).toBeTruthy()
        second.unmount()
        http.get.mockRejectedValue(refused(404, "Não encontrada.", "NOT_FOUND"))
        renderWithQueryClient(<CastPage campaign={campaign} navigation={navigation} sessionId="s1" title={null} />)
        expect(await screen.findByText("Sessão não encontrada")).toBeTruthy()
    })
    it("campanha só de consulta não mostra ações", async () => {
        dto = { ...dto, canEdit: false }
        await show()
        for (const name of [/Preparar/, /Levar à cena/, /Escolher/]) expect(screen.queryByRole("button", { name })).toBeNull()
        expect(screen.queryAllByRole("checkbox")).toHaveLength(0)
    })
})

describe("preparar", () => {
    it("mostra o que vai ser feito e o custo antes, e deixa de fora quem precisa de escolha", async () => {
        await show()
        fireEvent.click(screen.getByRole("button", { name: "Preparar 1" }))
        const dialog = within(await screen.findByTestId("cast-prepare"))
        expect(await dialog.findByText(/4 fichas novas, 1 registro no mundo, 1 ficha escrita pela IA/)).toBeTruthy()
        expect(sent("prepare")).toHaveLength(0)
        fireEvent.click(dialog.getByRole("button", { name: "Preparar" }))
        await waitFor(() => expect(sent("prepare")).toEqual([{ body: { items: [{ id: "mira", revision: 2 }], images: "existing" }, seen: undefined }]))
        await waitFor(() => expect(screen.queryByTestId("cast-prepare")).toBeNull())
    })
    it("avisa quando o gerador de imagens está fora do ar, sem falar em cota", async () => {
        estimate = { ...estimate, images: 4, generator: false }
        await show()
        fireEvent.click(screen.getByRole("button", { name: "Preparar 1" }))
        const dialog = within(await screen.findByTestId("cast-prepare"))
        fireEvent.click(dialog.getByRole("radio", { name: "Gerar as que faltam" }))
        expect(await dialog.findByText(/A geração de imagens está fora do ar: as fichas ficam prontas sem elas/)).toBeTruthy()
        expect(document.body.textContent).not.toMatch(/[Cc]ota/)
    })
    it("mantém a janela aberta quando o elenco mudou em outra aba", async () => {
        rejects = [refused(409, "O elenco mudou em outra janela.", "REVISION_CONFLICT")]
        await show()
        fireEvent.click(screen.getByRole("button", { name: "Preparar 1" }))
        const dialog = within(await screen.findByTestId("cast-prepare"))
        await dialog.findByText(/4 fichas novas/)
        fireEvent.click(dialog.getByRole("button", { name: "Preparar" }))
        const { toast } = await import("sonner")
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith("O elenco mudou em outra janela."))
        expect(screen.getByTestId("cast-prepare")).toBeTruthy()
    })
    it("mostra o andamento, deixa parar e oferece tentar de novo", async () => {
        const base = member("x")
        dto = { ...dto, members: [member("Mira", { busy: true, sheet: { ...base.sheet, state: "running" } }), member("Vela", { sheet: { ...base.sheet, state: "failed", failure: "A IA devolveu uma ficha incompleta." } })] }
        await show()
        expect(within(card("Mira")).getByText("Preparando a ficha")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Parar Mira" }))
        await waitFor(() => expect(sent("mira/cancel")).toHaveLength(1))
        expect(within(card("Vela")).getByText("A IA devolveu uma ficha incompleta.")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Tentar de novo: Vela" }))
        expect(await screen.findByText("Preparar Vela")).toBeTruthy()
    })
})

describe("cada participante", () => {
    it("resolve o homônimo com a revisão que o mestre viu", async () => {
        await show()
        fireEvent.click(screen.getByRole("button", { name: "Escolher quem é Tobias" }))
        const detail = within(await screen.findByTestId("cast-detail"))
        fireEvent.click(detail.getByRole("radio", { name: /Tobias, o guarda/ }))
        await waitFor(() => expect(sent("tobias/update")).toEqual([{ body: { entry: "e2" }, seen: "2" }]))
    })
    it("mostra o PV de cada ficha e deixa criar de novo a que foi removida", async () => {
        dto.members[2]!.sheets[1] = sheet(2, { state: "gone", npcId: null, hp: null })
        await show()
        const detail = within(await open("Goblin"))
        expect(detail.getByText("PV 1 de 7")).toBeTruthy()
        expect(detail.getByText("PV 3 de 7")).toBeTruthy()
        fireEvent.click(detail.getByRole("button", { name: "Criar de novo" }))
        await waitFor(() => expect(sent("goblin/renew")).toEqual([{ body: { slot: 2 }, seen: "2" }]))
    })
    it("mostra os dois PV, deixa escolher um e só tenta corrigir de novo com um pedido (DND-181)", async () => {
        const ai = { ...member("x").sheet, choice: { kind: "ai" as const }, state: "ready" as const }
        dto = { ...dto, members: [member("Mira", { sheet: ai, sheets: [sheet(1, { hp: { current: 60, max: 60, temp: 0 } })], issues: [LIFE], fix: { available: false, tried: true } }), member("Goblin", { sheet: ai, sheets: [sheet(1)], review: true })] }
        await show()
        expect(within(screen.getByRole("region", { name: "Precisa de decisão" })).getAllByTestId("cast-card")).toHaveLength(1)
        expect(within(card("Goblin")).getByText("Revisão opcional")).toBeTruthy()
        const detail = within(await open("Mira"))
        fireEvent.click(detail.getByRole("button", { name: "Usar 105 PV" }))
        await waitFor(() => expect(sent("mira/life")).toEqual([{ body: { use: "written" }, seen: "2" }]))
        await waitFor(() => expect(detail.getByRole("button", { name: "Usar 60 PV" })).toHaveProperty("disabled", false))
        fireEvent.click(detail.getByRole("button", { name: "Usar 60 PV" }))
        await waitFor(() => expect(sent("mira/life")[1]).toEqual({ body: { use: "current" }, seen: "2" }))
        await waitFor(() => expect(detail.getByRole("button", { name: /Tentar corrigir de novo/ })).toHaveProperty("disabled", false))
        fireEvent.click(detail.getByRole("button", { name: /Tentar corrigir de novo/ }))
        expect(sent("prepare")).toHaveLength(0)
        const dialog = within(await screen.findByTestId("cast-prepare"))
        await dialog.findByText(/Custo estimado/)
        fireEvent.click(dialog.getByRole("button", { name: "Preparar" }))
        await waitFor(() => expect(sent("prepare")[0]?.body).toMatchObject({ items: [{ id: "mira", revision: 2 }], fix: true }))
    })
    it("mostra avisos, origem e a versão nova do que o mestre mudou", async () => {
        dto = { ...dto, members: [member("Mira", { review: true, sheets: [sheet(1)], sheet: { ...member("x").sheet, choice: { kind: "ai" }, state: "ready" }, warnings: ["O bônus de PV não é o da Constituição."], suggestion: ["armorClass"], trace: [{ field: "armorClass", label: null, origin: "catalog", sources: [] }, { field: "actions", label: "Arco", origin: "ai", sources: [] }] })] }
        await show()
        const detail = within(await open("Mira"))
        expect(detail.getByText("O bônus de PV não é o da Constituição.")).toBeTruthy()
        expect(within(detail.getByRole("list", { name: "Origem de cada parte" })).getByText(/Ação: Arco/)).toBeTruthy()
        fireEvent.click(detail.getByRole("button", { name: "Usar a versão nova" }))
        await waitFor(() => expect(sent("mira/suggestion")).toEqual([{ body: { accept: true }, seen: "2" }]))
    })
    it("mostra o consumo de cada etapa e separa o que não tem custo registrado", async () => {
        dto.members[2]!.spent = [{ stage: "sheet", attempt: 1, usd: 0.02, unknown: 0 }, { stage: "image", attempt: 1, usd: null, unknown: 1 }, { stage: "image", attempt: 2, usd: 0.05, unknown: 0 }]
        await show()
        const list = within(within(await open("Goblin")).getByRole("list", { name: "Consumo por etapa" }))
        expect(list.getByText(/Ficha: US\$\s0,02$/)).toBeTruthy()
        expect(list.getByText(/Imagem: US\$\s0,05 · 1 pedido sem custo registrado, que pode ter sido cobrado/)).toBeTruthy()
        expect(within(list.getByRole("list", { name: "Imagem, por tentativa" })).getByText(/1ª tentativa: 1 pedido sem custo registrado/)).toBeTruthy()
    })
    it("avisa quando não dá para ler o consumo e só oferece a imagem do catálogo que existe", async () => {
        dto.members[2]!.spent = null
        await show()
        const detail = within(await open("Goblin"))
        expect(detail.getByText(/Não foi possível ler o consumo/)).toBeTruthy()
        fireEvent.click(detail.getByRole("radio", { name: "Imagem" }))
        expect(detail.queryByRole("radio", { name: /Imagem do catálogo/ })).toBeNull()
    })
    it("avisa o que o jogador vai ler quando ganha a ficha", async () => {
        dto.members[2]!.control = { memberId: "m2", permissions: { read: true, edit: false, move: true } }
        await show()
        const detail = within(await open("Goblin"))
        fireEvent.click(detail.getByRole("radio", { name: "Permissões" }))
        expect(detail.getByText(/vai ler a ficha inteira/)).toBeTruthy()
    })
    it("valida a escala do token e guarda o nome que os jogadores veem", async () => {
        await show()
        const detail = within(await open("Goblin"))
        fireEvent.click(detail.getByRole("radio", { name: "Token" }))
        const side = detail.getByLabelText("Tamanho, em casas")
        fireEvent.change(side, { target: { value: "0" } })
        expect((detail.getByRole("button", { name: "Salvar token" }) as HTMLButtonElement).disabled).toBe(true)
        fireEvent.change(side, { target: { value: "0,5" } })
        fireEvent.change(detail.getByLabelText("Nome no token"), { target: { value: "Vulto" } })
        fireEvent.click(detail.getByRole("button", { name: "Salvar token" }))
        await waitFor(() => expect(sent("goblin/update")).toEqual([{ body: { token: { name: "Vulto", side: 0.5, hidden: true } }, seen: "2" }]))
    })
    it("ajusta só os escolhidos", async () => {
        await show()
        fireEvent.click(screen.getByRole("checkbox", { name: "Escolher Goblin" }))
        fireEvent.click(screen.getByRole("button", { name: "Ajustar…" }))
        const dialog = within(await screen.findByTestId("cast-adjust"))
        fireEvent.click(dialog.getByRole("radio", { name: "Visível" }))
        fireEvent.click(dialog.getByRole("button", { name: "Aplicar" }))
        await waitFor(() => expect(sent("goblin/update")).toEqual([{ body: { token: { name: null, side: null, hidden: false } }, seen: "2" }]))
        expect(sent("mira/update")).toHaveLength(0)
    })
})

describe("levar à cena", () => {
    it("conta quem já está nela, avisa da cena aberta e envia só quem tem ficha", async () => {
        dto.members[2]!.sheets[0] = sheet(1, { scenes: ["c-1"] })
        await show()
        fireEvent.click(screen.getByRole("button", { name: "Levar à cena…" }))
        const dialog = within(await screen.findByTestId("cast-place"))
        expect(dialog.getByText(/2 tokens entram/)).toBeTruthy()
        expect(dialog.getByText(/1 já está nela e é pulado/)).toBeTruthy()
        expect(dialog.getByText(/os tokens entram na hora/)).toBeTruthy()
        fireEvent.click(dialog.getByRole("button", { name: "Levar à cena" }))
        await waitFor(() => expect(sent("place")).toEqual([{ body: { sceneId: "c-1", live: true, items: [{ id: "goblin", revision: 2 }] }, seen: undefined }]))
    })
    it("confirma quem estava na tela ao abrir e, no conflito, volta ao elenco", async () => {
        const client = new QueryClient()
        render(<CastPage campaign={campaign} navigation={navigation} sessionId="s1" title="Descida" />, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
        await screen.findByText("Elenco da mesa")
        fireEvent.click(screen.getByRole("button", { name: "Levar à cena…" }))
        const dialog = within(await screen.findByTestId("cast-place"))
        dto = { ...dto, members: dto.members.map((row) => ({ ...row, revision: 9 })) }
        await act(() => client.invalidateQueries())
        rejects = [refused(409, "O elenco mudou em outra janela.", "REVISION_CONFLICT")]
        fireEvent.click(dialog.getByRole("button", { name: "Levar à cena" }))
        await waitFor(() => expect(screen.queryByTestId("cast-place")).toBeNull())
        expect(sent("place")).toEqual([{ body: { sceneId: "c-1", live: true, items: [{ id: "goblin", revision: 2 }] }, seen: undefined }])
    })
    it("se alguém saiu do roteiro, fecha e reabre só com quem ficou", async () => {
        const ruivo = member("Ruivo", { sheets: [sheet(1, { npcId: "r1" })] })
        dto = { ...dto, members: [...dto.members, ruivo] }
        await show()
        const confirm = async () => {
            fireEvent.click(screen.getByRole("button", { name: "Levar à cena…" }))
            fireEvent.click(within(await screen.findByTestId("cast-place")).getByRole("button", { name: "Levar à cena" }))
            await waitFor(() => expect(screen.queryByTestId("cast-place")).toBeNull())
        }
        dto = { ...dto, members: dto.members.filter((row) => row.id !== "ruivo") }
        rejects = [refused(409, "O elenco mudou em outra janela.", "REVISION_CONFLICT")]
        await confirm()
        await waitFor(() => expect(card("Ruivo")).toBeUndefined())
        await confirm()
        expect(sent("place").map(({ body }) => (body as { items: { id: string }[] }).items.map((item) => item.id))).toEqual([["goblin", "ruivo"], ["goblin"]])
    })
})

describe("situação e endereço", () => {
    it("lê a situação de cada um", () => {
        expect(castStatus(member("a", { busy: true }))).toBe("working")
        expect(castStatus(member("a", { listed: false }))).toBe("gone")
        expect(castStatus(tobias())).toBe("choice")
        expect(castStatus(member("a", { sheets: [sheet(1)], image: { ...member("x").image, state: "failed" } }))).toBe("failed")
        // Escrita pela IA ou com observações, a ficha está pronta. Só o conflito aberto pede o mestre.
        expect(castStatus(member("a", { sheets: [sheet(1)], review: true, warnings: ["Uma conta."] }))).toBe("ready")
        expect(castStatus(member("a", { sheets: [sheet(1)], issues: [LIFE] }))).toBe("decide")
        expect(castStatus(member("a", { sheets: [sheet(1)] }))).toBe("ready")
    })
    it("guarda o elenco aberto no endereço", () => {
        const query = "?area=sessoes&roteiro=00000000-0000-4000-8000-000000000001&elenco=mesa"
        const location = parsePreparation(new URLSearchParams(query))
        expect(location.cast).toBe(true)
        expect(parsePreparation(new URLSearchParams(preparationQuery(location))).cast).toBe(true)
    })
})
