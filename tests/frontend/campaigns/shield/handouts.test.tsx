/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { P } from "../../../backend/campaigns/plan/build"
import { DocumentPresenter } from "@/features/campaigns/components/documents/DocumentPresenter"
import { ShieldHandouts } from "@/features/campaigns/components/shield/ShieldHandouts"
import { ShieldProvider, type Shield } from "@/features/campaigns/components/shield/shield-context"
import type { RevealDto } from "@/features/campaigns/journal/reveal"
import type { JournalEntryDto } from "@/features/campaigns/journal/types"
import type { DocumentPresentation } from "@/features/campaigns/media/schema"
import type { PlayScriptDto } from "@/features/campaigns/play/dto"
import type { Coins } from "@/features/campaigns/rewards/constants"
import type { RewardDto, RewardsDto } from "@/features/campaigns/rewards/dto"
import { noCoins } from "@/features/campaigns/rewards/rules"
import type { TableSession } from "@/features/campaigns/table/realtime/session"
import type { Campaign } from "@/features/campaigns/types"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))

const ok = <T,>(data: T) => ({ data: { success: true, data } })
const refused = (status: number, error: string, code: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error, code } } })
const offline = () => Object.assign(new Error("Network Error"), { isAxiosError: true })
const person = (id: string, name: string, role: "owner" | "player") => ({ id, userId: `u-${name.toLowerCase()}`, role, name, primaryColor: "#8b5cf6", avatarUrl: null })
const master = person("m1", "Ana", "owner")
const [bruno, caio] = [person("m2", "Bruno", "player"), person("m3", "Caio", "player")]
const campaign = { id: "c1", me: master, members: [master, bruno, caio], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign

const S = P("Descida")
const po = (gp: number): Coins => ({ ...noCoins(), gp })
const line = (id: string, count: number, over: Partial<RewardDto["lines"][number]> = {}): RewardDto["lines"][number] => ({ id: P(id), name: id, type: "treasure", ref: null, total: { count, coins: null }, remaining: { count, coins: null }, holders: [], ...over })
const reward = (over: Partial<RewardDto> = {}): RewardDto => ({ blockId: P("bau"), sceneId: null, title: "Baú", revision: 3, recipients: [], lines: [line("Espada", 1), line("Poção", 4)], gone: false, ...over })
const script = (items: { id: string; name: string; type?: "document"; ref: { type: "entry"; id: string } | null; count: number }[] = []) =>
    ({ session: { id: S, title: "Descida", summary: "", chapter: "A cripta" }, scenes: [], blocks: [{ id: P("bau"), content: { kind: "reward", title: "Baú", items } }], entries: [{ id: "carta", title: "Carta do duque", kind: "document" }], catalog: {} }) as unknown as PlayScriptDto

let dto: RewardsDto
let documents: Record<string, RevealDto>
const entry = (body: string): JournalEntryDto => ({ id: "carta", kind: "document", status: null, title: "Carta do duque", body, tags: [], aliases: [], relations: [], attachments: [], mentions: [], images: [], details: null, subject: null, portraitUrl: null, sources: [], timeline: null, publishedAt: null })
const letter = (over: Partial<RevealDto> = {}): RevealDto => ({ entryId: "carta", title: "Carta do duque", revision: 5, visibility: { mode: "master", memberIds: [] }, readers: [], pending: false, copy: entry("Venha só."), blocked: null, shares: [], ...over })
const rewardsPath = `/campaigns/c1/rewards/${P("bau")}`
const letterPath = "/campaigns/c1/journal/entries/carta"
const posts = (url: string) => http.post.mock.calls.filter(([sent]) => sent === url).map(([, body, config]) => ({ body, headers: (config as { headers: Record<string, string> }).headers }))

const openScript = vi.fn()
const show = async (over: Partial<Shield> = {}) => {
    renderWithQueryClient(<ShieldProvider value={{ campaign, script: script(), paused: false, openScript, ...over } as Shield}>{<ShieldHandouts />}</ShieldProvider>)
}
const pick = async (label: string, option: string) => {
    fireEvent.click(screen.getByRole("combobox", { name: label }))
    fireEvent.click(await screen.findByRole("option", { name: option }))
}

beforeEach(() => {
    vi.clearAllMocks()
    dto = { campaignId: "c1", canEdit: true, sessionId: S, playing: true, party: [{ id: "h2", name: "Lia", player: "Bruno" }, { id: "h3", name: "Doran", player: "Caio" }], rewards: [reward()], moves: [] }
    documents = { carta: letter() }
    http.get.mockImplementation(async (url: string) => {
        if (url === "/campaigns/c1/rewards") return ok(dto)
        if (url === `${letterPath}/reveal`) return ok(documents.carta)
        if (url === letterPath) return ok(entry("Venha só. O duque é o vampiro."))
        throw refused(404, "Não encontrado.", "NOT_FOUND")
    })
    http.post.mockImplementation(async (url: string) => ok(url.startsWith(letterPath) ? documents.carta : dto))
})

describe("recompensas no Escudo", () => {
    it("só entrega depois de o mestre dizer quem fica com o quê, e mostra o que sobra", async () => {
        await show()
        fireEvent.click(await screen.findByRole("button", { name: "Entregar Baú" }))
        const dialog = within(await screen.findByTestId("reward-deliver"))
        const send = dialog.getByRole("button", { name: "Entregar" })
        fireEvent.change(dialog.getByLabelText("Poção para Doran"), { target: { value: "3" } })
        expect(dialog.getByText("São só 4 por entregar.")).toBeTruthy()
        expect(send).toHaveProperty("disabled", true)
        fireEvent.change(dialog.getByLabelText("Poção para Doran"), { target: { value: "1" } })
        expect(within(dialog.getByRole("region", { name: "Poção" })).getByText("Sobram 1 por entregar.")).toBeTruthy()
        await pick("Quem recebe Espada", "Lia")
        fireEvent.click(send)
        await waitFor(() => expect(screen.queryByTestId("reward-deliver")).toBeNull())
        const [request] = posts(`${rewardsPath}/deliver`)
        expect(request!.headers["If-Match"]).toBe("3")
        expect(request!.body).toEqual({
            shares: [
                { characterId: "h2", items: [{ id: P("Espada"), count: 1 }, { id: P("Poção"), count: 2 }], coins: null },
                { characterId: "h3", items: [{ id: P("Poção"), count: 1 }], coins: null },
            ],
            names: {},
        })
    })
    it("divide as moedas em partes iguais e avisa da sobra antes de confirmar", async () => {
        dto.rewards = [reward({ lines: [line("coins", 0, { name: "Moedas", total: { count: 0, coins: po(101) }, remaining: { count: 0, coins: po(101) } })] })]
        await show()
        fireEvent.click(await screen.findByRole("button", { name: "Entregar Baú" }))
        const dialog = within(await screen.findByTestId("reward-deliver"))
        const coins = within(dialog.getByRole("region", { name: "Moedas" }))
        expect(coins.getByText(/^50 .* para cada um\.$/)).toBeTruthy()
        expect(coins.getByText(/^Sobram 1 .* por entregar\.$/)).toBeTruthy()
        fireEvent.click(dialog.getByRole("button", { name: "Entregar" }))
        await waitFor(() => expect(posts(`${rewardsPath}/deliver`)).toHaveLength(1))
        expect((posts(`${rewardsPath}/deliver`)[0]!.body as { shares: { coins: Coins }[] }).shares.map((share) => share.coins)).toEqual([po(50), po(50)])
    })
    it("repete com a mesma operação quando o pedido ficou sem resposta", async () => {
        dto.rewards = [reward({ lines: [line("Poção", 2)] })]
        http.post.mockRejectedValueOnce(offline())
        await show()
        fireEvent.click(await screen.findByRole("button", { name: "Entregar Baú" }))
        fireEvent.click(within(await screen.findByTestId("reward-deliver")).getByRole("button", { name: "Entregar" }))
        await waitFor(() => expect(toast.error).toHaveBeenCalled())
        await waitFor(() => expect(within(screen.getByTestId("reward-deliver")).getByRole("button", { name: "Entregar" })).toHaveProperty("disabled", false))
        fireEvent.click(within(screen.getByTestId("reward-deliver")).getByRole("button", { name: "Entregar" }))
        await waitFor(() => expect(screen.queryByTestId("reward-deliver")).toBeNull())
        const [first, second] = posts(`${rewardsPath}/deliver`)
        expect(first!.headers["X-Operation"]).toBeTruthy()
        expect(second!.headers["X-Operation"]).toBe(first!.headers["X-Operation"])
    })
    it("transfere, e se a ficha já não tem o item oferece corrigir só o registro", async () => {
        dto.rewards = [reward({ lines: [line("Espada", 1, { remaining: { count: 0, coins: null }, holders: [{ characterId: "h2", name: "Lia", count: 1, coins: null }] })] })]
        http.post.mockRejectedValueOnce(refused(409, "Lia não tem mais isso.", "SHEET_SHORT"))
        await show()
        expect(await screen.findByText("Entregue")).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Entregar Baú" })).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: "Transferir Espada de Lia" }))
        fireEvent.click(within(await screen.findByTestId("reward-transfer")).getByRole("button", { name: "Transferir" }))
        expect(await screen.findByText("Corrigir só o registro?")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Corrigir só o registro" }))
        await waitFor(() => expect(posts(`${rewardsPath}/transfer`)).toHaveLength(2))
        expect(posts(`${rewardsPath}/transfer`).map(({ body }) => body)).toEqual([false, true].map((recordOnly) => ({ lineId: P("Espada"), from: "h2", to: "h3", count: 1, coins: null, recordOnly })))
    })
    it("desfaz pelo histórico, com confirmação", async () => {
        dto.moves = [{ id: "mv1", blockId: P("bau"), title: "Baú", kind: "deliver", at: Date.parse("2026-12-23T18:00:00Z"), changes: [{ lineId: P("Espada"), name: "Espada", type: "treasure", from: null, fromLeft: false, to: "Lia", count: 1, coins: null }], recordOnly: false, settled: false }]
        await show()
        expect(within(await screen.findByRole("list", { name: "Histórico das entregas" })).getByText(/Espada para Lia/)).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: /^Desfazer .* de Baú$/ }))
        fireEvent.click(await screen.findByRole("button", { name: "Desfazer" }))
        await waitFor(() => expect(posts(`${rewardsPath}/undo/mv1`)).toHaveLength(1))
        expect(posts(`${rewardsPath}/undo/mv1`)[0]!.body).toEqual({ recordOnly: false })
    })
    it("desfazer para quem saiu avisa onde o prêmio vai parar, e a ficha que sumiu leva a corrigir só o registro", async () => {
        dto.moves = [{ id: "mv2", blockId: P("bau"), title: "Baú", kind: "transfer", at: Date.parse("2026-12-23T18:00:00Z"), changes: [{ lineId: P("Espada"), name: "Espada", type: "treasure", from: "Rui", fromLeft: true, to: "Lia", count: 1, coins: null }], recordOnly: false, settled: false }]
        http.post.mockRejectedValueOnce(refused(409, "A ficha de Rui não está mais na mesa.", "SHEET_SHORT"))
        await show()
        fireEvent.click(await screen.findByRole("button", { name: /^Desfazer .* de Baú$/ }))
        expect(await screen.findByText(/Rui não está mais na mesa: o prêmio volta para a ficha de antes/)).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Desfazer" }))
        fireEvent.click(await screen.findByRole("button", { name: "Corrigir só o registro" }))
        await waitFor(() => expect(posts(`${rewardsPath}/undo/mv2`).map(({ body }) => body)).toEqual([{ recordOnly: false }, { recordOnly: true }]))
    })
    it("não oferece mudança com a campanha arquivada", async () => {
        dto = { ...dto, canEdit: false }
        await show({ campaign: { ...campaign, status: "archived" } })
        expect(await screen.findByTestId("reward-card")).toBeTruthy()
        expect(screen.queryByRole("button", { name: /Entregar/ })).toBeNull()
    })
})

describe("documentos no Escudo", () => {
    const withLetter = () => script([{ id: P("carta"), name: "Carta", type: "document", ref: { type: "entry", id: "carta" }, count: 1 }])
    it("mostra o que cada lado lê e revela só a quem o mestre escolheu", async () => {
        await show({ script: withLetter() })
        const card = within(await screen.findByRole("article", { name: "Carta do duque" }))
        expect(await card.findByText("Só você vê.")).toBeTruthy()
        fireEvent.click(card.getByRole("button", { name: "Revelar Carta do duque" }))
        const dialog = within(await screen.findByTestId("document-reveal"))
        expect(await within(dialog.getByRole("region", { name: "O que você vê" })).findByText(/O duque é o vampiro/)).toBeTruthy()
        expect(within(dialog.getByRole("region", { name: "O que eles recebem" })).queryByText(/vampiro/)).toBeNull()
        fireEvent.click(dialog.getByRole("radio", { name: "Escolher jogadores" }))
        expect(dialog.getByRole("button", { name: "Revelar" })).toHaveProperty("disabled", true)
        fireEvent.click(dialog.getByRole("checkbox", { name: "Bruno" }))
        documents.carta = letter({ revision: 6, visibility: { mode: "members", memberIds: ["m2"] }, readers: ["m2"] })
        fireEvent.click(dialog.getByRole("button", { name: "Revelar" }))
        expect(await card.findByText("Bruno lê.")).toBeTruthy()
        expect(posts(`${letterPath}/reveal`)[0]).toMatchObject({ body: { to: ["m2"], present: true }, headers: { "If-Match": "5" } })
    })
    it("não revela enquanto há imagem só do mestre, e diz por quê", async () => {
        documents.carta = letter({ copy: null, blocked: "A imagem “Mapa” é só do mestre." })
        await show({ script: withLetter() })
        fireEvent.click(await screen.findByRole("button", { name: "Revelar Carta do duque" }))
        const dialog = within(await screen.findByTestId("document-reveal"))
        expect(dialog.getByRole("alert").textContent).toContain("só do mestre")
        expect(dialog.getByRole("button", { name: "Revelar" })).toHaveProperty("disabled", true)
    })
    it("recolhe de quem lê e avisa do acesso separado da Biblioteca", async () => {
        documents.carta = letter({ visibility: { mode: "members", memberIds: ["m2"] }, readers: ["m2"], shares: [{ id: "sh1", name: "Selo", revision: 1 }] })
        await show({ script: withLetter() })
        fireEvent.click(await screen.findByRole("button", { name: "Recolher Carta do duque" }))
        expect(await screen.findByText(/Também na Biblioteca: “Selo”/)).toBeTruthy()
        expect(screen.getByText(/1 pessoa perde o acesso\. Ninguém continua lendo\./)).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Recolher" }))
        await waitFor(() => expect(posts(`${letterPath}/withdraw`)[0]?.body).toEqual({ from: "all" }))
    })
    it("ao recolher de uma pessoa, conta quem perde e quem continua, sem contar quem já não consegue abrir", async () => {
        documents.carta = letter({ visibility: { mode: "party", memberIds: [] }, readers: ["m2", "m3"] })
        await show({ script: withLetter() })
        fireEvent.click(await screen.findByRole("button", { name: "Recolher Carta do duque" }))
        expect(await screen.findByText(/2 pessoas perdem o acesso\. Ninguém continua lendo\./)).toBeTruthy()
        fireEvent.click(screen.getByRole("radio", { name: /escolh/i }))
        fireEvent.click(screen.getByRole("checkbox", { name: /Bruno/ }))
        expect(await screen.findByText(/1 pessoa perde o acesso\. 1 pessoa continua lendo\./)).toBeTruthy()
    })
    it("quem perdeu a permissão de jogar aparece sem acesso e não entra na conta", async () => {
        documents.carta = letter({ visibility: { mode: "party", memberIds: [] }, readers: ["m2"] })
        await show({ script: withLetter() })
        expect(await screen.findByText(/Bruno/)).toBeTruthy()
        expect(screen.queryByText("Todos leem.")).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: "Recolher Carta do duque" }))
        expect(await screen.findByText(/1 pessoa perde o acesso\. Ninguém continua lendo\./)).toBeTruthy()
    })
    it("sem ligação com o Diário, leva ao roteiro", async () => {
        await show({ script: script([{ id: P("bilhete"), name: "Bilhete", type: "document", ref: null, count: 1 }]) })
        fireEvent.click(await screen.findByRole("button", { name: "Preparar Bilhete no roteiro" }))
        expect(openScript).toHaveBeenCalledWith(S)
    })
})

describe("documento na tela do jogador", () => {
    const player = { ...campaign, me: bruno } as Campaign
    const event: DocumentPresentation = { type: "document-present", entryId: "carta", presentationId: "pr1" }
    const table = (observing = false) => ({ observing, document: undefined }) as unknown as TableSession & { document?: (event: DocumentPresentation) => void }
    it("abre o texto pelo Diário e ignora o aviso repetido depois de fechar", async () => {
        const room = table()
        renderWithQueryClient(<DocumentPresenter campaign={player} room={room} />)
        act(() => room.document!(event))
        expect(await screen.findByText(/Venha só/)).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: /Fechar/ }))
        await waitFor(() => expect(screen.queryByText(/Venha só/)).toBeNull())
        act(() => room.document!(event))
        expect(screen.queryByText(/Venha só/)).toBeNull()
    })
    it("não abre nada para quem não tem acesso", async () => {
        http.get.mockRejectedValue(refused(404, "Não encontrado.", "NOT_FOUND"))
        const room = table()
        renderWithQueryClient(<DocumentPresenter campaign={player} room={room} />)
        act(() => room.document!(event))
        await waitFor(() => expect(toast.info).toHaveBeenCalledWith("O mestre recolheu o documento."))
        expect(screen.queryByText(/Venha só/)).toBeNull()
    })
})
