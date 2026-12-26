/** @vitest-environment happy-dom */
import { useEffect } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { renderWithQueryClient } from "../../test-utils"
import { CampaignScope } from "@/features/campaigns/components/call/CampaignCallProvider"
import { CampaignPage } from "@/features/campaigns/components/CampaignPage"
import { StoryAfterPlay } from "@/features/campaigns/components/conclusion/StoryChoice"
import { ConclusionPage } from "@/features/campaigns/components/conclusion/ConclusionPage"
import { CampaignJournalButton } from "@/features/campaigns/components/journal/JournalWindow"
import type { ConclusionDto, ConclusionItemDto, RecollectionDto, StoryDto } from "@/features/campaigns/conclusion/types"
import { EMPTY_DEFAULTS } from "@/features/campaigns/format/schema"
import { journalHref } from "@/features/campaigns/journal/links"
import type { JournalSummaryDto } from "@/features/campaigns/journal/types"
import type { Campaign, CampaignMember } from "@/features/campaigns/types"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), request: vi.fn() }))
import { emptyLobby } from "../lobby-api"
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/campanhas/c1", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/observability/umami", () => ({ trackCampaignAction: vi.fn() }))
vi.mock("@/features/campaigns/hooks/useCampaignMedia", () => ({ readMedia: vi.fn(async () => ({ items: [], more: false })) }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))

const ok = <T,>(data: T) => ({ data: { success: true, data } })
const failure = (status: number, error: string, code: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error, code } } })
const lost = () => Object.assign(new Error("Network Error"), { isAxiosError: true })
const [BIA, CAIO] = ["b".repeat(24), "c".repeat(24)]
const me: CampaignMember = { id: "m1", name: "Ana", role: "owner", userId: "u-ana", avatarUrl: null, primaryColor: "#ffaa00" }
const base: Campaign = { id: "c1", name: "Ilha", system: "dnd", description: "", ownerName: "Ana", members: [me], me, updatedAt: "2026-12-24T00:00:00.000Z", status: "active", coverUrl: null, accessVersion: 1, format: "campaign", defaults: EMPTY_DEFAULTS }
const storyOf = (over: Partial<StoryDto> = {}): StoryDto => ({ campaignId: "c1", status: "concluded", choice: "conclude", decidedAt: Date.parse("2026-12-24T12:00:00"), revision: 3, format: "campaign", canEdit: true, recording: false, ...over })
const itemOf = (over: Partial<ConclusionItemDto> = {}): ConclusionItemDto => ({ id: "i1", section: "summary", subject: null, origin: "master", edited: false, status: "draft", title: "O fim", body: "A ponte caiu.", sources: [], revision: 1, entry: null, ...over })
const lia = itemOf({ id: "i2", section: "epilogue", title: "Lia volta ao mar", body: "Lia compra um barco.", origin: "ai", subject: { kind: "character", id: "k1", name: "Lia", memberId: BIA }, sources: [{ kind: "entry", id: "e1", label: "Diário: O pacto", quote: "O duque fez um pacto.", readers: { mode: "master", memberIds: [] } }] })
const dtoOf = (over: Partial<ConclusionDto> = {}): ConclusionDto => ({
    story: storyOf(),
    run: { state: "idle", round: 0, failure: null, progress: null, finishedAt: null, left: 0, available: true, cost: { tokens: 0, brl: null, calls: 0, reused: 0 } as unknown as ConclusionDto["run"]["cost"] },
    items: [itemOf(), lia],
    characters: [{ id: "k1", name: "Lia", memberId: BIA }, { id: "k2", name: "Bruno", memberId: CAIO }],
    npcs: [{ id: "n1", name: "Duque Varn" }],
    players: [{ id: BIA, name: "Bia" }, { id: CAIO, name: "Caio" }],
    unreviewed: null,
    ...over,
})
const summaryOf = (over: Partial<JournalSummaryDto> = {}) =>
    ({ campaignId: "c1", name: "Ilha", color: "#8b5cf6", status: "active", canEdit: false, myMemberId: BIA, counts: { chapter: 0, character: 0, npc: 0, location: 0, faction: 0, quest: 0, item: 0, event: 0, relation: 0, reference: 0, clue: 0, secret: 0, encounter: 0, document: 0, notes: 0, images: 0 }, state: { scene: "", location: "", situation: "", pendingDecision: "", mentions: [], publishedAt: null }, activeQuests: [], ...over }) as unknown as JournalSummaryDto

let campaign: Campaign
let story: StoryDto
let dto: ConclusionDto
let summary: JournalSummaryDto
let recollection: () => Promise<{ data: unknown }>
beforeEach(() => {
    vi.clearAllMocks()
    window.location.hash = ""
    campaign = base
    dto = dtoOf()
    story = storyOf({ status: "ongoing", choice: null, decidedAt: null, revision: 0 })
    summary = summaryOf()
    recollection = async () => ok({ items: [] })
    http.get.mockImplementation(async (url: string) => {
        const lobby = emptyLobby(url)
        if (lobby) return lobby
        if (url === "/campaigns/c1/story") return ok(story)
        if (url === "/campaigns/c1/story/conclusion") return ok(dto)
        if (url === "/campaigns/c1/journal/summary") return ok(summary)
        if (url === "/campaigns/c1/journal/recollection") return recollection()
        if (url === "/campaigns/c1/journal/entries") return ok({ items: [], next: null })
        if (/copies|sources|pregens|subjects/.test(url)) return ok([])
        if (url.endsWith("/invite")) return ok({ token: "abc" })
        return ok(campaign)
    })
    http.request.mockImplementation(async ({ url, data }: { url: string; data?: { choice?: StoryDto["choice"] } }) => ok(url.endsWith("/choice") ? (story = { ...story, status: data!.choice === "conclude" ? "concluded" : "ongoing", choice: data!.choice!, revision: story.revision + 1 }) : dto))
})
const sent = (index = 0) => http.request.mock.calls[index]![0] as { url: string; method: string; data: unknown; headers: Record<string, string> }
let client: QueryClient
const Client = () => {
    const current = useQueryClient()
    useEffect(() => {
        client = current
    }, [current])
    return null
}
/** O tempo real avisou: a tela relê o final com a janela aberta. */
const refresh = () => act(() => client.invalidateQueries())
const page = async () => {
    renderWithQueryClient(
        <CampaignScope id="c1">
            <Client />
            <ConclusionPage campaignId="c1" />
        </CampaignScope>,
    )
    return screen.findByTestId("campaign-conclusion-page")
}
const dialog = () => within(screen.getByRole("dialog"))

describe("a decisão depois da partida", () => {
    const open = async () => {
        renderWithQueryClient(<StoryAfterPlay campaignId="c1" newTab />)
        return screen.findByRole("radiogroup", { name: "O que acontece com a história" })
    }

    it("diz o que cada escolha faz, não escolhe por ninguém e avisa que a gravação continua", async () => {
        story = { ...story, recording: true }
        const group = await open()
        const options = within(group).getAllByRole("radio")
        expect(options).toHaveLength(2)
        expect(options.every((option) => option.getAttribute("aria-checked") === "false" && document.getElementById(option.getAttribute("aria-describedby")!)?.textContent)).toBe(true)
        expect(screen.getByText(/A gravação está aberta e continua/)).toBeTruthy()
        expect(screen.getByRole<HTMLButtonElement>("button", { name: "Confirmar" }).disabled).toBe(true)
        expect(http.request).not.toHaveBeenCalled()
    })

    it("concluir leva ao final em outra aba, porque a mesa está aberta nesta", async () => {
        const group = await open()
        fireEvent.click(within(group).getAllByRole("radio")[1]!)
        fireEvent.click(screen.getByRole("button", { name: "Confirmar" }))
        const link = await screen.findByRole("link", { name: /Abrir o final da história/ })
        expect([link.getAttribute("href"), link.getAttribute("target")]).toEqual(["/campanhas/c1/final", "_blank"])
        expect(sent()).toMatchObject({ url: "/campaigns/c1/story/choice", method: "post", data: { choice: "conclude" }, headers: { "If-Match": "0" } })
    })

    it("sem resposta, tentar de novo é o mesmo pedido", async () => {
        const group = await open()
        fireEvent.click(within(group).getAllByRole("radio")[0]!)
        http.request.mockRejectedValueOnce(lost())
        fireEvent.click(screen.getByRole("button", { name: "Confirmar" }))
        await screen.findByRole("alert")
        fireEvent.click(screen.getByRole("button", { name: "Confirmar" }))
        await screen.findByText(/A história continua/)
        expect(sent(1).headers["X-Operation"]).toBe(sent(0).headers["X-Operation"])
    })
})

describe("no lobby", () => {
    it("o mestre da one-shot pode virar campanha e já rever o previsto", async () => {
        campaign = { ...base, format: "one_shot" }
        story = { ...story, format: "one_shot" }
        renderWithQueryClient(<CampaignPage campaignId="c1" />)
        fireEvent.click(await screen.findByRole("button", { name: "Concluir ou continuar" }))
        const group = await dialog().findByRole("radiogroup")
        const options = within(group).getAllByRole("radio")
        expect(options).toHaveLength(3)
        fireEvent.click(options[2]!)
        fireEvent.click(dialog().getByRole("button", { name: "Confirmar" }))
        fireEvent.click(await dialog().findByRole("button", { name: /Rever sessões, duração e nível/ }))
        expect(sent().data).toEqual({ choice: "campaign" })
        expect(await screen.findByLabelText(/Nome da campanha/)).toBeTruthy()
    })

    it("o jogador não vê a decisão nem o selo", async () => {
        campaign = { ...base, me: { ...me, role: "player" } }
        renderWithQueryClient(<CampaignPage campaignId="c1" />)
        await screen.findByTestId("campaign-journal-button")
        expect(screen.queryByRole("button", { name: "Concluir ou continuar" })).toBeNull()
        expect(screen.queryByText(/História concluída|Final da história/)).toBeNull()
    })
})

describe("a página do final", () => {
    it("carrega com esqueleto, e a falha oferece nova tentativa", async () => {
        http.get.mockImplementationOnce(async () => ok(campaign)).mockImplementationOnce(async () => Promise.reject(failure(500, "Falhou.", "INTERNAL")))
        await page()
        fireEvent.click(await screen.findByRole("button", { name: /Tentar/ }))
        expect(await screen.findByRole("article", { name: "O fim" })).toBeTruthy()
    })

    it("vazia, diz o que falta em cada parte e deixa escrever sem IA", async () => {
        dto = dtoOf({ items: [], characters: [], run: { ...dtoOf().run, available: false } })
        await page()
        expect(await screen.findByText("Nenhum personagem na campanha ainda.")).toBeTruthy()
        expect(screen.getByRole<HTMLButtonElement>("button", { name: "Sugerir com IA" }).disabled).toBe(true)
        fireEvent.click(screen.getByRole("button", { name: "Escrever: Resumo final" }))
        expect(dialog().getByLabelText("Título")).toBeTruthy()
    })

    it("o jogador que abre o endereço não vê texto nenhum, nem os pede", async () => {
        campaign = { ...base, me: { ...me, role: "player" } }
        renderWithQueryClient(
            <CampaignScope id="c1">
                <ConclusionPage campaignId="c1" />
            </CampaignScope>,
        )
        expect(await screen.findByText("Só o mestre escreve o final")).toBeTruthy()
        expect(http.get.mock.calls.some(([url]) => String(url).includes("/story"))).toBe(false)
    })

    it("mostra a origem da sugestão e diz que o epílogo foi imaginado", async () => {
        await page()
        const card = within(await screen.findByRole("article", { name: "Lia volta ao mar" }))
        expect(card.getByText("Sugestão da IA")).toBeTruthy()
        expect(card.getByText(/foi imaginado pela IA/)).toBeTruthy()
        expect(card.getByText("“O duque fez um pacto.”")).toBeTruthy()
        expect(card.getByText("Só você vê")).toBeTruthy()
    })

    it("o que falhou ao salvar continua escrito, e fechar pede confirmação", async () => {
        await page()
        fireEvent.click(await screen.findByRole("button", { name: "Corrigir O fim" }))
        const body = dialog().getByLabelText<HTMLTextAreaElement>("Texto")
        fireEvent.change(body, { target: { value: "A ponte ruiu." } })
        http.request.mockRejectedValueOnce(lost())
        fireEvent.click(dialog().getByRole("button", { name: "Salvar" }))
        expect((await screen.findByRole("alert")).textContent).toContain("continua aqui")
        expect(body.value).toBe("A ponte ruiu.")
        fireEvent.click(dialog().getByRole("button", { name: "Cancelar" }))
        expect(await screen.findByRole("alertdialog")).toBeTruthy()
        expect(sent()).toMatchObject({ url: "/campaigns/c1/story/items/i1", method: "put", headers: { "If-Match": "1" } })
    })

    it("mudou em outra janela: não sobrescreve sem o mestre decidir", async () => {
        await page()
        fireEvent.click(await screen.findByRole("button", { name: "Corrigir O fim" }))
        fireEvent.change(dialog().getByLabelText("Texto"), { target: { value: "O meu." } })
        dto = dtoOf({ items: [itemOf({ body: "O da outra.", revision: 2 }), lia] })
        http.request.mockRejectedValueOnce(failure(409, "Mudou.", "REVISION_CONFLICT"))
        fireEvent.click(dialog().getByRole("button", { name: "Salvar" }))
        fireEvent.click(await screen.findByRole("button", { name: "Manter o meu" }))
        fireEvent.click(dialog().getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(http.request).toHaveBeenCalledTimes(2))
        expect(sent(1)).toMatchObject({ data: { title: "O fim", body: "O meu." }, headers: { "If-Match": "2" } })
        expect(sent(1).headers["X-Operation"]).not.toBe(sent(0).headers["X-Operation"])
    })

    describe("a rodada nova troca a sugestão que está sendo corrigida", () => {
        const wave = itemOf({ id: "i3", section: "consequence", title: "Ravena isolada", body: "Ninguém cruza o rio.", origin: "ai" })
        const edit = async (title: string, items: ConclusionItemDto[]) => {
            dto = dtoOf({ items: [lia, wave] })
            await page()
            fireEvent.click(await screen.findByRole("button", { name: `Corrigir ${title}` }))
            fireEvent.change(dialog().getByLabelText("Texto"), { target: { value: "O meu." } })
            dto = dtoOf({ items })
            await refresh()
            expect((await screen.findByRole("alert")).textContent).toContain("continua aqui")
            expect(dialog().getByLabelText<HTMLTextAreaElement>("Texto").value).toBe("O meu.")
            expect(dialog().getByRole<HTMLButtonElement>("button", { name: "Salvar" }).disabled).toBe(true)
        }
        const next = { ...lia, id: "i9", title: "Lia parte", body: "Lia some no mar.", revision: 4 }

        it("o epílogo é salvo no lugar da sugestão nova, só depois de o mestre confirmar", async () => {
            await edit("Lia volta ao mar", [next, wave])
            fireEvent.click(dialog().getByRole("button", { name: "Manter o meu" }))
            fireEvent.click(dialog().getByRole("button", { name: "Salvar" }))
            await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
            expect(http.request).toHaveBeenCalledTimes(1)
            expect(sent()).toMatchObject({ url: "/campaigns/c1/story/items/i9", method: "put", data: { title: "Lia volta ao mar", body: "O meu." }, headers: { "If-Match": "4" } })
        })

        it("ou o mestre fica com a sugestão nova", async () => {
            await edit("Lia volta ao mar", [next, wave])
            fireEvent.click(dialog().getByRole("button", { name: "Usar o que está lá" }))
            expect(dialog().getByLabelText<HTMLTextAreaElement>("Texto").value).toBe("Lia some no mar.")
            expect(http.request).not.toHaveBeenCalled()
        })

        it("se a sugestão nova já foi publicada, o texto fica para copiar e a correção é no Diário", async () => {
            await edit("Lia volta ao mar", [{ ...next, status: "published", entry: { id: "e9", kind: "event", visibility: { mode: "members", memberIds: [BIA] } } }, wave])
            expect(dialog().queryByRole("button", { name: /Manter o meu|Usar o que está lá/ })).toBeNull()
            const link = dialog().getByRole("link", { name: /Abrir no Diário/ })
            expect([link.getAttribute("href"), link.getAttribute("target")]).toEqual([expect.stringContaining("#entrada-e9"), "_blank"])
            fireEvent.submit(dialog().getByLabelText("Texto").closest("form")!)
            expect(http.request).not.toHaveBeenCalled()
        })

        it("sem uma sugestão no mesmo lugar, o texto é guardado como novo", async () => {
            await edit("Ravena isolada", [lia, { ...wave, id: "i8", title: "O rio sobe" }])
            fireEvent.click(dialog().getByRole("button", { name: "Guardar como um texto novo" }))
            fireEvent.click(dialog().getByRole("button", { name: "Salvar" }))
            await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
            expect(sent()).toMatchObject({ url: "/campaigns/c1/story/items", method: "post", data: { section: "consequence", subject: null, title: "Ravena isolada", body: "O meu." } })
        })
    })

    it("o texto aberto foi publicado em outra janela e já mudou de tipo: a correção é na aba do Diário em que ele está", async () => {
        await page()
        fireEvent.click(await screen.findByRole("button", { name: "Corrigir O fim" }))
        fireEvent.change(dialog().getByLabelText("Texto"), { target: { value: "O meu." } })
        dto = dtoOf({ items: [itemOf({ status: "published", revision: 2, entry: { id: "e8", kind: "event", visibility: { mode: "party", memberIds: [] } } }), lia] })
        await refresh()
        // O resumo nasce capítulo; o mestre o passou para acontecimento.
        const moved = journalHref("c1", { entryId: "e8", kind: "event" })
        expect(moved).not.toBe(journalHref("c1", { entryId: "e8", kind: "chapter" }))
        expect((await dialog().findByRole("link", { name: /Abrir no Diário/ })).getAttribute("href")).toBe(moved)
        expect(screen.getByText(/Corrigir ou mudar quem vê no Diário/).closest("a")!.getAttribute("href")).toBe(moved)
        expect(dialog().queryByRole("button", { name: "Manter o meu" })).toBeNull()
        expect(dialog().getByRole<HTMLButtonElement>("button", { name: "Salvar" }).disabled).toBe(true)
        expect(dialog().getByLabelText<HTMLTextAreaElement>("Texto").value).toBe("O meu.")
    })

    it("a rodada nova ocupa o lugar do texto que o mestre escreve do zero: ele escolhe qual fica", async () => {
        dto = dtoOf({ items: [] })
        await page()
        fireEvent.click(await screen.findByRole("button", { name: "Escrever o de Lia" }))
        fireEvent.change(dialog().getByLabelText("Texto"), { target: { value: "O meu." } })
        dto = dtoOf({ items: [lia] })
        await refresh()
        fireEvent.click(await screen.findByRole("button", { name: "Manter o meu" }))
        fireEvent.click(dialog().getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
        expect(sent()).toMatchObject({ url: "/campaigns/c1/story/items/i2", method: "put", data: { title: "Epílogo de Lia", body: "O meu." }, headers: { "If-Match": "1" } })
    })

    it("a IA falhou: diz o motivo, oferece nova tentativa e não trava os textos", async () => {
        dto = dtoOf({ run: { ...dtoOf().run, state: "failed", failure: "provider", round: 1 } })
        await page()
        fireEvent.click(await screen.findByRole("button", { name: "Tentar de novo" }))
        await waitFor(() => expect(sent().url).toBe("/campaigns/c1/story/propose"))
        expect(screen.getByRole<HTMLButtonElement>("button", { name: "Corrigir O fim" })).toBeTruthy()
    })

    it("o erro de um botão da lista aparece sem apagar nada", async () => {
        await page()
        http.request.mockRejectedValueOnce(failure(409, "Este texto mudou.", "REVISION_CONFLICT"))
        fireEvent.click(await screen.findByRole("button", { name: "Descartar O fim" }))
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Este texto mudou."))
        expect(screen.getByRole("article", { name: "O fim" })).toBeTruthy()
    })

    it("em andamento, mostra a decisão e guarda os textos; arquivada, só consulta", async () => {
        dto = dtoOf({ story: storyOf({ status: "ongoing", choice: "continue" }) })
        await page()
        expect(await screen.findByText("A história está em andamento")).toBeTruthy()
        expect(screen.getByRole("article", { name: "O fim" })).toBeTruthy()
        expect(screen.queryByRole("button", { name: /Publicar|Corrigir|Sugerir/ })).toBeNull()
    })

    it("arquivada, nada muda", async () => {
        dto = dtoOf({ story: storyOf({ canEdit: false }) })
        await page()
        expect(await screen.findByText(/disponível só para consulta/)).toBeTruthy()
        expect(screen.queryByRole("button", { name: /Publicar|Corrigir|Descartar|Escrever|Sugerir|Mudar de ideia/ })).toBeNull()
    })
})

describe("publicar", () => {
    const open = async () => {
        await page()
        fireEvent.click(await screen.findByRole("button", { name: "Publicar vários (2)" }))
        return dialog()
    }
    const reading = () => dialog().getByRole("region", { name: "Quem vai ler" }).textContent!

    it("sugere o jogador do personagem, mostra o que cada pessoa vai ler e avisa do segredo", async () => {
        const modal = await open()
        expect(reading()).toContain("Bia vai ler: O fim e Lia volta ao mar")
        expect(reading()).toContain("Caio vai ler: O fim")
        expect(modal.getByText(/Baseado em “Diário: O pacto”, que Bia ainda não pode ler/)).toBeTruthy()
        expect(http.request).not.toHaveBeenCalled()
        fireEvent.click(modal.getByRole("button", { name: "Publicar 2 textos" }))
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
        expect(sent().data).toEqual({ items: [{ id: "i1", revision: 1, audience: { mode: "party", memberIds: [] } }, { id: "i2", revision: 1, audience: { mode: "members", memberIds: [BIA] } }] })
    })

    it("sem destinatário não publica; o texto desmarcado fica de fora", async () => {
        const modal = await open()
        fireEvent.click(modal.getByRole("checkbox", { name: "Bia lê Lia volta ao mar" }))
        expect(modal.getByRole<HTMLButtonElement>("button", { name: "Publicar 2 textos" }).disabled).toBe(true)
        fireEvent.click(modal.getByRole("checkbox", { name: "Publicar Lia volta ao mar" }))
        expect(reading()).not.toContain("Lia volta ao mar")
        fireEvent.click(modal.getByRole("button", { name: "Publicar" }))
        await waitFor(() => expect(http.request).toHaveBeenCalled())
        expect((sent().data as { items: unknown[] }).items).toHaveLength(1)
    })

    it("personagem sem jogador não vira texto do grupo sozinho", async () => {
        dto = dtoOf({ items: [{ ...lia, subject: { ...lia.subject!, memberId: null } }] })
        await page()
        fireEvent.click(await screen.findByRole("button", { name: "Publicar Lia volta ao mar" }))
        expect(dialog().getByText("Este personagem está sem jogador. Escolha quem lê.")).toBeTruthy()
        expect(dialog().getByRole<HTMLButtonElement>("button", { name: "Publicar" }).disabled).toBe(true)
        expect(reading()).toContain("Ninguém, por enquanto")
    })

    it("a falha mantém a janela e as escolhas, e repetir usa o mesmo pedido", async () => {
        const modal = await open()
        fireEvent.click(modal.getByRole("checkbox", { name: "Caio lê Lia volta ao mar" }))
        http.request.mockRejectedValueOnce(lost())
        fireEvent.click(modal.getByRole("button", { name: "Publicar 2 textos" }))
        await modal.findByRole("alert")
        expect(reading()).toContain("Caio vai ler: O fim e Lia volta ao mar")
        fireEvent.click(modal.getByRole("button", { name: "Publicar 2 textos" }))
        await waitFor(() => expect(http.request).toHaveBeenCalledTimes(2))
        expect(sent(1).headers["X-Operation"]).toBe(sent(0).headers["X-Operation"])
    })
})

describe("publicar, com a lista mudando", () => {
    const open = async () => {
        await page()
        fireEvent.click(await screen.findByRole("button", { name: "Publicar vários (2)" }))
        return dialog()
    }
    const submit = (name = "Publicar 2 textos") => dialog().getByRole<HTMLButtonElement>("button", { name })
    type Sent = { items: { id: string; revision: number; audience: { mode: string; memberIds: string[] } }[] }

    it("um texto mudado em outra janela é conferido ali mesmo, e as escolhas ficam", async () => {
        const modal = await open()
        fireEvent.click(modal.getByRole("checkbox", { name: "Caio lê Lia volta ao mar" }))
        dto = dtoOf({ items: [itemOf({ title: "O fim de tudo", body: "A ponte sumiu.", revision: 2 }), lia] })
        http.request.mockRejectedValueOnce(failure(409, "Mudou.", "REVISION_CONFLICT"))
        fireEvent.click(submit())
        const confirm = await modal.findByRole("button", { name: "Publicar a versão atual de O fim de tudo" })
        expect(modal.getByText("A ponte sumiu.")).toBeTruthy()
        expect(submit().disabled).toBe(true)
        fireEvent.click(confirm)
        await waitFor(() => expect(modal.queryByRole("alert")).toBeNull())
        fireEvent.click(submit())
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
        expect((sent(1).data as Sent).items).toEqual([
            { id: "i1", revision: 2, audience: { mode: "party", memberIds: [] } },
            { id: "i2", revision: 1, audience: { mode: "members", memberIds: [BIA, CAIO] } },
        ])
    })

    describe("a resposta se perdeu", () => {
        const published = (item: ConclusionItemDto): ConclusionItemDto => ({ ...item, status: "published", revision: 2, entry: { id: `e-${item.id}`, kind: "event", visibility: { mode: "party", memberIds: [] } } })
        const dropped = async (over: Partial<ConclusionDto>) => {
            const modal = await open()
            dto = dtoOf(over)
            http.request.mockRejectedValueOnce(lost())
            fireEvent.click(submit())
            expect((await modal.findByRole("alert")).textContent).toContain("Não deu para confirmar")
            await refresh()
            return modal
        }

        it("e a publicação valeu: repetir o mesmo pedido confirma, sem desmarcar nada", async () => {
            // Além de publicados, um destinatário saiu depois: nada disso muda o que já foi pedido.
            const modal = await dropped({ items: [published(itemOf()), published(lia)], players: [{ id: CAIO, name: "Caio" }] })
            expect(modal.queryByText(/não está mais entre os rascunhos|saiu da campanha/)).toBeNull()
            expect(submit().disabled).toBe(false)
            fireEvent.click(submit())
            await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
            expect(sent(1).data).toEqual(sent(0).data)
            expect(sent(1).headers["X-Operation"]).toBe(sent(0).headers["X-Operation"])
        })

        it("e a publicação não valeu: a recusa do servidor volta a pedir a conferência", async () => {
            const modal = await dropped({ items: [itemOf({ body: "A ponte sumiu.", revision: 2 }), lia] })
            http.request.mockRejectedValueOnce(failure(409, "Mudou.", "REVISION_CONFLICT"))
            fireEvent.click(submit())
            expect(await modal.findByRole("button", { name: "Publicar a versão atual de O fim" })).toBeTruthy()
            expect(submit().disabled).toBe(true)
        })

        it("e o mestre mudou as escolhas: já é outro pedido, com as regras de sempre", async () => {
            const modal = await dropped({ items: [published(itemOf()), lia] })
            fireEvent.click(modal.getByRole("checkbox", { name: "Caio lê Lia volta ao mar" }))
            expect(await modal.findByText(/não está mais entre os rascunhos/)).toBeTruthy()
            expect(submit().disabled).toBe(true)
        })
    })

    it("o que não dá mais para publicar sai do lote quando o mestre o desmarca", async () => {
        const modal = await open()
        dto = dtoOf({ items: [itemOf({ status: "discarded", revision: 2 }), lia] })
        await refresh()
        expect(await modal.findByText(/Este texto não está mais entre os rascunhos/)).toBeTruthy()
        expect(submit().disabled).toBe(true)
        fireEvent.click(modal.getByRole("checkbox", { name: "Publicar O fim" }))
        fireEvent.click(submit("Publicar"))
        await waitFor(() => expect(http.request).toHaveBeenCalled())
        expect((sent().data as Sent).items.map((item) => item.id)).toEqual(["i2"])
    })

    it("um destinatário que saiu segura o lote até o mestre tirá-lo", async () => {
        const modal = await open()
        fireEvent.click(modal.getByRole("checkbox", { name: "Caio lê Lia volta ao mar" }))
        dto = dtoOf({ players: [{ id: BIA, name: "Bia" }] })
        await refresh()
        expect(await modal.findByText(/Caio saiu da campanha/)).toBeTruthy()
        expect(submit().disabled).toBe(true)
        fireEvent.submit(submit().closest("form")!)
        expect(http.request).not.toHaveBeenCalled()
        fireEvent.click(modal.getByRole("checkbox", { name: "Caio lê Lia volta ao mar" }))
        fireEvent.click(submit())
        await waitFor(() => expect(http.request).toHaveBeenCalled())
        expect((sent().data as Sent).items[1]!.audience).toEqual({ mode: "members", memberIds: [BIA] })
    })
})

describe("a Recordação no Diário", () => {
    const text = (id: string, title: string): RecollectionDto["items"][number]["entry"] => ({ id, kind: "event", status: null, title, body: `${title}.`, tags: [], aliases: [], relations: [], attachments: [], subject: null, portraitUrl: null, mentions: [], images: [], details: null, sources: [], timeline: null, publishedAt: "2026-12-24T10:00:00.000Z" }) as unknown as RecollectionDto["items"][number]["entry"]
    const open = async () => {
        renderWithQueryClient(<CampaignJournalButton campaignId="c1" />)
        fireEvent.click(screen.getByTestId("campaign-journal-button"))
        const modal = within(await screen.findByRole("dialog"))
        await modal.findByRole("tab", { name: /Capítulos/ })
        return modal
    }

    it("quem não tem nada do final não vê a aba", async () => {
        expect((await open()).queryByRole("tab", { name: "Recordação" })).toBeNull()
    })

    it("abre pelo epílogo de quem lê", async () => {
        summary = summaryOf({ recollection: true })
        recollection = async () => ok({ items: [{ section: "epilogue", mine: true, entry: text("e2", "Lia volta ao mar") }, { section: "summary", mine: false, entry: text("e1", "O fim") }] })
        const modal = await open()
        fireEvent.click(modal.getByRole("tab", { name: "Recordação" }))
        await modal.findByTestId("journal-recollection")
        expect(modal.getAllByRole("region").map((region) => region.getAttribute("aria-label")).filter((label) => /epílogo|Resumo/i.test(label ?? ""))).toEqual(["O epílogo do seu personagem", "Resumo final"])
    })

    it("sem acesso, o que estava guardado sai da tela", async () => {
        summary = summaryOf({ recollection: true })
        recollection = async () => Promise.reject(failure(404, "Campanha não encontrada.", "NOT_FOUND"))
        const modal = await open()
        fireEvent.click(modal.getByRole("tab", { name: "Recordação" }))
        expect(await modal.findByText("Campanha não encontrada.")).toBeTruthy()
        expect(modal.queryByTestId("journal-recollection")).toBeNull()
    })
})
