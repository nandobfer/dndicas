/** @vitest-environment happy-dom */
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import { useCampaignJournalNotes } from "@/features/campaigns/hooks/useCampaignJournal"
import { CampaignJournalPage } from "@/features/campaigns/components/journal/JournalPage"
import { renderWithQueryClient } from "../../test-utils"
import type { JournalEntryDraftDto, JournalEntryDto, JournalSummaryDto } from "@/features/campaigns/journal/types"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: nav.push, replace: nav.replace, refresh: vi.fn() }),
    usePathname: () => "/campanhas/c1",
    useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
const live = vi.hoisted(() => ({ available: false, bind: vi.fn() }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => live.available, acquireChannel: () => ({ bind: live.bind, unbind: vi.fn() }), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), api: http }))
vi.mock("@/features/campaigns/hooks/useCampaignMedia", () => ({ readMedia: vi.fn(async () => ({ items: [], more: false })) }))
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const conflict = () => Object.assign(new Error("conflito"), { response: { status: 409, data: { success: false, error: "Esta entrada mudou." } } })
const ID = (n: number) => n.toString(16).padStart(24, "0")

const counts = { chapter: 1, character: 0, npc: 1, location: 0, faction: 0, quest: 0, item: 0, event: 0, relation: 0, reference: 0, clue: 0, secret: 0, encounter: 0, document: 0, notes: 0, images: 0 }
const state = { scene: "A ponte em chamas.", location: "Ponte", situation: "", pendingDecision: "", mentions: [], publishedAt: "2026-12-01T10:00:00.000Z" }

function summaryOf(over: Partial<JournalSummaryDto> = {}): JournalSummaryDto {
    return { campaignId: "c1", name: "Brumas", color: "#8b5cf6", status: "active", canEdit: false, myMemberId: "m2", counts, state, activeQuests: [], ...over }
}

const entry = (over: Partial<JournalEntryDto> = {}): JournalEntryDto => ({
    id: ID(1),
    kind: "chapter",
    status: null,
    title: "A taverna em chamas",
    body: `O grupo conheceu [Bartolomeu](#diario:npc:${ID(2)}).`,
    tags: [],
    aliases: [],
    relations: [{ entryId: ID(2), kind: "npc", title: "Bartolomeu", label: "aliado" }],
    attachments: [],
    subject: null, portraitUrl: null, mentions: [{ id: ID(2), kind: "npc", title: "Bartolomeu", status: "alive", portraitUrl: null }], images: [], details: null,
    sources: [],
    timeline: null,
    publishedAt: "2026-12-01T10:00:00.000Z",
    ...over,
})

const npc = entry({ id: ID(2), kind: "npc", title: "Bartolomeu", body: "Taverneiro gordo.", relations: [] })
const draft: JournalEntryDraftDto = { id: ID(1), kind: "chapter", status: null, title: "A taverna em chamas", body: "Corpo", tags: [], aliases: [], relations: [], attachments: [], subject: null, catalog: null, sources: [], timeline: null, details: null, mentions: [], images: [], mapName: null, monsters: {}, visibility: { mode: "party", memberIds: [] }, revision: 4, pending: false, happened: false, unseen: [], portraitFailed: false }

let summary: JournalSummaryDto
let entries: (kinds: string) => JournalEntryDto[]

beforeEach(() => {
    vi.clearAllMocks()
    live.available = false
    window.location.hash = ""
    summary = summaryOf()
    entries = (kinds) => (kinds === "npc" ? [npc] : kinds === "chapter" ? [entry()] : [])
    http.get.mockImplementation(async (url: string, config?: { params?: Record<string, string> }) => {
        if (url === "/campaigns/c1/journal/summary") return ok(summary)
        if (url === "/campaigns/c1/journal/entries") return ok({ items: entries(config?.params?.kind ?? ""), next: null })
        if (url === "/campaigns/c1/journal/subjects") return ok([])
        if (url === `/campaigns/c1/journal/entries/${ID(1)}/draft`) return ok(draft)
        throw Object.assign(new Error(`rota inesperada ${url}`), { response: { status: 500 } })
    })
})

const { ChatJournalLinks } = await import("@/features/campaigns/components/journal/ChatJournalLinks")
const { Markdown } = await import("@/components/ui/opex/markdown")
const { CampaignJournalButton } = await import("@/features/campaigns/components/journal/JournalWindow")

async function openWindow() {
    renderWithQueryClient(
        <div data-testid="lobby">
            <CampaignJournalButton campaignId="c1" />
        </div>,
    )
    fireEvent.click(screen.getByTestId("campaign-journal-button"))
    const dialog = await screen.findByRole("dialog")
    await within(dialog).findByText("A taverna em chamas")
    return dialog
}

describe("diário na janela", () => {
    it("jogador lê o que é para ele, vê a situação atual e não recebe ações de mestre", async () => {
        const dialog = await openWindow()
        expect(within(dialog).getByText("Diário — Brumas")).toBeTruthy()
        expect(within(dialog).getByText("A ponte em chamas.")).toBeTruthy()
        expect(within(dialog).queryByRole("button", { name: /Editar|Publicar|Nova entrada/ })).toBeNull()
        expect(within(dialog).getByRole("tab", { name: /Minhas notas/ })).toBeTruthy()
    })

    it("links internos navegam dentro da janela, sem mudar a URL da página", async () => {
        const dialog = await openWindow()
        fireEvent.click(within(dialog).getByRole("link", { name: "NPC Bartolomeu" }))
        await within(dialog).findByText("Taverneiro gordo.")
        expect(within(dialog).getByRole("tab", { name: /NPCs/ }).getAttribute("aria-selected")).toBe("true")
        expect(nav.push).not.toHaveBeenCalled()
        expect(nav.replace).not.toHaveBeenCalled()
    })

    it("fechar e abrir de novo volta à aba padrão", async () => {
        const dialog = await openWindow()
        fireEvent.click(within(dialog).getByRole("tab", { name: /NPCs/ }))
        await within(dialog).findByText("Taverneiro gordo.")
        fireEvent.keyDown(dialog, { key: "Escape" })
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
        fireEvent.click(screen.getByTestId("campaign-journal-button"))
        const again = await screen.findByRole("dialog")
        await within(again).findByText("A taverna em chamas")
        expect(within(again).getByRole("tab", { name: /Capítulos/ }).getAttribute("aria-selected")).toBe("true")
    })

    it("falha ao carregar mostra erro com nova tentativa", async () => {
        http.get.mockImplementationOnce(async () => {
            throw Object.assign(new Error("falhou"), { response: { status: 500 } })
        })
        renderWithQueryClient(<CampaignJournalButton campaignId="c1" />)
        fireEvent.click(screen.getByTestId("campaign-journal-button"))
        const dialog = await screen.findByRole("dialog")
        fireEvent.click(await within(dialog).findByRole("button", { name: /Tentar/ }))
        await within(dialog).findByText("A taverna em chamas")
    })
})

describe("links do diário nas respostas do Agente Opex", () => {
    const answer = (campaignId: string | null) => (
        <ChatJournalLinks campaignId={campaignId}>
            <Markdown>{`Fale com [Bartolomeu](#diario:npc:${ID(2)}).`}</Markdown>
        </ChatJournalLinks>
    )

    it("no lobby ou na mesa abre a janela do diário já no item", async () => {
        renderWithQueryClient(
            <>
                <CampaignJournalButton campaignId="c1" />
                {answer("c1")}
            </>,
        )
        fireEvent.click(screen.getByTestId("chat-journal-link"))
        const dialog = await screen.findByRole("dialog")
        await within(dialog).findByText("Taverneiro gordo.")
        expect(within(dialog).getByRole("tab", { name: /NPCs/ }).getAttribute("aria-selected")).toBe("true")
    })

    it("campanha diferente da aberta: o link leva à página do diário dela, sem abrir a janela", async () => {
        renderWithQueryClient(
            <>
                <CampaignJournalButton campaignId="c1" />
                {answer("c2")}
            </>,
        )
        const link = screen.getByTestId("chat-journal-link")
        expect(link.getAttribute("href")).toContain("/campanhas/c2/diario")
        fireEvent.click(link)
        expect(screen.queryByRole("dialog")).toBeNull()
    })

    it("resposta sem campanha: o link vira texto", () => {
        renderWithQueryClient(answer(null))
        expect(screen.queryByRole("link")).toBeNull()
        expect(screen.getByText(/Bartolomeu/)).toBeTruthy()
    })
})

describe("mestre", () => {
    beforeEach(() => {
        summary = summaryOf({ canEdit: true, members: [{ memberId: "m2", name: "Ana" }, { memberId: "m3", name: "Bia" }] })
        entries = (kinds) => (kinds === "chapter" ? [entry({ master: { visibility: { mode: "party", memberIds: [] }, pending: true, happened: true, revision: 4, secretAliases: [], unseen: [], portraitFailed: false } })] : [])
    })

    it("vê as ações, quem vê, o que já aconteceu e o que os jogadores ainda não leem", async () => {
        const dialog = await openWindow()
        expect(within(within(dialog).getByTestId("journal-master-badges")).getByText("Grupo")).toBeTruthy()
        expect(within(dialog).getByText("Já aconteceu")).toBeTruthy()
        expect(within(dialog).getByText("Jogadores ainda leem o texto anterior")).toBeTruthy()
        expect(within(dialog).queryByRole("button", { name: /Publicar|Despublicar/ })).toBeNull()
        expect(within(dialog).getByRole("button", { name: /Nova entrada \(Capítulo\)/ })).toBeTruthy()
    })

    it.each(["sucesso", "sem rede", "sem acesso"])("revogação de nota durante a edição na página: %s", async (outcome) => {
        live.available = true
        const next = Promise.withResolvers<void>()
        const get = http.get.getMockImplementation()!
        let revoked = false
        http.get.mockImplementation(async (url: string, config) => {
            if (revoked && (url.endsWith("/summary") || url.endsWith("/notes"))) await next.promise
            if (revoked && url.endsWith("/summary")) {
                if (outcome === "sem rede") throw new Error("Sem rede")
                if (outcome === "sem acesso") throw { response: { status: 403 } }
            }
            if (url.endsWith("/notes")) return ok({ items: revoked ? [] : [{ title: "Nota compartilhada" }], next: null })
            return get(url, config)
        })
        function Notes() {
            const notes = useCampaignJournalNotes("c1")
            return <span>{notes.data?.pages[0]?.items[0]?.title ?? (notes.isSuccess ? "Sem notas" : null)}</span>
        }
        renderWithQueryClient(<><CampaignJournalPage campaignId="c1" /><Notes /></>)
        await screen.findByText("Nota compartilhada")
        fireEvent.click(await screen.findByRole("button", { name: /Editar/ }))
        const editor = await screen.findByTestId("journal-entry-editor")
        fireEvent.change(within(editor).getByLabelText("Título"), { target: { value: "Edição não salva" } })
        revoked = true
        http.get.mockClear()
        act(() => {
            for (const [event, notify] of live.bind.mock.calls) if (event === CAMPAIGN_EVENTS.journal) notify({ campaignId: "c1", noteRevoked: true })
        })
        await waitFor(() => expect(screen.queryByText("Nota compartilhada")).toBeNull())
        expect(screen.getByLabelText("Título")).toHaveValue("Edição não salva")
        expect(http.get.mock.calls.map(([url]) => url)).toEqual(expect.arrayContaining(["/campaigns/c1/journal/notes", "/campaigns/c1/journal/summary", "/campaigns/c1/journal/entries"]))
        expect(http.get.mock.calls.some(([url]) => url.endsWith("/draft"))).toBe(false)
        await act(async () => next.resolve())
        await screen.findByText("Sem notas")
        if (outcome === "sem acesso") await waitFor(() => expect(screen.queryByTestId("journal-entry-editor")).toBeNull())
        else expect(screen.getByLabelText("Título")).toHaveValue("Edição não salva")
    })

    it("conflito de revisão mantém o texto digitado e permite salvar por cima da versão atual", async () => {
        http.patch.mockRejectedValueOnce(conflict()).mockResolvedValueOnce(ok({ ...draft, revision: 6 }))
        const dialog = await openWindow()
        fireEvent.click(within(dialog).getByRole("button", { name: /Editar/ }))
        const editor = await screen.findByTestId("journal-entry-editor")
        fireEvent.change(within(editor).getByLabelText("Título"), { target: { value: "Título novo" } })
        fireEvent.click(within(editor).getByTestId("journal-entry-save"))
        await within(editor).findByTestId("journal-editor-conflict")
        expect((within(editor).getByLabelText("Título") as HTMLInputElement).value).toBe("Título novo")
        expect(http.patch.mock.calls[0]![2]).toEqual({ headers: { "If-Match": "4" } })

        http.get.mockImplementation(async (url: string) => {
            if (url === `/campaigns/c1/journal/entries/${ID(1)}/draft`) return ok({ ...draft, revision: 5 })
            if (url === "/campaigns/c1/journal/subjects") return ok([])
            return ok(url.endsWith("summary") ? summary : { items: [], next: null })
        })
        fireEvent.click(within(editor).getByRole("button", { name: /Usar a versão atual/ }))
        await waitFor(() => expect(within(editor).queryByTestId("journal-editor-conflict")).toBeNull())
        expect((within(editor).getByLabelText("Título") as HTMLInputElement).value).toBe("Título novo")
        fireEvent.click(within(editor).getByTestId("journal-entry-save"))
        await waitFor(() => expect(http.patch).toHaveBeenCalledTimes(2))
        expect(http.patch.mock.calls[1]![1]).toMatchObject({ title: "Título novo" })
        expect(http.patch.mock.calls[1]![2]).toEqual({ headers: { "If-Match": "5" } })
    })

    it("vincula uma sessão gravada real a uma entrada que já existe", async () => {
        const base = http.get.getMockImplementation()!
        const startedAt = Date.parse("2026-12-01T20:00:00.000Z")
        http.get.mockImplementation(async (url: string, config?: unknown) =>
            url === "/campaigns/c1/recordings" ? ok({ items: [{ id: "rec-1", startedAt, endedAt: startedAt + 3_600_000, duration: 3_600_000 }], next: null }) : base(url, config),
        )
        http.patch.mockResolvedValueOnce(ok({ ...draft, revision: 5 }))
        const dialog = await openWindow()
        fireEvent.click(within(dialog).getByRole("button", { name: /Editar/ }))
        const editor = await screen.findByTestId("journal-entry-editor")
        fireEvent.click(within(editor).getByRole("button", { name: /Vincular sessão gravada/ }))
        const picker = await within(editor).findByTestId("journal-source-picker")
        const trigger = within(picker).getByRole("combobox", { name: "Sessão gravada" })
        trigger.focus()
        fireEvent.keyDown(trigger, { key: "Enter" })
        fireEvent.click(await screen.findByRole("option", { name: /01:00:00/ }))
        const moment = within(picker).getByLabelText(/Momento da sessão/)
        fireEvent.change(moment, { target: { value: "2:00:00" } })
        expect((within(picker).getByRole("button", { name: "Vincular" }) as HTMLButtonElement).disabled).toBe(true)
        fireEvent.change(moment, { target: { value: "12:30" } })
        fireEvent.click(within(picker).getByRole("button", { name: "Vincular" }))
        fireEvent.click(within(editor).getByTestId("journal-entry-save"))
        await waitFor(() => expect(http.patch).toHaveBeenCalled())
        expect(http.patch.mock.calls[0]![0]).toBe(`/campaigns/c1/journal/entries/${ID(1)}`)
        expect(http.patch.mock.calls[0]![1].sources).toEqual([{ kind: "recording", recordingId: "rec-1", at: startedAt + 750_000, lineId: null }])
    })

    it("salvar vale na hora: avisa quem vai ler e lista os nomes que ficam sem link", async () => {
        http.patch.mockResolvedValueOnce(ok({ ...draft, revision: 5, unseen: ["Bartolomeu"] }))
        const dialog = await openWindow()
        fireEvent.click(within(dialog).getByRole("button", { name: /Editar/ }))
        const editor = await screen.findByTestId("journal-entry-editor")
        expect(within(editor).getByText("O grupo lê assim que você salvar.")).toBeTruthy()
        fireEvent.click(within(editor).getByRole("button", { name: "Só mestre" }))
        expect(within(editor).getByText("Só você vê esta entrada.")).toBeTruthy()
        fireEvent.click(within(editor).getByRole("button", { name: "Grupo" }))
        fireEvent.click(within(editor).getByTestId("journal-entry-save"))
        await waitFor(() => expect(toast.info).toHaveBeenCalledWith(expect.stringContaining("Bartolomeu")))
        expect(http.post).not.toHaveBeenCalled()
    })

    it("entrada pendente pode ser salva sem mudar nada", async () => {
        const base = http.get.getMockImplementation()!
        http.get.mockImplementation(async (url: string, config?: unknown) => (url === `/campaigns/c1/journal/entries/${ID(1)}/draft` ? ok({ ...draft, pending: true }) : base(url, config)))
        http.patch.mockResolvedValueOnce(ok({ ...draft, revision: 5 }))
        const dialog = await openWindow()
        fireEvent.click(within(dialog).getByRole("button", { name: /Editar/ }))
        const editor = await screen.findByTestId("journal-entry-editor")
        expect(within(editor).getByText(/Salve para eles receberem o de agora/)).toBeTruthy()
        fireEvent.click(within(editor).getByTestId("journal-entry-save"))
        await waitFor(() => expect(http.patch).toHaveBeenCalledTimes(1))
    })

    it("capítulo novo no Diário já aconteceu, e o mestre pode desmarcar; NPC não traz a marca", async () => {
        http.post.mockResolvedValue(ok({ ...draft, id: ID(9) }))
        const dialog = await openWindow()
        const create = async (change?: (editor: HTMLElement) => void) => {
            fireEvent.click(within(dialog).getByRole("button", { name: /Nova entrada/ }))
            const editor = await screen.findByTestId("journal-entry-editor")
            fireEvent.change(within(editor).getByLabelText("Título"), { target: { value: "Sessão 2" } })
            change?.(editor)
            http.post.mockClear()
            fireEvent.click(within(editor).getByTestId("journal-entry-save"))
            await waitFor(() => expect(http.post).toHaveBeenCalled())
            await waitFor(() => expect(screen.queryByTestId("journal-entry-editor")).toBeNull())
            return http.post.mock.calls[0]![1]
        }
        expect(await create()).toMatchObject({ kind: "chapter", happened: true })
        expect(await create((editor) => fireEvent.click(within(editor).getByRole("checkbox", { name: "Já aconteceu na história" })))).toMatchObject({ happened: false })
    })

    it("conflito ao excluir não fecha a confirmação; entrada já excluída avisa e fecha", async () => {
        const base = http.get.getMockImplementation()!
        http.get.mockImplementation(async (url: string, config?: unknown) => {
            if (url === `/campaigns/c1/journal/entries/${ID(1)}`) throw Object.assign(new Error("sumiu"), { response: { status: 404 } })
            return base(url, config)
        })
        http.delete.mockRejectedValueOnce(conflict())
        const dialog = await openWindow()
        fireEvent.click(within(dialog).getByRole("button", { name: /Excluir/ }))
        const confirm = await screen.findByRole("alertdialog")
        fireEvent.click(within(confirm).getByRole("button", { name: "Excluir" }))
        await within(confirm).findByTestId("journal-confirm-conflict")
        fireEvent.click(within(confirm).getByRole("button", { name: "Carregar a versão atual" }))
        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
        expect(toast.error).toHaveBeenCalled()
    })

    it("fechar o editor com alterações pede confirmação de descarte", async () => {
        const dialog = await openWindow()
        fireEvent.click(within(dialog).getByRole("button", { name: /Nova entrada/ }))
        const editor = await screen.findByTestId("journal-entry-editor")
        fireEvent.change(within(editor).getByLabelText("Título"), { target: { value: "Rascunho" } })
        fireEvent.click(within(editor).getByRole("button", { name: "Cancelar" }))
        expect(await screen.findByText("Descartar alterações?")).toBeTruthy()
        expect(http.post).not.toHaveBeenCalled()
    })

    it("apelidos nascem só do mestre", async () => {
        http.post.mockResolvedValueOnce(ok({ ...draft, id: ID(9) }))
        const dialog = await openWindow()
        fireEvent.click(within(dialog).getByRole("button", { name: /Nova entrada/ }))
        const editor = await screen.findByTestId("journal-entry-editor")
        fireEvent.change(within(editor).getByLabelText("Título"), { target: { value: "Encapuzado" } })
        fireEvent.click(within(editor).getByRole("button", { name: "Adicionar apelido" }))
        fireEvent.change(within(editor).getByLabelText("Apelido 1"), { target: { value: " Duque Arven " } })
        fireEvent.click(within(editor).getByTestId("journal-entry-save"))
        await waitFor(() => expect(http.post).toHaveBeenCalled())
        expect(http.post.mock.calls[0]![1]).toMatchObject({ aliases: [{ name: "Duque Arven", secret: true }] })
    })

    it("destinatários: escolher Destinatários exige ao menos um", async () => {
        const dialog = await openWindow()
        fireEvent.click(within(dialog).getByRole("button", { name: /Nova entrada/ }))
        const editor = await screen.findByTestId("journal-entry-editor")
        fireEvent.change(within(editor).getByLabelText("Título"), { target: { value: "Carta" } })
        fireEvent.click(within(editor).getByRole("button", { name: "Destinatários" }))
        expect(within(editor).getByText("Escolha ao menos um destinatário.")).toBeTruthy()
        expect((within(editor).getByTestId("journal-entry-save") as HTMLButtonElement).disabled).toBe(true)
        fireEvent.click(within(within(editor).getByRole("group", { name: "Destinatários" })).getByRole("checkbox", { name: "Bia" }))
        expect((within(editor).getByTestId("journal-entry-save") as HTMLButtonElement).disabled).toBe(false)
        http.post.mockResolvedValueOnce(ok({ ...draft, id: ID(9) }))
        fireEvent.click(within(editor).getByTestId("journal-entry-save"))
        await waitFor(() => expect(http.post).toHaveBeenCalled())
        expect(http.post.mock.calls[0]![1]).toMatchObject({ title: "Carta", visibility: { mode: "members", memberIds: ["m3"] } })
        expect(http.post.mock.calls[0]![2].headers["X-Operation"]).toMatch(/^[0-9a-f-]{36}$/)
    })
})
