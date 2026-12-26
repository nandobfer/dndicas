/** @vitest-environment happy-dom */
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { AxiosError } from "axios"
import { renderWithQueryClient } from "../test-utils"
import { CampaignCharacters } from "@/features/campaigns/components/preparation/CampaignCharacters"
import { characterOptionsOf, type CharacterOptions } from "@/features/campaigns/character-options"
import type { PregenDraftDto, PregenDraftsDto } from "@/features/campaigns/pregens/dto"
import type { Campaign, CampaignMember } from "@/features/campaigns/types"

type Row = Record<string, unknown> & { _id: string; name: string }
const server = vi.hoisted(() => ({
    pregens: [] as Row[],
    characters: [] as Row[],
    drafts: null as unknown,
    failing: false,
    patch: vi.fn(),
    post: vi.fn(),
}))
const signal = vi.hoisted(() => ({ start: vi.fn(), ok: vi.fn(), error: vi.fn() }))
vi.mock("@nandobfer/integracoes/telemetria/react", async (original) => ({
    ...(await original<object>()),
    useTelemetry: () => ({ start: signal.start }),
}))
vi.mock("@/lib/api", async (original) => ({
    ...(await original<typeof import("@/lib/api")>()),
    api: {
        get: async (url: string) => {
            if (server.failing) throw new Error("fora do ar")
            return { data: { success: true, data: structuredClone(url.endsWith("/pregens") ? server.pregens : url.endsWith("/pregen-drafts") ? server.drafts : server.characters) } }
        },
        patch: server.patch,
        post: server.post,
    },
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/campanhas" }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ can: () => false }) }))
vi.mock("@/features/campaigns/components/media/ImageSourcePicker", () => ({ ImageSourcePicker: () => null }))
vi.mock("@/features/character-sheets/components/assisted-sheet-creation-modal", () => ({
    AssistedSheetCreationModal: ({ save, onCreated }: { save: (data: object) => Promise<object>; onCreated: (sheet: object) => void }) => (
        <button onClick={() => void save({ name: "Novo" }).then(onCreated)}>Concluir assistente</button>
    ),
}))
vi.mock("@/features/character-sheets/components/sheet-form", () => ({
    SheetForm: ({ sheet, editMode }: { sheet: Row; editMode?: string }) => (
        <p>
            Ficha de {sheet.name} {editMode === "read-only" ? "(leitura)" : "(edição)"}
        </p>
    ),
}))

const master: CampaignMember = { id: "m", userId: "um", role: "owner", name: "Mestre Téo", primaryColor: "#ffffff", avatarUrl: null },
    ana: CampaignMember = { ...master, id: "a", userId: "ua", role: "player", name: "Ana" },
    bia: CampaignMember = { ...master, id: "b", userId: "ub", role: "player", name: "Bia" }
const campaign = (me: CampaignMember, options: Partial<CharacterOptions> = {}, extra: Partial<Campaign> = {}): Campaign => ({
    id: "c",
    me,
    members: [master, ana, bia],
    name: "Ilha",
    ownerName: "Mestre Téo",
    system: "dnd",
    description: "",
    accessVersion: 1,
    status: "active",
    updatedAt: "",
    coverUrl: null,
    characterOptions: characterOptionsOf(options),
    ...extra,
})
const hero = (name: string, extra: object = {}): Row => ({ _id: `p-${name}`, name, class: "Guerreiro", race: "Humano", level: 3, revision: 2, available: true, claimedBy: null, resumes: false, canEdit: true, ...extra })
const copy = (name: string, member = "a"): Row => ({ _id: `c-${name}`, name, level: 3, revision: 1, memberId: member, pregenId: `p-${name}`, canEdit: true })
const PARTS = ["sheet", "story", "guide", "portrait"] as const
const parts = (over: Partial<Record<(typeof PARTS)[number], object>> = {}) =>
    Object.fromEntries(PARTS.map((part) => [part, { state: "ready", failure: null, code: null, problems: [], edited: false, stale: false, ...over[part] }])) as unknown as PregenDraftDto["parts"]
const draft = (name: string, extra: Partial<PregenDraftDto> = {}): PregenDraftDto => ({
    id: `d-${name}`,
    revision: 4,
    batchId: "lote",
    pregenId: `p-${name}`,
    sheetRevision: 2,
    name,
    summary: "Humano · Guerreiro · Nível 3",
    photo: null,
    approved: false,
    busy: false,
    parts: parts(),
    blocks: [],
    warnings: [],
    portraitMissing: false,
    exposure: false,
    ready: true,
    locked: false,
    stats: null,
    spent: { usd: 0.05, unknown: 0, calls: 3 },
    ...extra,
})
const made = (drafts: PregenDraftDto[] = [], extra: Partial<PregenDraftsDto> = {}): PregenDraftsDto => ({ canEdit: true, ai: { available: true, reason: null }, images: true, defaults: { count: 2, level: 3 }, batches: [], drafts, balance: null, ...extra })
type Reply = { status?: number; body: object } | Error
let writes: { url: string; method: string; body: Record<string, unknown>; headers: Record<string, string> }[]
let reply: (write: (typeof writes)[number]) => Reply
/** A escolha que dá certo: o servidor ocupa a vaga, cria a ficha e solta a que voltou na troca. */
function claims({ body }: (typeof writes)[number]): Reply {
    const pregen = server.pregens.find((p) => p._id === body.pregenId)!
    pregen.claimedBy = "a"
    if (body.replaces) {
        const old = server.characters.find((c) => c._id === body.replaces)!
        server.pregens.find((p) => p._id === old.pregenId)!.claimedBy = null
        server.characters = []
    }
    server.characters.push(copy(pregen.name))
    return { body: { data: copy(pregen.name) } }
}
beforeEach(() => {
    vi.clearAllMocks()
    writes = []
    server.failing = false
    server.drafts = made()
    server.post.mockImplementation(async (url: string) => ({ data: { success: true, data: url.endsWith("/estimate") ? { characters: 2, images: 2, uses: ["Capítulos e cenas"], usd: 0.12, generator: true } : server.drafts } }))
    server.characters = []
    server.pregens = ["Kael", "Lia", "Doran"].map((name) => hero(name))
    server.patch.mockResolvedValue({ data: { success: true, data: {} } })
    signal.start.mockImplementation(() => ({ ok: signal.ok, error: signal.error }))
    reply = claims
    vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string, init?: RequestInit) => {
            if (!init?.method || init.method === "GET") {
                const row = [...server.pregens, ...server.characters].find((r) => url.includes(r._id))
                return Response.json({ data: row }, { status: row ? 200 : 404, headers: { "X-Revision": "2" } })
            }
            const write = { url, method: init.method, body: init.body ? JSON.parse(init.body as string) : {}, headers: init.headers instanceof Headers ? { "If-Match": init.headers.get("If-Match") ?? "" } : (init.headers as Record<string, string>) }
            writes.push(write)
            const answer = reply(write)
            if (answer instanceof Error) throw answer
            return Response.json(answer.body, { status: answer.status ?? 200, headers: { "X-Revision": "2" } })
        }),
    )
})
afterEach(() => vi.unstubAllGlobals())

const offer = () => screen.findByRole("region", { name: "Personagens preparados pelo mestre" })
const bank = () => screen.findByRole("region", { name: "Banco de personagens preparados" })
const item = (root: HTMLElement, name: string) => within(root).findByRole("listitem", { name })
const press = (name: string, root: HTMLElement = document.body) => fireEvent.click(within(root).getByRole("button", { name }))
const dialog = (name: string) => screen.findByRole("alertdialog", { name })

describe("jogador", () => {
    it("compara as fichas, com os livres primeiro e quem escolheu os outros", async () => {
        server.pregens[0].claimedBy = "b"
        renderWithQueryClient(<CampaignCharacters campaign={campaign(ana)} active />)
        const list = await offer()
        expect(within(list).getByText("2 de 3 disponíveis")).toBeInTheDocument()
        expect(within(list).getAllByRole("listitem").map((li) => li.getAttribute("aria-label"))).toEqual(["Lia", "Doran", "Kael"])
        const taken = await item(list, "Kael")
        expect(within(taken).getByText("Escolhido por Bia")).toBeInTheDocument()
        expect(within(taken).queryByRole("button", { name: "Escolher Kael" })).toBeNull()
        press("Ver ficha de Lia", list)
        expect(await screen.findByText("Ficha de Lia (leitura)")).toBeInTheDocument()
        // Dá para escolher de dentro da ficha.
        press("Escolher Lia", screen.getByRole("dialog"))
        expect(await dialog("Escolher Lia?")).toBeInTheDocument()
        expect(writes).toEqual([])
    })
    it("confirma, recebe a própria ficha aberta e mede a espera uma vez", async () => {
        renderWithQueryClient(<CampaignCharacters campaign={campaign(ana)} active />)
        press("Escolher Kael", await offer())
        press("Escolher", await dialog("Escolher Kael?"))
        expect(await screen.findByText("Ficha de Kael (edição)")).toBeInTheDocument()
        expect(writes).toMatchObject([{ url: "/api/campaigns/c/characters", method: "POST", body: { pregenId: "p-Kael", operation: expect.any(String) } }])
        expect(writes[0].body).not.toHaveProperty("replaces")
        expect(signal.start.mock.calls).toEqual([["campaigns.pregen.claim"]])
        await waitFor(() => expect(signal.ok).toHaveBeenCalledTimes(1))
        expect(signal.error).not.toHaveBeenCalled()
    })
    it("no conflito, avisa, mostra a lista em dia e leva o foco para ela", async () => {
        renderWithQueryClient(<CampaignCharacters campaign={campaign(ana)} active />)
        const list = await offer()
        press("Escolher Kael", list)
        reply = () => {
            server.pregens[0].claimedBy = "b"
            return { status: 409, body: { error: "Kael acabou de ser escolhido. Escolha outro personagem.", code: "PREGEN_TAKEN" } }
        }
        press("Escolher", await dialog("Escolher Kael?"))
        expect(await within(list).findByRole("alert")).toHaveTextContent("Kael acabou de ser escolhido. Escolha outro personagem.")
        expect(screen.queryByRole("alertdialog")).toBeNull()
        expect(within(await item(list, "Kael")).getByText("Escolhido por Bia")).toBeInTheDocument()
        expect(within(list).getByText("2 de 3 disponíveis")).toBeInTheDocument()
        await waitFor(() => expect(list).toHaveFocus())
        expect(signal.error.mock.calls).toEqual([["conflict"]])
        reply = claims
        press("Escolher Lia", list)
        press("Escolher", await dialog("Escolher Lia?"))
        expect(await screen.findByText("Ficha de Lia (edição)")).toBeInTheDocument()
    })
    it("numa falha de rede, tentar de novo repete o mesmo pedido", async () => {
        renderWithQueryClient(<CampaignCharacters campaign={campaign(ana)} active />)
        press("Escolher Kael", await offer())
        // A escolha valeu no servidor, mas a resposta se perdeu.
        reply = (write) => {
            claims(write)
            return new TypeError("rede")
        }
        const window = await dialog("Escolher Kael?")
        press("Escolher", window)
        expect(await within(window).findByRole("alert")).toHaveTextContent("tente de novo")
        reply = () => ({ body: { data: copy("Kael") } })
        const again = within(window).getByRole("button", { name: "Tentar de novo" })
        await waitFor(() => expect(again).toBeEnabled())
        fireEvent.click(again)
        expect(await screen.findByText("Ficha de Kael (edição)")).toBeInTheDocument()
        expect(writes).toHaveLength(2)
        expect(writes[1].body).toEqual(writes[0].body)
        // Uma escolha, uma medição: a resposta perdida não vira falha.
        await waitFor(() => expect(signal.ok).toHaveBeenCalledTimes(1))
        expect(signal.start).toHaveBeenCalledTimes(1)
        expect(signal.error).not.toHaveBeenCalled()
    })
    it("quem desiste depois de falhas conta uma falha de rede, e a escolha seguinte é outra medição", async () => {
        renderWithQueryClient(<CampaignCharacters campaign={campaign(ana)} active />)
        const list = await offer()
        press("Escolher Kael", list)
        const window = await dialog("Escolher Kael?")
        reply = () => new TypeError("rede")
        for (const [i, name] of ["Escolher", "Tentar de novo"].entries()) {
            const button = within(window).getByRole("button", { name })
            await waitFor(() => expect(button).toBeEnabled())
            fireEvent.click(button)
            await waitFor(() => expect(writes).toHaveLength(i + 1))
            await within(window).findByRole("alert")
        }
        expect(signal.error).not.toHaveBeenCalled()
        press("Voltar", window)
        expect(signal.error.mock.calls).toEqual([["network"]])
        reply = () => ({ status: 409, body: { error: "O mestre acabou de mudar este personagem.", code: "PREGEN_CHANGED" } })
        press("Escolher Lia", list)
        press("Escolher", await dialog("Escolher Lia?"))
        await waitFor(() => expect(signal.error.mock.calls).toEqual([["network"], ["validation"]]))
        expect(signal.start).toHaveBeenCalledTimes(2)
    })
    it("troca devolvendo o atual no mesmo pedido", async () => {
        server.pregens[0].claimedBy = "a"
        server.characters = [copy("Kael")]
        renderWithQueryClient(<CampaignCharacters campaign={campaign(ana)} active />)
        const list = await offer()
        press("Trocar para Lia", await item(list, "Lia"))
        press("Trocar", await dialog("Trocar Kael por Lia?"))
        expect(await screen.findByText("Ficha de Lia (edição)")).toBeInTheDocument()
        expect(writes).toMatchObject([{ body: { pregenId: "p-Lia", replaces: "c-Kael" } }])
    })
    it("devolve depois de confirmar", async () => {
        server.pregens[0].claimedBy = "a"
        server.characters = [copy("Kael")]
        renderWithQueryClient(<CampaignCharacters campaign={campaign(ana)} active />)
        press("Devolver Kael", await offer())
        const window = await screen.findByRole("dialog", { name: "Devolver Kael?" })
        reply = () => {
            server.pregens[0].claimedBy = null
            server.characters = []
            return { body: { data: null } }
        }
        press("Devolver", window)
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
        expect(writes).toMatchObject([{ method: "DELETE", url: "/api/campaigns/c/characters/c-Kael" }])
        expect(within(await offer()).getByRole("button", { name: "Escolher Kael" })).toBeInTheDocument()
    })
    it("sem a opção de troca, quem já escolheu não troca nem devolve", async () => {
        server.pregens[0].claimedBy = "a"
        server.characters = [copy("Kael")]
        renderWithQueryClient(<CampaignCharacters campaign={campaign(ana, { swap: false })} active />)
        const list = await offer()
        expect(await within(list).findByText(/fale com o mestre/)).toBeInTheDocument()
        expect(within(list).queryByRole("button", { name: /Trocar|Devolver|Escolher/ })).toBeNull()
        expect(screen.queryByRole("button", { name: /Excluir|Remover/ })).toBeNull()
    })
    it("só oferece as modalidades que o mestre deixou", async () => {
        const view = renderWithQueryClient(<CampaignCharacters campaign={campaign(ana, { create: false, link: false })} active />)
        expect(await offer()).toBeInTheDocument()
        expect(screen.queryByRole("button", { name: "Adicionar personagem" })).toBeNull()
        expect(screen.queryByRole("button", { name: "Criar o primeiro personagem" })).toBeNull()
        view.rerender(<CampaignCharacters campaign={campaign(ana, { pregens: false })} active />)
        expect(screen.queryByRole("region", { name: "Personagens preparados pelo mestre" })).toBeNull()
        expect(screen.getByRole("button", { name: "Criar o primeiro personagem" })).toBeInTheDocument()
        view.rerender(<CampaignCharacters campaign={campaign(ana, { create: false, link: false, pregens: false })} active />)
        expect(screen.getByText(/ainda não abriu a entrada/)).toBeInTheDocument()
    })
    it("não vê o bloco enquanto o mestre não oferece ninguém", async () => {
        server.pregens = []
        renderWithQueryClient(<CampaignCharacters campaign={campaign(ana)} active />)
        expect(await screen.findByText("Nenhum personagem vinculado.")).toBeInTheDocument()
        expect(screen.queryByRole("region", { name: "Personagens preparados pelo mestre" })).toBeNull()
    })
    it("explica a falha ao carregar e deixa tentar de novo", async () => {
        server.failing = true
        renderWithQueryClient(<CampaignCharacters campaign={campaign(ana)} active />)
        const alert = (await screen.findByText("Não foi possível carregar os personagens preparados.")).closest<HTMLElement>("[role=alert]") ?? document.body
        server.failing = false
        fireEvent.click(within(alert).getAllByRole("button", { name: /Tentar/ })[0])
        expect(await offer()).toBeInTheDocument()
    })
    it("se a atualização falhar com a lista na tela, avisa, segura a escolha e deixa tentar de novo", async () => {
        const client = new QueryClient()
        renderWithQueryClient(
            <QueryClientProvider client={client}>
                <CampaignCharacters campaign={campaign(ana)} active />
            </QueryClientProvider>,
        )
        const list = await offer()
        server.pregens[0].claimedBy = "b"
        server.failing = true
        void client.refetchQueries({ queryKey: ["campaigns", "ua", "c", "pregens"] })
        const alert = await within(list).findByRole("alert")
        expect(alert).toHaveTextContent("Não foi possível atualizar a disponibilidade.")
        expect(within(list).getAllByText("Livre na última atualização")).toHaveLength(3)
        expect(within(list).queryByRole("button", { name: /^Escolher/ })).toBeNull()
        expect(within(list).getByRole("button", { name: "Ver ficha de Kael" })).toBeEnabled()
        server.failing = false
        const again = within(alert).getByRole("button", { name: "Tentar de novo" })
        await waitFor(() => expect(again).toBeEnabled())
        fireEvent.click(again)
        expect(await within(list).findByText("Escolhido por Bia")).toBeInTheDocument()
        expect(within(list).queryByRole("alert")).toBeNull()
        expect(within(list).getByRole("button", { name: "Escolher Lia" })).toBeInTheDocument()
    })
    it("com a confirmação aberta, a lista desatualizada segura a escolha até atualizar, mas não o reenvio", async () => {
        const client = new QueryClient()
        renderWithQueryClient(
            <QueryClientProvider client={client}>
                <CampaignCharacters campaign={campaign(ana)} active />
            </QueryClientProvider>,
        )
        press("Escolher Kael", await offer())
        const window = await dialog("Escolher Kael?")
        const confirm = within(window).getByRole("button", { name: "Escolher" })
        server.failing = true
        void client.refetchQueries({ queryKey: ["campaigns", "ua", "c", "pregens"] })
        const update = await within(window).findByRole("button", { name: "Atualizar lista" })
        expect(within(window).getByRole("alert")).toHaveTextContent("Não foi possível atualizar a disponibilidade.")
        expect(confirm).toBeDisabled()
        fireEvent.click(confirm)
        expect(writes).toEqual([])
        server.failing = false
        await waitFor(() => expect(update).toBeEnabled())
        fireEvent.click(update)
        await waitFor(() => expect(confirm).toBeEnabled())
        expect(within(window).queryByRole("alert")).toBeNull()
        // A escolha vale, a resposta se perde e a lista também não atualiza: o mesmo pedido ainda pode ser repetido.
        reply = (write) => {
            claims(write)
            server.failing = true
            return new TypeError("rede")
        }
        fireEvent.click(confirm)
        const again = await within(window).findByRole("button", { name: "Tentar de novo" })
        await waitFor(() => expect(again).toBeEnabled())
        expect(within(window).queryByRole("button", { name: "Atualizar lista" })).toBeNull()
        server.failing = false
        reply = () => ({ body: { data: copy("Kael") } })
        fireEvent.click(again)
        expect(await screen.findByText("Ficha de Kael (edição)")).toBeInTheDocument()
        expect(writes).toHaveLength(2)
        expect(writes[1].body).toEqual(writes[0].body)
    })
    it("com a confirmação aberta, atualizar a lista mostra que outra pessoa ficou com ele", async () => {
        const client = new QueryClient()
        renderWithQueryClient(
            <QueryClientProvider client={client}>
                <CampaignCharacters campaign={campaign(ana)} active />
            </QueryClientProvider>,
        )
        press("Escolher Kael", await offer())
        const window = await dialog("Escolher Kael?")
        server.pregens[0].claimedBy = "b"
        server.failing = true
        void client.refetchQueries({ queryKey: ["campaigns", "ua", "c", "pregens"] })
        const update = await within(window).findByRole("button", { name: "Atualizar lista" })
        server.failing = false
        await waitFor(() => expect(update).toBeEnabled())
        fireEvent.click(update)
        await waitFor(() => expect(within(window).getByRole("alert")).toHaveTextContent("Kael acabou de ser escolhido."))
        expect(within(window).getByRole("button", { name: "Escolher" })).toBeDisabled()
        expect(writes).toEqual([])
    })
    it("campanha arquivada só deixa consultar", async () => {
        renderWithQueryClient(<CampaignCharacters campaign={campaign(ana, {}, { status: "archived" })} active />)
        const list = await offer()
        expect(within(list).getByRole("button", { name: "Ver ficha de Kael" })).toBeInTheDocument()
        expect(within(list).queryByRole("button", { name: /Escolher/ })).toBeNull()
    })
})

describe("mestre", () => {
    it("vê o estado de cada personagem e disponibiliza um rascunho", async () => {
        server.pregens = [hero("Kael", { claimedBy: "b", characterId: "c-Kael" }), hero("Lia"), hero("Doran", { available: false })]
        server.characters = [copy("Kael", "b")]
        reply = () => ({ body: { data: {} } })
        renderWithQueryClient(<CampaignCharacters campaign={campaign(master)} active />)
        const list = await bank()
        const [kael, lia, doran] = await Promise.all(["Kael", "Lia", "Doran"].map((name) => item(list, name)))
        expect(within(kael).getByText("Escolhido por Bia")).toBeInTheDocument()
        expect(within(lia).getByText("Disponível")).toBeInTheDocument()
        expect(within(doran).getByText("Rascunho")).toBeInTheDocument()
        expect(within(list).getByText(/veem a ficha inteira/)).toBeInTheDocument()
        // Quem está com alguém precisa ser liberado antes de sair do banco.
        expect(within(kael).queryByRole("button", { name: "Remover Kael do banco" })).toBeNull()
        fireEvent.click(within(doran).getByRole("checkbox"))
        await waitFor(() => expect(writes).toMatchObject([{ url: "/api/campaigns/c/pregens/p-Doran/available", method: "PATCH", body: { available: true }, headers: { "If-Match": "2" } }]))
    })
    it("imagem “Só mestre” pede confirmação antes de aparecer", async () => {
        server.pregens = [hero("Doran", { available: false })]
        reply = ({ headers }) => (headers["X-Confirm-Exposure"] ? { body: { data: {} } } : { status: 409, body: { error: "A imagem de Doran é “Só mestre”.", code: "MASTER_ONLY" } })
        renderWithQueryClient(<CampaignCharacters campaign={campaign(master)} active />)
        const box = within(await item(await bank(), "Doran")).getByRole("checkbox")
        fireEvent.click(box)
        press("Voltar", await dialog("Mostrar esta imagem aos jogadores?"))
        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
        expect(writes).toHaveLength(1)
        await waitFor(() => expect(box).toBeEnabled())
        fireEvent.click(box)
        press("Mostrar aos jogadores", await dialog("Mostrar esta imagem aos jogadores?"))
        await waitFor(() => expect(writes).toHaveLength(3))
        expect(writes[2].headers).toMatchObject({ "X-Confirm-Exposure": "true" })
    })
    it("libera a vaga de quem escolheu e remove do banco com confirmação", async () => {
        server.pregens = [hero("Kael", { claimedBy: "b", characterId: "c-Kael" }), hero("Lia")]
        server.characters = [copy("Kael", "b")]
        reply = () => ({ body: { data: null } })
        renderWithQueryClient(<CampaignCharacters campaign={campaign(master)} active />)
        const list = await bank(),
            free = within(await item(list, "Kael")).getByRole("button", { name: "Liberar a vaga de Kael" })
        await waitFor(() => expect(free).toBeEnabled())
        fireEvent.click(free)
        const window = await screen.findByRole("dialog", { name: "Liberar a vaga de Kael?" })
        expect(within(window).getByText(/A ficha de Bia fica guardada/)).toBeInTheDocument()
        press("Liberar vaga", window)
        await waitFor(() => expect(writes).toMatchObject([{ method: "DELETE", url: "/api/campaigns/c/characters/c-Kael" }]))
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
        press("Remover Lia do banco")
        press("Remover do banco", await dialog("Remover Lia do banco?"))
        await waitFor(() => expect(writes[1]).toMatchObject({ method: "DELETE", url: "/api/campaigns/c/pregens/p-Lia" }))
    })
    it("cria pelo assistente como rascunho e abre a ficha", async () => {
        server.pregens = []
        renderWithQueryClient(<CampaignCharacters campaign={campaign(master)} active />)
        press("Preparar o primeiro", await screen.findByText("Nenhum personagem preparado.").then(bank))
        reply = () => {
            server.pregens.push(hero("Novo", { available: false }))
            return { body: { data: { _id: "p-Novo" } } }
        }
        fireEvent.click(await screen.findByRole("button", { name: "Concluir assistente" }))
        expect(await screen.findByText("Ficha de Novo (edição)")).toBeInTheDocument()
        expect(screen.getByText(/em rascunho: só você vê/)).toBeInTheDocument()
        expect(writes).toMatchObject([{ url: "/api/campaigns/c/pregens", body: { name: "Novo", operation: expect.any(String) } }])
    })
    it("configura o que os jogadores podem fazer, sem perder as próprias ações", async () => {
        renderWithQueryClient(<CampaignCharacters campaign={campaign(master, { create: false, link: false })} active />)
        const options = await screen.findByRole("group", { name: "O que os jogadores podem fazer" })
        const box = (name: string) => within(options).getByRole("checkbox", { name })
        expect(box("Criar um personagem")).not.toBeChecked()
        expect(box("Escolher um personagem preparado")).toBeChecked()
        expect(screen.getByRole("button", { name: "Adicionar personagem" })).toBeInTheDocument()
        fireEvent.click(box("Escolher um personagem preparado"))
        await waitFor(() => expect(server.patch).toHaveBeenCalledWith("/campaigns/c", { characterOptions: { pregens: false } }))
    })
})

describe("mestre, com IA", () => {
    const review = () => screen.findByRole("region", { name: "Personagens em revisão" })
    const card = async (name: string) => within(within(await review()).getByRole("list", { name: "Personagens" })).getByRole("listitem", { name })
    const posts = (path: string) => server.post.mock.calls.filter(([url]) => String(url).endsWith(path))
    const choose = async (trigger: HTMLElement, name: string) => {
        await waitFor(() => expect(trigger).toBeEnabled())
        fireEvent.keyDown(trigger, { key: "Enter" })
        const option = await screen.findByRole("menuitem", { name })
        await waitFor(() => expect(option).not.toHaveAttribute("aria-disabled", "true"))
        fireEvent.click(option)
    }
    const request = async () => {
        await choose(within(await bank()).getByRole("button", { name: "Adicionar ao banco" }), "Criar com IA")
        return screen.findByRole("dialog", { name: "Criar personagens com IA" })
    }
    it("o banco vazio também oferece criar com IA", async () => {
        server.pregens = []
        renderWithQueryClient(<CampaignCharacters campaign={campaign(master)} active />)
        fireEvent.click(await within(await bank()).findByRole("button", { name: "Criar com IA" }))
        expect(await screen.findByRole("dialog", { name: "Criar personagens com IA" })).toBeInTheDocument()
    })

    it("mostra o custo e o que a IA vai usar antes de gastar, e repetir depois de uma queda não cria outro grupo", async () => {
        renderWithQueryClient(<CampaignCharacters campaign={campaign(master)} active />)
        const window = await request()
        expect(within(window).getByLabelText("Quantos personagens")).toHaveValue(2)
        expect(within(window).getByLabelText("Nível")).toHaveValue(3)
        expect(await within(window).findByText(/Custo estimado dos textos/)).toBeInTheDocument()
        expect(within(window).getByText("A IA vai usar: Capítulos e cenas.")).toBeInTheDocument()
        expect(posts("/generate")).toEqual([])
        fireEvent.change(within(window).getByLabelText("Ideia para o grupo (opcional)"), { target: { value: "Marinheiros." } })
        fireEvent.change(within(window).getByLabelText("Personagem 2"), { target: { value: "Uma maga." } })
        server.post.mockRejectedValueOnce(new Error("rede"))
        const start = within(window).getByRole("button", { name: "Criar 2 personagens" })
        fireEvent.click(start)
        await waitFor(() => expect(posts("/generate")).toHaveLength(1))
        await waitFor(() => expect(start).toBeEnabled())
        server.drafts = made([], { batches: [{ id: "lote", revision: 1, count: 2, level: 3, state: "running", failure: null, createdAt: "", spent: null }] })
        fireEvent.click(start)
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
        const [first, second] = posts("/generate").map(([, body]) => body)
        expect(first).toEqual({ operation: expect.any(String), count: 2, level: 3, idea: "Marinheiros.", ideas: ["", "Uma maga."], portraits: true })
        expect(second).toEqual(first)
        expect(within(await review()).getByText("Montando o grupo: 2 personagens de nível 3.", { exact: false })).toBeInTheDocument()
    })
    it("explica quando a IA está indisponível, e a campanha arquivada só consulta", async () => {
        server.drafts = made([], { ai: { available: false, reason: "O agente está fora." }, images: false })
        const view = renderWithQueryClient(<CampaignCharacters campaign={campaign(master)} active />)
        const window = await request()
        expect(within(window).getByRole("alert")).toHaveTextContent("O agente está fora.")
        expect(within(window).getByRole("checkbox", { name: "Gerar os retratos" })).toBeDisabled()
        expect(within(window).getByRole("button", { name: "Criar 2 personagens" })).toBeDisabled()
        view.unmount()
        server.drafts = made([draft("Lia")], { canEdit: false })
        renderWithQueryClient(<CampaignCharacters campaign={campaign(master, {}, { status: "archived" })} active />)
        expect(within(await card("Lia")).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Abrir a ficha de Lia"])
    })
    it("separa o que está em revisão do banco e diz o que falta em cada um", async () => {
        server.pregens = [hero("Kael", { available: false, review: true }), hero("Lia", { available: false, review: true }), hero("Doran")]
        server.drafts = made(
            [
                draft("Kael", { ready: false, blocks: ["Falta o equipamento inicial."], warnings: ["Confira a proficiência."], parts: parts({ sheet: { edited: true } }) }),
                draft("Lia", { ready: false, portraitMissing: true, parts: parts({ portrait: { state: "failed", failure: "O retrato não foi criado." } }) }),
            ],
            { balance: { rows: [{ id: "p-Kael", name: "Kael", role: "defender", stats: { level: 3, hp: 28, armor: 16, attack: 5, damage: 7.5, skills: [] } }], notes: ["Ninguém tem a função de suporte."] } },
        )
        renderWithQueryClient(<CampaignCharacters campaign={campaign(master)} active />)
        const kael = await card("Kael")
        expect(within(kael).getByText("Falta o equipamento inicial.")).toBeInTheDocument()
        expect(within(kael).getByText("Confira a proficiência.")).toBeInTheDocument()
        expect(within(kael).getByText(/você mudou/)).toBeInTheDocument()
        expect(within(kael).getByRole("button", { name: "Aprovar e disponibilizar Kael" })).toBeDisabled()
        expect(within(await review()).getByText("Ninguém tem a função de suporte.")).toBeInTheDocument()
        // Só o que já passou pela revisão tem o interruptor de disponibilizar.
        expect(within(await bank()).getAllByRole("checkbox", { name: /Disponível|Disponibilizar/ })).toHaveLength(1)
        const lia = await card("Lia")
        expect(within(lia).getByText("O retrato não foi criado.")).toBeInTheDocument()
        server.post.mockResolvedValueOnce({ data: { success: true, data: { approved: ["d-Lia"], refused: [], drafts: made() } } })
        press("Usar Lia sem retrato", lia)
        await waitFor(() => expect(posts("/approve").map(([, body]) => body)).toEqual([{ operation: expect.any(String), items: [{ id: "d-Lia", revision: 4, sheet: 2, withoutPortrait: true, exposure: false }] }]))
    })
    it("aprova os prontos de uma vez e mostra por que um deles foi recusado", async () => {
        server.drafts = made([draft("Kael"), draft("Lia"), draft("Doran", { ready: false, blocks: ["Falta a história."] })])
        renderWithQueryClient(<CampaignCharacters campaign={campaign(master)} active />)
        server.post.mockResolvedValueOnce({ data: { success: true, data: { approved: ["d-Kael"], refused: [{ id: "d-Lia", name: "Lia", code: "conflict", reasons: ["A ficha mudou. Confira de novo."] }], drafts: made([draft("Lia")]) } } })
        press("Aprovar os 2 prontos", await review())
        const alert = await within(await review()).findByRole("alert")
        expect(alert).toHaveTextContent("Lia não foi aprovado. A ficha mudou. Confira de novo.")
        expect(posts("/approve")[0]![1].items.map((row: { id: string }) => row.id)).toEqual(["d-Kael", "d-Lia"])
    })
    it("aprovação sem resposta é reenviada com o mesmo identificador; depois da resposta, ele muda", async () => {
        server.drafts = made([draft("Lia")])
        renderWithQueryClient(<CampaignCharacters campaign={campaign(master)} active />)
        const refusal = { data: { success: true, data: { approved: [], refused: [{ id: "d-Lia", name: "Lia", code: "blocked", reasons: ["Falta o nome."] }], drafts: made([draft("Lia")]) } } }
        server.post.mockRejectedValueOnce(new AxiosError("rede")).mockResolvedValueOnce(refusal).mockResolvedValueOnce(refusal)
        for (const count of [1, 2, 3]) {
            const button = within(await card("Lia")).getByRole("button", { name: "Aprovar e disponibilizar Lia" })
            await waitFor(() => expect(button).toBeEnabled())
            fireEvent.click(button)
            await waitFor(() => expect(posts("/approve")).toHaveLength(count))
        }
        const [lost, again, next] = posts("/approve").map(([, body]) => body.operation)
        expect(again).toBe(lost)
        expect(next).not.toBe(lost)
    })
    it("retrato “Só mestre” e descarte pedem confirmação", async () => {
        server.drafts = made([draft("Lia", { exposure: true, ready: false })])
        renderWithQueryClient(<CampaignCharacters campaign={campaign(master)} active />)
        press("Aprovar e disponibilizar Lia", await card("Lia"))
        const exposure = await dialog("Mostrar o retrato de Lia aos jogadores?")
        expect(server.post).not.toHaveBeenCalled()
        server.post.mockResolvedValueOnce({ data: { success: true, data: { approved: [], refused: [], drafts: server.drafts } } })
        press("Mostrar e aprovar", exposure)
        await waitFor(() => expect(posts("/approve")[0]![1]).toMatchObject({ items: [{ exposure: true }] }))
        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
        const discard = within(await card("Lia")).getByRole("button", { name: "Descartar Lia" })
        await waitFor(() => expect(discard).toBeEnabled())
        fireEvent.click(discard)
        press("Descartar", await dialog("Descartar Lia?"))
        await waitFor(() => expect(posts("/d-Lia/discard")).toMatchObject([["/campaigns/c/pregen-drafts/d-Lia/discard", {}, { headers: { "If-Match": "4" } }]]))
    })
    it("refaz só a parte pedida, avisando o que será trocado", async () => {
        server.drafts = made([draft("Lia", { parts: parts({ story: { edited: true } }) })])
        renderWithQueryClient(<CampaignCharacters campaign={campaign(master)} active />)
        await choose(within(await card("Lia")).getByRole("button", { name: "Refazer uma parte de Lia" }), "História")
        const window = await dialog("Refazer história de Lia?")
        expect(within(window).getByRole("alert")).toHaveTextContent("O que você escreveu será trocado.")
        fireEvent.change(within(window).getByLabelText("O que mudar (opcional)"), { target: { value: "Mais sombria." } })
        press("Refazer", window)
        await waitFor(() => expect(posts("/d-Lia/redo")).toMatchObject([[expect.any(String), { part: "story", guidance: "Mais sombria." }, { headers: { "If-Match": "4" } }]]))
    })
    it("um aprovado volta a ser refeito só quando está fora da lista dos jogadores", async () => {
        server.pregens = [hero("Kael"), hero("Lia", { available: false })]
        server.drafts = made([draft("Kael", { approved: true, locked: true, ready: false }), draft("Lia", { approved: true, ready: false })])
        renderWithQueryClient(<CampaignCharacters campaign={campaign(master)} active />)
        const list = await bank()
        expect(await within(await item(list, "Lia")).findByRole("button", { name: "Refazer uma parte de Lia" })).toBeInTheDocument()
        expect(within(await item(list, "Kael")).queryByRole("button", { name: /Refazer/ })).toBeNull()
        expect(screen.queryByRole("region", { name: "Personagens em revisão" })).toBeNull()
    })
})

describe("o que cada um lê", () => {
    const brief = {
        public: { concept: "Veterana da muralha.", role: "defender", hook: "Procura a cripta.", relations: [] },
        holder: { motivation: "Salvar o irmão.", knowledge: "", secrets: "Deve ao duque.", roleplay: "", combat: "" },
        master: { ties: "O irmão morreu.", notes: "" },
    }
    it("o mestre edita cada bloco separado, e salva só o que mudou de bloco", async () => {
        server.pregens = [hero("Lia", { available: false, brief })]
        reply = () => ({ body: { data: {} } })
        renderWithQueryClient(<CampaignCharacters campaign={campaign(master)} active />)
        press("Editar Lia", await item(await bank(), "Lia"))
        const window = await screen.findByRole("dialog")
        expect(await within(window).findByLabelText("Conceito")).toHaveValue("Veterana da muralha.")
        expect(within(window).queryByLabelText("Segredos")).toBeNull()
        fireEvent.click(within(window).getByRole("radio", { name: "Só quem jogar" }))
        const secrets = within(window).getByLabelText("Segredos")
        expect(secrets).toHaveValue("Deve ao duque.")
        expect(within(window).queryByDisplayValue("O irmão morreu.")).toBeNull()
        fireEvent.change(secrets, { target: { value: "Deve muito ao duque." } })
        fireEvent.blur(secrets)
        await waitFor(() => expect(writes).toMatchObject([{ url: "/api/campaigns/c/pregens/p-Lia/brief", method: "PATCH", body: { holder: { ...brief.holder, secrets: "Deve muito ao duque." } }, headers: { "If-Match": "2" } }]))
        expect(Object.keys(writes[0]!.body)).toEqual(["holder"])
    })
    it("o texto que falhou ao salvar continua lá depois de trocar de aba, e sai na próxima tentativa", async () => {
        server.pregens = [hero("Lia", { available: false, brief })]
        reply = () => new Error("sem rede")
        renderWithQueryClient(<CampaignCharacters campaign={campaign(master)} active />)
        press("Editar Lia", await item(await bank(), "Lia"))
        const window = await screen.findByRole("dialog")
        const go = async (name: string) => fireEvent.click(await within(window).findByRole("radio", { name }))
        await go("Só quem jogar")
        const secrets = within(window).getByLabelText("Segredos")
        fireEvent.change(secrets, { target: { value: "Traiu o duque." } })
        fireEvent.blur(secrets)
        await go("Só você")
        await waitFor(() => expect(writes).toHaveLength(1))
        await go("Só quem jogar")
        expect(within(window).getByLabelText("Segredos")).toHaveValue("Traiu o duque.")
        reply = () => ({ body: { data: {} } })
        fireEvent.blur(within(window).getByLabelText("Segredos"))
        await waitFor(() => expect(writes[1]).toMatchObject({ body: { holder: { secrets: "Traiu o duque." } } }))
    })
    it("uma relação escrita antes do nome não se perde ao salvar", async () => {
        server.pregens = [hero("Lia", { available: false, brief })]
        reply = () => ({ body: { data: {} } })
        renderWithQueryClient(<CampaignCharacters campaign={campaign(master)} active />)
        press("Editar Lia", await item(await bank(), "Lia"))
        const window = await screen.findByRole("dialog")
        fireEvent.click(await within(window).findByRole("button", { name: "Adicionar relação" }))
        const text = within(window).getByLabelText("Relação com a pessoa 1")
        fireEvent.change(text, { target: { value: "Devem favores um ao outro." } })
        fireEvent.blur(text)
        await waitFor(() => expect(writes).toMatchObject([{ body: { public: { relations: [] } } }]))
        const name = within(window).getByLabelText("Nome da relação 1")
        fireEvent.change(name, { target: { value: "Kael" } })
        fireEvent.blur(name)
        await waitFor(() => expect(writes[1]).toMatchObject({ body: { public: { relations: [{ name: "Kael", text: "Devem favores um ao outro." }] } } }))
    })
    it("quem ainda não escolheu lê o público; quem joga lê também o próprio guia", async () => {
        server.pregens = [hero("Lia", { concept: "Veterana da muralha.", role: "defender", canEdit: false, brief: { public: brief.public } })]
        const view = renderWithQueryClient(<CampaignCharacters campaign={campaign(ana)} active />)
        const list = await offer()
        expect(within(list).getByText(/Veterana da muralha/)).toBeInTheDocument()
        press("Ver ficha de Lia", list)
        expect(await screen.findByText("Procura a cripta.")).toBeInTheDocument()
        expect(screen.queryByText("Guia do personagem")).toBeNull()
        view.unmount()
        server.pregens[0]!.claimedBy = "a"
        server.characters = [{ ...copy("Lia"), brief: { public: brief.public, holder: brief.holder } }]
        renderWithQueryClient(<CampaignCharacters campaign={campaign(ana)} active />)
        fireEvent.click(await within(await screen.findByRole("region", { name: "Personagens de Ana" })).findByText("Lia"))
        expect(await screen.findByText("Guia do personagem")).toBeInTheDocument()
        expect(screen.getByText("Deve ao duque.")).toBeInTheDocument()
    })
})
