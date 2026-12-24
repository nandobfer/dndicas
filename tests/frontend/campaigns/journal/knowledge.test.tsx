/** @vitest-environment happy-dom */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useQuery } from "@tanstack/react-query"
import { renderWithQueryClient } from "../../test-utils"
import type { EntryKnowledgeDto, JournalKnowledgeDto, MasterKnowledgeDto } from "@/features/campaigns/journal/knowledge"
import type { ChronologyDto, ChronologyEventDto, JournalEntryDto, JournalSummaryDto } from "@/features/campaigns/journal/types"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
const pusher = vi.hoisted(() => ({ handlers: new Map<string, Set<(event: unknown) => void>>() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/campanhas/c1/diario", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u1", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => {
    const channel = {
        bind: (name: string, fn: (event: unknown) => void) => pusher.handlers.set(name, (pusher.handlers.get(name) ?? new Set()).add(fn)),
        unbind: (name: string, fn: (event: unknown) => void) => pusher.handlers.get(name)?.delete(fn),
    }
    const connection = { bind: vi.fn(), unbind: vi.fn(), state: "connected" }
    return { isPusherClientAvailable: () => true, acquireChannel: () => channel, releaseChannel: vi.fn(), getPusherClient: () => ({ connection }) }
})
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), api: http }))
vi.mock("@/features/campaigns/components/journal/editor/JournalMarkdownEditor", () => ({
    JournalMarkdownEditor: ({ label, value, onChange }: { label: string; value: string; onChange: (text: string) => void }) => <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />,
}))

const { CampaignJournalPage } = await import("@/features/campaigns/components/journal/JournalPage")
const { CampaignJournalButton } = await import("@/features/campaigns/components/journal/JournalWindow")
const { useCampaignRealtime } = await import("@/features/campaigns/hooks/useCampaignRealtime")
const { CAMPAIGN_EVENTS } = await import("@/features/campaigns/constants")

const ok = <T,>(data: T) => ({ data: { success: true, data } })
const failure = (status: number, error = "falhou") => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error } } })
const E = "a".repeat(24)
const [ANA, BRUNO] = ["1".repeat(24), "2".repeat(24)]
const counts = { chapter: 1, character: 0, npc: 0, location: 0, faction: 0, quest: 0, item: 0, event: 0, relation: 0, reference: 0, clue: 0, secret: 0, encounter: 0, document: 0, notes: 0, images: 0 }

const known = (over: Partial<JournalKnowledgeDto> = {}): JournalKnowledgeDto => ({ id: "k1", kind: "fact", text: "Mirella trai o grupo.", mentions: [], shown: "confirmed", believer: null, identity: null, discovery: { how: "Leu a carta", session: { id: "s2", startedAt: Date.parse("2026-12-02T15:00:00Z") }, at: "2026-12-02T15:00:00.000Z", who: "you", names: [] }, ...over })
const entryOf = (over: Partial<JournalEntryDto> = {}): JournalEntryDto => ({ id: E, kind: "chapter", status: null, title: "Mirella", body: "Guia do grupo.", tags: [], aliases: [], relations: [], attachments: [], subject: null, portraitUrl: null, mentions: [], images: [], details: null, sources: [], timeline: null, publishedAt: null, ...over })
const masterOf = (mode: "party" | "members" | "master" = "members", memberIds = [ANA]): JournalEntryDto["master"] => ({ visibility: { mode, memberIds }, pending: false, happened: false, revision: 4, secretAliases: ["A Víbora"], unseen: [], portraitFailed: false })
const item = (over: Partial<MasterKnowledgeDto> = {}): MasterKnowledgeDto => ({
    id: "k1", entryId: E, kind: "fact", text: "Mirella trai o grupo.", mentions: [], identity: null, identityName: null, identityNow: null, shown: "rumor", believer: null, truth: "false", npcs: [],
    grants: [{ to: ANA, how: "Leu a carta", by: [], session: null, at: "2026-12-02T15:00:00.000Z" }], waiting: [],
    history: [{ at: "2026-12-02T15:00:00.000Z", by: "Mestre", action: "create", added: [ANA], removed: [] }], revision: 3, updatedAt: "2026-12-02T15:00:00.000Z", ...over,
})
const event = (id: string, title: string, over: Partial<ChronologyEventDto> = {}): ChronologyEventDto => ({ id, kind: "event", title, status: null, portraitUrl: null, shown: "then", label: "", excerpt: "", ...over })

let owner: boolean
let knowledge: EntryKnowledgeDto
let entry: (as?: string) => JournalEntryDto
let chronology: (cursor?: string) => ChronologyDto
let broken: boolean
let blocked: boolean
const summaryOf = (canEdit: boolean): JournalSummaryDto => ({ campaignId: "c1", name: "Brumas", color: "#8b5cf6", status: "active", canEdit, myMemberId: canEdit ? "gm" : ANA, counts, state: { scene: "", location: "", situation: "", pendingDecision: "", mentions: [], publishedAt: null }, activeQuests: [], ...(canEdit ? { members: [{ memberId: ANA, name: "Ana", ...(blocked ? { blocked: true } : {}) }, { memberId: BRUNO, name: "Bruno" }] } : {}) }) as JournalSummaryDto
const urls = () => http.get.mock.calls.map(([url, config]) => [url, config?.params?.as ?? null] as [string, string | null])

beforeEach(() => {
    vi.clearAllMocks()
    pusher.handlers.clear()
    window.location.hash = ""
    owner = true
    broken = false
    blocked = false
    entry = (as) => entryOf(owner && !as ? { master: masterOf() } : {})
    knowledge = { revision: 4, readers: null, items: [item()], known: [], sessions: [{ id: "s2", title: "O baile", startedAt: Date.parse("2026-12-02T15:00:00Z") }] }
    chronology = () => ({ sessions: [], others: null, next: null })
    http.get.mockImplementation(async (url: string, config?: { params?: Record<string, string> }) => {
        const as = config?.params?.as
        if (broken) throw failure(503)
        if (url.endsWith("/journal/summary")) return ok(summaryOf(owner && !as))
        if (url.endsWith("/journal/entries")) return ok({ items: [entry(as)], next: null })
        if (url.endsWith("/knowledge")) return ok(knowledge)
        if (url.endsWith("/chronology")) return ok(chronology(config?.params?.cursor))
        if (url.endsWith(`/entries/${E}`)) return ok(entry(as))
        throw failure(404)
    })
})

const open = async () => {
    renderWithQueryClient(<CampaignJournalPage campaignId="c1" />)
    return screen.findByTestId(`journal-entry-${E}`)
}
const section = async () => {
    const card = await open()
    fireEvent.click(within(card).getByRole("button", { name: /O que se sabe/ }))
    return card
}

describe("mestre", () => {
    it("vê a verdade, quem recebeu e o histórico, e só busca o registro ao abrir a seção", async () => {
        const card = await open()
        expect(urls().some(([url]) => url.endsWith("/knowledge"))).toBe(false)
        fireEvent.click(within(card).getByRole("button", { name: /O que se sabe/ }))
        const row = await within(card).findByTestId("master-knowledge-k1")
        expect(within(row).getByText("Falsa")).toBeTruthy()
        expect(await within(within(row).getByRole("list", { name: "Quem recebeu" })).findByText("Ana")).toBeTruthy()
        fireEvent.click(within(row).getByRole("button", { name: /Histórico/ }))
        expect(within(row).getByText("Passou a saber: Ana")).toBeTruthy()
    })

    it("a outra descoberta de quem recebeu aparece ao mestre, cada uma com a data de registro quando não há sessão", async () => {
        const [grant] = item().grants
        knowledge = { ...knowledge, items: [item({ grants: [{ ...grant!, also: [{ how: "Viu a carta queimar", by: [ANA], session: null, at: "2026-12-04T15:00:00.000Z" }, { how: "Ouviu no baile", by: [], session: { id: "s2", startedAt: Date.parse("2026-12-03T15:00:00Z") }, at: "2026-12-05T15:00:00.000Z" }] }] })] }
        const card = await section()
        const list = within(await within(card).findByTestId("master-knowledge-k1")).getByRole("list", { name: "Quem recebeu" })
        await waitFor(() => expect(list.textContent).toBe("Ana · Leu a carta · Registrada em 02/12/2026Também registrada · Viu a carta queimar · Registrada em 04/12/2026 · por AnaTambém registrada · Ouviu no baile · 03/12/2026"))
    })

    it("revelar pede destinatário, avisa quem não vê a entrada e só a libera junto quando o mestre liga", async () => {
        http.post.mockResolvedValue(ok(knowledge))
        const card = await section()
        fireEvent.click(await within(card).findByRole("button", { name: /Revelar informação/ }))
        const dialog = await screen.findByTestId("knowledge-dialog")
        const send = () => within(dialog).getByRole("button", { name: /^(Revelar|Guardar só para mim)$/ }) as HTMLButtonElement
        expect(send().disabled).toBe(true)
        fireEvent.change(within(dialog).getByLabelText("Informação"), { target: { value: "Ela mente." } })
        expect(send().textContent).toContain("Guardar só para mim")
        fireEvent.click(within(within(dialog).getByRole("list", { name: "Destinatários" })).getByLabelText("Bruno"))
        expect(within(dialog).getByText(/Bruno ainda não vê “Mirella”/)).toBeTruthy()
        fireEvent.click(within(dialog).getByRole("switch", { name: /Liberar a entrada junto/ }))
        expect(http.post).not.toHaveBeenCalled()
        fireEvent.click(send())
        await waitFor(() => expect(screen.queryByTestId("knowledge-dialog")).toBeNull())
        const [url, body, config] = http.post.mock.calls[0]!
        expect(url).toBe(`/campaigns/c1/journal/entries/${E}/knowledge`)
        expect(body).toMatchObject({ release: 4, knowledge: { kind: "fact", text: "Ela mente.", grants: [{ to: BRUNO }] } })
        expect(config.headers["X-Operation"]).toMatch(/^[0-9a-f-]{36}$/)
    })

    it("a conferência mostra o que a pessoa lê e some quando o texto muda", async () => {
        http.post.mockResolvedValue(ok({ visible: true, item: known({ text: "Ela mente." }), warnings: ["“A Víbora” é um apelido secreto e aparece como [oculto]."] }))
        const card = await section()
        fireEvent.click(await within(card).findByRole("button", { name: /Corrigir/ }))
        const dialog = await screen.findByTestId("knowledge-dialog")
        fireEvent.click(within(dialog).getByRole("button", { name: "O que Ana lê" }))
        const preview = await within(dialog).findByTestId("knowledge-preview")
        expect(preview.textContent).toContain("Ela mente.")
        expect(preview.textContent).toContain("apelido secreto")
        fireEvent.change(within(dialog).getByLabelText("Informação"), { target: { value: "Outra coisa." } })
        expect(within(dialog).queryByTestId("knowledge-preview")).toBeNull()
    })

    it("num conflito, o texto fica e só vai por cima depois de o mestre aceitar a versão atual", async () => {
        http.patch.mockRejectedValueOnce(failure(409)).mockResolvedValueOnce(ok(knowledge))
        const card = await section()
        fireEvent.click(await within(card).findByRole("button", { name: /Corrigir/ }))
        const dialog = await screen.findByTestId("knowledge-dialog")
        fireEvent.change(within(dialog).getByLabelText("Informação"), { target: { value: "Versão nova." } })
        knowledge = { ...knowledge, items: [item({ text: "De outra aba.", revision: 7 })] }
        fireEvent.click(within(dialog).getByRole("button", { name: "Salvar" }))
        fireEvent.click(await within(dialog).findByRole("button", { name: /Salvar por cima/ }))
        await waitFor(() => expect(within(dialog).queryByRole("alert")).toBeNull())
        expect((within(dialog).getByLabelText("Informação") as HTMLTextAreaElement).value).toBe("Versão nova.")
        fireEvent.click(within(dialog).getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(http.patch).toHaveBeenCalledTimes(2))
        expect(http.patch.mock.calls.map(([, , config]) => config.headers["If-Match"])).toEqual(["3", "7"])
    })

    it("retirar pede confirmação e diz de quem", async () => {
        http.post.mockResolvedValue(ok({ ...knowledge, items: [item({ grants: [] })] }))
        const card = await section()
        fireEvent.click(await within(card).findByRole("button", { name: /Retirar/ }))
        const dialog = await screen.findByRole("alertdialog")
        expect(http.post).not.toHaveBeenCalled()
        fireEvent.click(within(dialog).getByRole("button", { name: "Retirar" }))
        await waitFor(() => expect(http.post).toHaveBeenCalledWith(`/campaigns/c1/journal/entries/${E}/knowledge/k1/revoke`, { from: "all" }, { headers: expect.objectContaining({ "If-Match": "3" }) }))
    })

    it("do que é do grupo todo, dá para tirar só uma pessoa, vendo quantos perdem e quantos mantêm", async () => {
        http.post.mockResolvedValue(ok(knowledge))
        knowledge = { ...knowledge, items: [item({ grants: [{ to: "party", how: "", by: [], session: null, at: "2026-12-02T15:00:00.000Z" }] })] }
        const card = await section()
        fireEvent.click(await within(card).findByRole("button", { name: /Retirar/ }))
        const dialog = await screen.findByRole("alertdialog")
        expect(dialog.textContent).toContain("2 jogadores perdem o acesso e 0 mantêm")
        fireEvent.click(within(dialog).getByLabelText("Ana"))
        expect((within(dialog).getByRole("checkbox", { name: "Grupo todo" }) as HTMLInputElement).checked).toBe(false)
        expect(dialog.textContent).toContain("1 jogador perde o acesso e 1 mantém")
        fireEvent.click(within(dialog).getByRole("button", { name: "Retirar" }))
        await waitFor(() => expect(http.post).toHaveBeenCalledWith(`/campaigns/c1/journal/entries/${E}/knowledge/k1/revoke`, { from: [BRUNO] }, expect.anything()))
    })

    it.each([
        ["sem acesso à campanha", true, null],
        ["que não vê a entrada", false, [BRUNO]],
    ] as const)("retirar conta só quem lê hoje: tirar de alguém %s não tira nada de ninguém", async (_name, without, readers) => {
        http.post.mockResolvedValue(ok(knowledge))
        blocked = without
        knowledge = { ...knowledge, readers, items: [item({ grants: [{ to: "party", how: "", by: [], session: null, at: "2026-12-02T15:00:00.000Z" }] })] }
        const card = await section()
        fireEvent.click(await within(card).findByRole("button", { name: /Retirar/ }))
        const dialog = await screen.findByRole("alertdialog")
        expect(dialog.textContent).toContain("1 jogador perde o acesso e 0 mantêm")
        expect(within(dialog).getByText("não lê hoje").closest("li")!.textContent).toContain("Ana")
        // Continua dando para retirar dela.
        fireEvent.click(within(dialog).getByLabelText("Bruno"))
        expect(dialog.textContent).toContain("Nenhum jogador perde o acesso e 1 mantém")
        fireEvent.click(within(dialog).getByRole("button", { name: "Retirar" }))
        await waitFor(() => expect(http.post).toHaveBeenCalledWith(`/campaigns/c1/journal/entries/${E}/knowledge/k1/revoke`, { from: [ANA] }, expect.anything()))
    })

    it("quando a entrada revelada muda de nome, o mestre é avisado e só confirma o novo se quiser", async () => {
        http.patch.mockResolvedValue(ok(knowledge))
        knowledge = { ...knowledge, items: [item({ kind: "identity", identity: { entryId: "d".repeat(24) }, identityName: "Duque Varn", identityNow: "Líder da conspiração" })] }
        const card = await section()
        expect((await within(card).findByTestId("master-knowledge-k1")).textContent).toContain("A entrada agora se chama “Líder da conspiração”")
        fireEvent.click(within(card).getByRole("button", { name: /Corrigir/ }))
        const dialog = await screen.findByTestId("knowledge-dialog")
        fireEvent.click(within(dialog).getByRole("button", { name: "Revelar o nome novo" }))
        fireEvent.click(within(dialog).getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(http.patch).toHaveBeenCalled())
        expect(http.patch.mock.calls[0]![1]).toMatchObject({ knowledge: { identity: { entryId: "d".repeat(24), name: "Líder da conspiração" } } })
    })

    it("ver como jogador não oferece quem perdeu o acesso", async () => {
        blocked = true
        await open()
        fireEvent.click(screen.getByRole("combobox", { name: "Ver como" }))
        expect(await screen.findByRole("option", { name: "Ver como Bruno" })).toBeTruthy()
        expect(screen.queryByRole("option", { name: "Ver como Ana" })).toBeNull()
    })

    it("ver como jogador lê tudo como a pessoa, sem ações, e voltar usa a própria leitura", async () => {
        entry = (as) => (as === ANA ? entryOf({ title: "Mirella de Ana", knowledge: [known()] }) : entryOf({ master: masterOf() }))
        await open()
        fireEvent.click(screen.getByRole("combobox", { name: "Ver como" }))
        fireEvent.click(await screen.findByRole("option", { name: "Ver como Ana" }))
        const card = await screen.findByText("Mirella de Ana")
        expect(card).toBeTruthy()
        expect(screen.getByRole("status").textContent).toContain("exatamente o que Ana recebe")
        expect(screen.queryByText("Só mestre")).toBeNull()
        expect(screen.queryByRole("button", { name: /Editar|Excluir|Nova entrada/ })).toBeNull()
        expect(urls().filter(([, as]) => as === ANA).map(([url]) => url)).toEqual(expect.arrayContaining(["/campaigns/c1/journal/summary", "/campaigns/c1/journal/entries"]))
        fireEvent.click(screen.getByRole("combobox", { name: "Ver como" }))
        fireEvent.click(await screen.findByRole("option", { name: "Ver como mestre" }))
        expect(await screen.findByRole("button", { name: /Editar$/ })).toBeTruthy()
        expect(screen.queryByText("Mirella de Ana")).toBeNull()
    })
})

describe("jogador", () => {
    beforeEach(() => {
        owner = false
        entry = () => entryOf({ knowledge: [known({ shown: "belief" })] })
    })

    it("lê o que sabe, com como e quando descobriu, sem nada do mestre", async () => {
        const card = await open()
        const list = within(card).getByRole("region", { name: "O que você sabe" })
        expect(list.textContent).toContain("Mirella trai o grupo.")
        expect(list.textContent).toContain("Alguém contou")
        expect(list.textContent).toContain("Você descobriu · Leu a carta · sessão de 02/12/2026")
        expect(within(card).queryByRole("button", { name: /O que se sabe/ })).toBeNull()
        expect(screen.queryByRole("combobox", { name: "Ver como" })).toBeNull()
    })

    it("perder o acesso tira o texto da tela mesmo se a nova leitura falhar, sem dizer o que saiu", async () => {
        const card = await open()
        expect(card.textContent).toContain("trai o grupo")
        broken = true
        act(() => pusher.handlers.get(CAMPAIGN_EVENTS.journal)!.forEach((fn) => fn({ campaignId: "c1", revoked: true })))
        await waitFor(() => expect(document.body.textContent).not.toContain("trai o grupo"))
        expect(toast.info).not.toHaveBeenCalled()
    })

    it("perder o acesso descarta também a rede guardada, mesmo se a nova leitura falhar", async () => {
        const read = vi.fn<() => Promise<string>>().mockResolvedValueOnce("Mirella na rede").mockRejectedValue(failure(503))
        const Lobby = () => {
            useCampaignRealtime("u1", "c1")
            const network = useQuery({ queryKey: ["campaigns", "u1", "c1", "network", "me", "now"], queryFn: read, retry: false })
            return <p>{network.data}</p>
        }
        renderWithQueryClient(<Lobby />)
        expect(await screen.findByText("Mirella na rede")).toBeTruthy()
        act(() => pusher.handlers.get(CAMPAIGN_EVENTS.journal)!.forEach((fn) => fn({ campaignId: "c1", revoked: true })))
        await waitFor(() => expect(screen.queryByText("Mirella na rede")).toBeNull())
    })

    it("uma novidade avisa sem título nem nome", async () => {
        await open()
        act(() => pusher.handlers.get(CAMPAIGN_EVENTS.journal)!.forEach((fn) => fn({ campaignId: "c1", news: true })))
        expect(toast.info).toHaveBeenCalledWith("Há algo novo no seu diário.", expect.anything())
    })
})

describe("cronologia", () => {
    const at = Date.parse("2026-12-02T15:00:00Z")
    const session = (id: string, title: string, over = {}) => ({ session: { id, startedAt: at }, title, summary: "", link: null, events: [], discoveries: [], entities: [], ...over })
    // Quem hospeda a janela (lobby, mesa) é que ouve os avisos.
    const Lobby = () => {
        useCampaignRealtime("u1", "c1")
        return <CampaignJournalButton campaignId="c1" />
    }
    const show = async () => {
        // Na janela a aba é estado local; na página ela vem da URL.
        renderWithQueryClient(<Lobby />)
        fireEvent.click(screen.getByTestId("campaign-journal-button"))
        fireEvent.click(await screen.findByRole("tab", { name: "Cronologia" }))
        return screen.findByTestId("journal-timeline")
    }

    it("agrupa por sessão, abre e fecha, diz o que é de hoje, pagina e tem lista compacta", async () => {
        owner = false
        chronology = (cursor) =>
            cursor
                ? { sessions: [session("s1", "A chegada", { events: [event("e1", "O portão")] })], others: null, next: null }
                : { sessions: [session("s2", "O baile", { summary: "Houve um baile.", events: [event("e2", "A queda", { label: "Dia 2", shown: "today" })], discoveries: [{ entry: event("e3", "Mirella"), knowledge: known() }] })], others: { events: [event("e4", "Um boato")], discoveries: [], entities: [] }, next: "1" }
        const line = await show()
        const baile = within(line).getByRole("button", { name: /O baile/ })
        expect(baile.getAttribute("aria-expanded")).toBe("true")
        expect(baile.textContent).toContain("1 acontecimento · 1 descoberta")
        expect(line.textContent).toContain("Houve um baile.")
        expect(within(line).getByText("Como está hoje")).toBeTruthy()
        expect(within(line).getByRole("region", { name: "Descobertas" }).textContent).toContain("trai o grupo")
        fireEvent.click(baile)
        await waitFor(() => expect(line.textContent).not.toContain("Houve um baile."))
        fireEvent.click(within(line).getByRole("button", { name: "Ver sessões anteriores" }))
        fireEvent.click(await within(line).findByRole("button", { name: /A chegada/ }))
        expect(await within(line).findByText("O portão")).toBeTruthy()
        fireEvent.click(within(line).getByText("Lista compacta"))
        await waitFor(() => expect(within(line).getAllByRole("listitem").length).toBeGreaterThan(0))
        for (const title of ["O baile", "A queda", "A chegada", "O portão", "Outros acontecimentos", "Um boato"]) expect(within(line).getByText(title)).toBeTruthy()
    })

    it("a lista compacta traz também quem apareceu", async () => {
        owner = false
        chronology = () => ({ sessions: [session("s2", "O baile", { entities: [{ ...event("n1", "Barão"), kind: "npc" }, { ...event("l1", "Moinho"), kind: "location" }] })], others: null, next: null })
        const line = await show()
        fireEvent.click(within(line).getByText("Lista compacta"))
        await waitFor(() => expect(within(line).queryByRole("button", { name: /O baile/ })).toBeNull())
        for (const title of ["O baile", "Barão", "Moinho"]) expect(within(line).getByText(title)).toBeTruthy()
    })

    it.each([
        ["a análise foi despublicada", "analysis"],
        ["a gravação deixou de ser compartilhada", "recordingRevoked"],
    ] as const)("quando %s, o resumo e o link somem mesmo se a releitura falhar", async (_name, name) => {
        owner = false
        chronology = () => ({ sessions: [session("s2", "O baile", { summary: "Houve um baile." })], others: null, next: null })
        const line = await show()
        expect(line.textContent).toContain("Houve um baile.")
        broken = true
        act(() => pusher.handlers.get(CAMPAIGN_EVENTS[name])!.forEach((fn) => fn({ campaignId: "c1" })))
        await waitFor(() => expect(document.body.textContent).not.toContain("Houve um baile."))
    })

    it("o mestre vê o que ficou de fora e marca como acontecido ali mesmo", async () => {
        chronology = () => ({ sessions: [], others: { events: [event(E, "O que virá", { master: { left: "future", revision: 4 } }), event("e2", "Segredo", { master: { left: "private", revision: 1 } })], discoveries: [], entities: [] }, next: null })
        http.post.mockResolvedValue(ok({}))
        const line = await show()
        expect(line.textContent).toContain("ainda não aconteceu")
        expect(line.textContent).toContain("a entrada está como “Só mestre”")
        fireEvent.click(within(line).getByRole("button", { name: "Marcar como aconteceu" }))
        await waitFor(() => expect(http.post).toHaveBeenCalledWith(`/campaigns/c1/journal/entries/${E}/happened`, { happened: true }, { headers: { "If-Match": "4" } }))
    })
})
