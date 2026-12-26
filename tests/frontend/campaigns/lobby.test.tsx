/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderWithQueryClient } from "../test-utils"
import { EMPTY_PARTY } from "./lobby-api"
import { CampaignPage } from "@/features/campaigns/components/CampaignPage"
import { InviteAcceptPage } from "@/features/campaigns/components/InviteAcceptPage"
import type { CharacterRequest } from "@/features/campaigns/components/lobby/character-request"
import type { PartyDto, PartyEncounterDto } from "@/features/campaigns/adventures/types"
import type { MasterPresentation, PresentationDto, PublicPresentation } from "@/features/campaigns/presentation/types"
import type { ReadinessDto } from "@/features/campaigns/readiness/types"
import { encountersReading } from "@/features/campaigns/readiness/encounters"
import { campaignReadinessKey, LOBBY_REFRESH_MS } from "@/features/campaigns/hooks/useCampaignReadiness"
import type { Campaign, CampaignMember } from "@/features/campaigns/types"

const ok = (data: unknown) => ({ data: { success: true, data } })
const refuse = (status: number, code: string, details?: unknown) => Promise.reject({ isAxiosError: true, response: { status, data: { success: false, error: `recusado: ${code}`, code, details } } })
const me: CampaignMember = { id: "m1", name: "Ana", role: "owner", userId: "u1", avatarUrl: null, primaryColor: "#ffaa00" }
const bia: CampaignMember = { ...me, id: "m2", name: "Bia", role: "player", userId: "u2" }
const caio: CampaignMember = { ...bia, id: "m3", name: "Caio", userId: "u3" }
const base: Campaign = { id: "c1", name: "Ilha", system: "dnd", description: "", ownerName: "Ana", members: [me, bia, caio], me, updatedAt: "2026-12-24T00:00:00.000Z", status: "active", coverUrl: null, accessVersion: 1 }
const published: PublicPresentation = { synopsis: "Uma ilha some do mapa toda noite.", style: "investigação", format: "one_shot", sessions: 2, minutes: 180, level: 3, players: 4 }

const server = vi.hoisted(() => ({ campaign: {} as unknown, invite: {} as unknown, readiness: {} as unknown, presentation: {} as unknown, party: {} as unknown }))
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn() }))
const requests = vi.hoisted(() => [] as unknown[])
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u1" }) }))
vi.mock("@/lib/observability/umami", () => ({ trackCampaignAction: vi.fn() }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/features/campaigns/components/call/CampaignCall", () => ({ CampaignCall: () => null }))
vi.mock("@/features/campaigns/components/preparation/CampaignPreparation", () => ({
    CampaignPreparation: ({ request }: { request?: CharacterRequest }) => {
        if (request && requests.at(-1) !== request) requests.push(request)
        return null
    },
}))

beforeEach(() => {
    vi.clearAllMocks()
    requests.length = 0
    Object.assign(server, { campaign: base, readiness: { members: [], me: null }, presentation: { published: null }, party: EMPTY_PARTY })
    api.get.mockImplementation(async (path: string) => {
        if (path.includes("/invites/")) return ok(server.invite)
        if (path.endsWith("/invite")) return ok({ token: "abc" })
        if (path.endsWith("/readiness")) return ok(server.readiness)
        if (path.endsWith("/presentation")) return ok(server.presentation)
        if (path.includes("/adventures/party/")) return ok(server.party)
        return ok(server.campaign)
    })
})
afterEach(() => void vi.useRealTimers())
const button = (name: string | RegExp) => screen.findByRole("button", { name })
const open = () => renderWithQueryClient(<CampaignPage campaignId="c1" />)

describe("convite", () => {
    const invite = { campaignId: "c1", ownerName: "Ana", name: "Ilha", memberCount: 2, alreadyMember: false, presentation: published, characters: { create: true, link: false, pregens: 2 } }
    it("mostra a aventura, a duração, o nível, o estilo e como ter um personagem antes de entrar", async () => {
        server.invite = invite
        renderWithQueryClient(<InviteAcceptPage token="abc" />)
        expect(await screen.findByText(published.synopsis)).toBeTruthy()
        for (const text of ["One-shot", "2 sessões de 3h · 6h no total", "Nível 3", "4 jogadores", "investigação"]) expect(screen.getByText(text)).toBeTruthy()
        expect(screen.getByText("Depois de entrar, você poderá escolher um dos 2 personagens preparados que estão livres ou criar um personagem.")).toBeTruthy()
        expect(screen.getByRole("button", { name: "Entrar na campanha" })).toBeTruthy()
    })
    it("sem apresentação publicada, o convite segue funcionando", async () => {
        server.invite = { ...invite, presentation: null, characters: { create: false, link: false, pregens: 0 } }
        renderWithQueryClient(<InviteAcceptPage token="abc" />)
        expect(await screen.findByText(/Todos os personagens preparados já foram escolhidos/)).toBeTruthy()
        expect(screen.queryByText("Formato")).toBeNull()
        expect(screen.getByRole("button", { name: "Entrar na campanha" })).toBeTruthy()
    })
})

describe("jogador", () => {
    const mine = (part: Partial<NonNullable<ReadinessDto["me"]>> = {}): ReadinessDto => ({ members: [{ memberId: "m2", ready: !!part.ready }, { memberId: "m3", ready: true }], me: { memberId: "m2", ready: false, characters: [], pregens: null, ...part } })
    const lia = { id: "s1", name: "Lia", level: 3 }
    beforeEach(() => {
        server.campaign = { ...base, me: bia, characterOptions: { create: true, link: true, pregens: true } }
    })
    it("sem personagem, vê só os caminhos que o mestre liberou, e cada um leva ao lugar certo", async () => {
        server.readiness = mine({ pregens: 1 })
        open()
        fireEvent.click(await button("Escolher um personagem preparado"))
        await waitFor(() => expect(requests.at(-1)).toMatchObject({ action: "pregens" }))
        fireEvent.click(await button("Criar personagem"))
        await waitFor(() => expect(requests.at(-1)).toMatchObject({ action: "create" }))
        fireEvent.click(await button("Usar uma ficha minha"))
        await waitFor(() => expect(requests.at(-1)).toMatchObject({ action: "pick" }))
        expect(screen.queryByRole("button", { name: "Estou pronto" })).toBeNull()
    })
    it("com personagem, avisa que está pronto e pode voltar atrás", async () => {
        server.readiness = mine({ characters: [lia] })
        api.put.mockImplementation(async (_path: string, { ready }: { ready: boolean }) => ok((server.readiness = mine({ characters: [lia], ready }))))
        open()
        fireEvent.click(await button("Estou pronto"))
        expect(await screen.findByText("Você está pronto com Lia. O mestre já sabe.")).toBeTruthy()
        expect(api.put).toHaveBeenLastCalledWith("/campaigns/c1/members/me/ready", { ready: true })
        fireEvent.click(await button("Ainda não estou pronto"))
        await button("Estou pronto")
        expect(api.put).toHaveBeenLastCalledWith("/campaigns/c1/members/me/ready", { ready: false })
        expect(screen.queryByText(/A partida terminou|Seu personagem/)).toBeNull()
        // Avisar não entra na chamada nem na mesa.
        expect(api.post).not.toHaveBeenCalled()
    })
    it("quem deixa de estar pronto sem pedir sabe por quê", async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        const next = async (state: ReadinessDto) => {
            server.readiness = state
            await act(() => client.invalidateQueries({ queryKey: campaignReadinessKey("u2", "c1") }))
        }
        server.readiness = mine({ characters: [lia], ready: true })
        render(<QueryClientProvider client={client}><CampaignPage campaignId="c1" /></QueryClientProvider>)
        await button("Ainda não estou pronto")
        await next(mine({ characters: [lia] }))
        expect(await screen.findByText(/A partida terminou/)).toBeTruthy()
        await next(mine({ characters: [lia], ready: true }))
        await waitFor(() => expect(screen.queryByText(/A partida terminou/)).toBeNull())
        await next(mine({ pregens: 1 }))
        expect(await screen.findByText(/Seu personagem saiu da campanha/)).toBeTruthy()
        await button("Escolher um personagem preparado")
    })
    it("não recebe a edição, o grupo do mestre nem o convite", async () => {
        server.readiness = mine({ characters: [lia] })
        server.presentation = { published } satisfies PresentationDto
        open()
        expect(await screen.findByText(published.synopsis)).toBeTruthy()
        expect(screen.queryByRole("button", { name: /apresentação|Apresentar/ })).toBeNull()
        expect(screen.queryByText("Encontros para este grupo")).toBeNull()
        expect(screen.queryByText("Convidar jogadores")).toBeNull()
        expect(api.get.mock.calls.some(([path]) => String(path).includes("/adventures/"))).toBe(false)
        expect(await screen.findAllByText("Pronto")).toHaveLength(1)
    })
    it("sem publicação, o bloco da aventura não aparece", async () => {
        server.readiness = mine({ characters: [lia] })
        open()
        await button("Estou pronto")
        expect(screen.queryByText("A aventura")).toBeNull()
    })
})

const encounter = (part: Partial<PartyEncounterDto>): PartyEncounterDto => ({ sessionId: "s", blockId: "b", title: "Emboscada", session: "Sessão 1", revision: 1, target: "medium", goal: "medium", enemies: 2, xp: 100, rating: "medium", gap: null, suggestion: null, ...part }) as PartyEncounterDto
const heroes = [{ name: "Lia", level: 3 }]

describe("mestre", () => {
    it("distingue presença, personagem e prontidão, e abre a ficha de quem já tem", async () => {
        server.readiness = { members: [{ memberId: "m2", ready: true, characters: [{ id: "s1", name: "Lia", level: 3 }] }, { memberId: "m3", ready: false, characters: [] }], me: null } satisfies ReadinessDto
        open()
        expect(await screen.findByText("1 de 2 prontos")).toBeTruthy()
        expect(screen.getByText(/1 jogador ainda não tem personagem/)).toBeTruthy()
        expect(screen.getByText(/Você pode iniciar quando quiser/)).toBeTruthy()
        expect(screen.getByText("Sem personagem")).toBeTruthy()
        expect(screen.getAllByText("Presença indisponível")).toHaveLength(3)
        expect(screen.queryByRole("button", { name: "Estou pronto" })).toBeNull()
        expect(screen.getByRole("link", { name: "Entrar na mesa" })).toBeTruthy()
        fireEvent.click(await button("Abrir a ficha de Lia"))
        await waitFor(() => expect(requests.at(-1)).toMatchObject({ action: "open", sheet: "s1" }))
    })
    it("leva ao convite e aos personagens do grupo", async () => {
        open()
        fireEvent.click(await button("Convidar"))
        expect(document.activeElement).toBe(screen.getByRole("group", { name: "Convite da campanha" }))
        fireEvent.click(await button("Preparar personagens"))
        await waitFor(() => expect(requests.at(-1)).toMatchObject({ action: "pregens" }))
    })
    it("lê os encontros para o grupo de agora, sem alterar nada", async () => {
        server.party = { ...EMPTY_PARTY, heroes, items: [encounter({ rating: "high" as PartyEncounterDto["rating"] })], total: 1 } satisfies PartyDto
        open()
        expect(await screen.findByText("Contando Lia (nível 3).")).toBeTruthy()
        expect(screen.getByText("1 encontro fora da dificuldade que você quer: “Emboscada”.")).toBeTruthy()
        for (const write of [api.post, api.put, api.patch]) expect(write).not.toHaveBeenCalled()
    })
    it("sem tempo real, a conta dos encontros acompanha a ficha escolhida em outro navegador", async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        server.party = { ...EMPTY_PARTY, items: [encounter({})], total: 1 } satisfies PartyDto
        open()
        expect(await screen.findByText(/Ainda sem fichas de jogadores/)).toBeTruthy()
        server.party = { ...EMPTY_PARTY, heroes, items: [encounter({ rating: "high" })], total: 1 } satisfies PartyDto
        await act(() => vi.advanceTimersByTimeAsync(LOBBY_REFRESH_MS))
        expect(await screen.findByText("Contando Lia (nível 3).")).toBeTruthy()
        expect(screen.getByText(/1 encontro fora da dificuldade/)).toBeTruthy()
    })
})

it("a leitura dos encontros separa o que está fora, o que falta e o que ainda não foi lido", () => {
    const party = (part: Partial<PartyDto>): PartyDto => ({ ...EMPTY_PARTY, ...part })
    expect(encountersReading([party({ planned: { size: 4, level: 3 } as PartyDto["planned"] })])).toEqual({ any: false, group: "Ainda sem fichas de jogadores: vale o grupo previsto, 4 de nível 3.", lines: ["Nenhum encontro preparado ainda."] })
    expect(encountersReading([party({ heroes, items: [encounter({}), encounter({})], total: 2 })]).lines).toEqual(["Os 2 encontros estão na dificuldade que você quer."])
    expect(encountersReading([party({ heroes, items: [encounter({ gap: "Falta o nível", rating: null, title: "Ponte" })], total: 5 })]).lines).toEqual(["1 encontro sem dados suficientes para calcular: “Ponte”.", "Esta leitura cobre 1 dos 5 encontros. Veja os demais em “Ver ajustes”."])
    // Sem fichas, a meta é a dificuldade escolhida para o grupo previsto, a mesma dos ajustes.
    expect(encountersReading([party({ items: [encounter({ goal: "high" })], total: 1 })]).lines).toEqual(["1 encontro fora da dificuldade que você quer: “Emboscada”."])
    expect(encountersReading([party({ items: [encounter({ goal: "high", rating: "high" })], total: 1 })]).lines).toEqual(["O encontro está na dificuldade que você quer."])
})

describe("apresentação pelo mestre", () => {
    const { format, sessions, minutes, level, players } = published
    const draft = { synopsis: "", style: "", show: { duration: true, level: true, players: true } }
    const master = (part: Partial<MasterPresentation> = {}): MasterPresentation => ({ revision: 0, canEdit: true, draft, forecast: { format, sessions, minutes, level, players }, pending: false, outdated: false, suggestion: null, unavailable: null, generation: null, failure: null, ...part })
    const dialog = async (name = "Apresentar a aventura") => {
        open()
        fireEvent.click(await button(name))
        return within(await screen.findByRole("dialog"))
    }
    const show = (part: Partial<MasterPresentation> = {}, now: PublicPresentation | null = null) => (server.presentation = { published: now, master: master(part) } satisfies PresentationDto)
    const type = (view: Awaited<ReturnType<typeof dialog>>, text: string) => fireEvent.change(view.getByLabelText("Sinopse"), { target: { value: text } })

    it("escreve, vê como o jogador verá e publica", async () => {
        show()
        api.put.mockImplementation(async (_path: string, body: typeof draft) => ok({ ...show({ revision: 1, draft: body, pending: true }), saved: 1 }))
        api.post.mockImplementation(async () => ok(show({ revision: 1, draft: { ...draft, synopsis: "A ilha some." } }, { ...published, synopsis: "A ilha some." })))
        const view = await dialog()
        expect(view.getByRole<HTMLButtonElement>("button", { name: "Publicar" }).disabled).toBe(true)
        type(view, "A ilha some.")
        const preview = within(view.getByRole("region", { name: "Como o jogador vê" }))
        expect(preview.getByText("A ilha some.")).toBeTruthy()
        fireEvent.click(view.getByRole("checkbox", { name: /Nível/ }))
        expect(preview.queryByText("Nível 3")).toBeNull()
        fireEvent.click(view.getByRole("button", { name: "Publicar" }))
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
        expect(api.put).toHaveBeenCalledWith("/campaigns/c1/presentation", { ...draft, synopsis: "A ilha some.", show: { ...draft.show, level: false } }, { headers: { "If-Match": 0 } })
        expect(api.post).toHaveBeenCalledWith("/campaigns/c1/presentation/publish", {}, { headers: { "If-Match": 1 } })
        expect(screen.getByText("A ilha some.")).toBeTruthy()
    })
    it("nome oculto do Diário pede confirmação antes de aparecer no convite", async () => {
        show({ revision: 2, draft: { ...draft, synopsis: "Strahd espera." }, pending: true })
        api.post.mockImplementationOnce(() => refuse(409, "MASTER_ONLY", { names: ["Strahd"], stamp: "selo" })).mockImplementationOnce(async () => ok(show({ revision: 2 }, published)))
        const view = await dialog()
        fireEvent.click(view.getByRole("button", { name: "Publicar" }))
        const question = within(await screen.findByRole("alertdialog"))
        expect(question.getByText("Strahd")).toBeTruthy()
        expect(api.post).toHaveBeenCalledOnce()
        fireEvent.click(question.getByRole("button", { name: "Publicar assim mesmo" }))
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
        expect(Object.values(api.post.mock.calls[1]![2].headers)).toEqual([2, "selo"])
    })
    it("mudança em outra janela não apaga o que foi escrito", async () => {
        show({ revision: 1, draft: { ...draft, synopsis: "Antigo" } })
        api.put.mockImplementationOnce(() => {
            show({ revision: 2, draft: { ...draft, synopsis: "Da outra janela" } })
            return refuse(409, "REVISION_CONFLICT")
        }).mockImplementationOnce(async (_path: string, body: typeof draft) => ok({ ...show({ revision: 3, draft: body }), saved: 3 }))
        const view = await dialog()
        type(view, "O meu")
        fireEvent.click(view.getByRole("button", { name: "Salvar rascunho" }))
        await view.findByText(/mudou em outra janela/)
        expect(view.getByLabelText<HTMLTextAreaElement>("Sinopse").value).toBe("O meu")
        await view.findByText("Da outra janela")
        fireEvent.click(view.getByRole("button", { name: "Manter o meu texto" }))
        await waitFor(() => expect(api.put).toHaveBeenLastCalledWith("/campaigns/c1/presentation", expect.objectContaining({ synopsis: "O meu" }), { headers: { "If-Match": 2 } }))
        await waitFor(() => expect(view.queryByText(/mudou em outra janela/)).toBeNull())
        expect(view.getByLabelText<HTMLTextAreaElement>("Sinopse").value).toBe("O meu")
    })
    it("o que é escrito enquanto o pedido anda continua na tela e é salvo depois", async () => {
        show()
        let answer = () => {}
        api.put.mockImplementationOnce((_path: string, body: typeof draft) => new Promise((resolve) => (answer = () => resolve(ok({ ...show({ revision: 1, draft: body }), saved: 1 })))))
        api.put.mockImplementationOnce(async (_path: string, body: typeof draft) => ok({ ...show({ revision: 2, draft: body }), saved: 2 }))
        const view = await dialog()
        const text = () => view.getByLabelText<HTMLTextAreaElement>("Sinopse").value
        const saveButton = () => view.getByRole<HTMLButtonElement>("button", { name: "Salvar rascunho" })
        type(view, "Uma frase.")
        fireEvent.click(saveButton())
        await waitFor(() => expect(saveButton().disabled).toBe(true))
        type(view, "Uma frase. Outra frase.")
        await act(async () => answer())
        await waitFor(() => expect(saveButton().disabled).toBe(false))
        expect(text()).toBe("Uma frase. Outra frase.")
        fireEvent.click(saveButton())
        await waitFor(() => expect(api.put).toHaveBeenLastCalledWith("/campaigns/c1/presentation", expect.objectContaining({ synopsis: "Uma frase. Outra frase." }), { headers: { "If-Match": 1 } }))
        await waitFor(() => expect(saveButton().disabled).toBe(true))
        expect(text()).toBe("Uma frase. Outra frase.")
    })
    it("a gravação de outra janela durante o pedido vira conflito, e não é apagada pelo próximo salvamento", async () => {
        show()
        let answer = () => {}
        const other = { ...draft, synopsis: "Uma frase.", style: "Da outra janela" }
        api.put.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve(ok({ ...show({ revision: 2, draft: other }), saved: 1 })))))
        api.put.mockImplementationOnce(() => refuse(409, "REVISION_CONFLICT"))
        const view = await dialog()
        const saveButton = () => view.getByRole<HTMLButtonElement>("button", { name: "Salvar rascunho" })
        type(view, "Uma frase.")
        fireEvent.click(saveButton())
        await waitFor(() => expect(saveButton().disabled).toBe(true))
        type(view, "Uma frase. Outra frase.")
        await act(async () => answer())
        await waitFor(() => expect(saveButton().disabled).toBe(false))
        fireEvent.click(saveButton())
        await view.findByText(/O seu texto continua aqui, sem salvar/)
        expect(api.put).toHaveBeenLastCalledWith("/campaigns/c1/presentation", expect.anything(), { headers: { "If-Match": 1 } })
        expect(view.getByLabelText<HTMLTextAreaElement>("Sinopse").value).toBe("Uma frase. Outra frase.")
    })
    it("publicar depois de salvar não leva ao grupo o texto que outra janela gravou no meio", async () => {
        show()
        api.put.mockImplementationOnce(async () => ok({ ...show({ revision: 2, draft: { ...draft, synopsis: "Da outra janela" }, pending: true }), saved: 1 }))
        api.post.mockImplementationOnce(() => refuse(409, "REVISION_CONFLICT"))
        const view = await dialog()
        type(view, "O meu")
        fireEvent.click(view.getByRole("button", { name: "Publicar" }))
        await view.findByText(/Confira o texto atual antes de publicar/)
        expect(api.post).toHaveBeenCalledWith("/campaigns/c1/presentation/publish", {}, { headers: { "If-Match": 1 } })
        expect(view.getByLabelText<HTMLTextAreaElement>("Sinopse").value).toBe("Da outra janela")
        fireEvent.click(view.getByRole("button", { name: "Usar o texto salvo" }))
        await waitFor(() => expect(view.getByRole<HTMLButtonElement>("button", { name: "Publicar" }).disabled).toBe(false))
    })
    it("publicar não fecha a janela por cima do que foi escrito durante o pedido", async () => {
        const saved = { ...draft, synopsis: "A ilha some." }
        show({ revision: 1, draft: saved, pending: true })
        let answer = () => {}
        api.post.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve(ok(show({ revision: 1, draft: saved }, { ...published, synopsis: saved.synopsis }))))))
        const view = await dialog()
        fireEvent.click(view.getByRole("button", { name: "Publicar" }))
        await waitFor(() => expect(api.post).toHaveBeenCalledOnce())
        type(view, "A ilha some. E volta.")
        await act(async () => answer())
        await waitFor(() => expect(view.getByRole<HTMLButtonElement>("button", { name: "Publicar mudanças" }).disabled).toBe(false))
        expect(view.getByLabelText<HTMLTextAreaElement>("Sinopse").value).toBe("A ilha some. E volta.")
    })
    it("a sugestão da IA espera a escolha do mestre e nada é publicado sozinho", async () => {
        show({ revision: 1, draft: { ...draft, synopsis: "Meu texto" }, suggestion: { synopsis: "Texto da IA", style: "suspense" } })
        const view = await dialog()
        expect(view.getByLabelText<HTMLTextAreaElement>("Sinopse").value).toBe("Meu texto")
        fireEvent.click(view.getByRole("button", { name: "Usar sugestão" }))
        expect(view.getByLabelText<HTMLTextAreaElement>("Sinopse").value).toBe("Texto da IA")
        expect(view.getByLabelText<HTMLInputElement>("Estilo de jogo").value).toBe("suspense")
        for (const write of [api.post, api.put]) expect(write).not.toHaveBeenCalled()
    })
    it("com a IA indisponível, o motivo aparece e escrever à mão continua possível", async () => {
        show({ unavailable: "Configure o Estruturador de campanhas." })
        const view = await dialog()
        expect(view.getByText("Configure o Estruturador de campanhas.")).toBeTruthy()
        expect(view.getByRole<HTMLButtonElement>("button", { name: "Sugerir com IA" }).disabled).toBe(true)
        type(view, "À mão")
        expect(view.getByRole<HTMLButtonElement>("button", { name: "Publicar" }).disabled).toBe(false)
    })
    it("avisa quando o previsto mudou e retira a publicação só com confirmação", async () => {
        show({ revision: 1, draft: { ...draft, synopsis: published.synopsis }, outdated: true }, published)
        api.delete.mockImplementation(async () => ok(show({ revision: 1, draft: { ...draft, synopsis: published.synopsis }, pending: true })))
        const view = await dialog("Editar apresentação")
        expect(view.getByText(/Publique de novo para o grupo ver os dados atuais/)).toBeTruthy()
        fireEvent.click(view.getByRole("button", { name: "Retirar do convite e do lobby" }))
        expect(api.delete).not.toHaveBeenCalled()
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Retirar" }))
        await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/campaigns/c1/presentation/publish"))
    })
    it("fechar com texto não salvo pergunta antes de descartar", async () => {
        show()
        const view = await dialog()
        type(view, "Quase pronto")
        fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
        const question = within(await screen.findByRole("alertdialog"))
        fireEvent.click(question.getByRole("button", { name: "Descartar" }))
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
        expect(api.put).not.toHaveBeenCalled()
    })
})
