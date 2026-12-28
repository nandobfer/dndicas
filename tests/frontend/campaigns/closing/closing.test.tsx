/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { useCampaignRealtime } from "@/features/campaigns/hooks/useCampaignRealtime"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import { renderWithQueryClient } from "../../test-utils"
import { ClosingDialog } from "@/features/campaigns/components/closing/ClosingDialog"
import { RegisterPlayDialog } from "@/features/campaigns/components/closing/RegisterPlayDialog"
import type { ClosingDto } from "@/features/campaigns/play/dto"
import { periodOf } from "@/features/campaigns/play/period"
import { CLOSING_LIMITS } from "@/features/campaigns/play/closing"

const http = vi.hoisted(() => ({ get: vi.fn(), request: vi.fn() }))
const bind = vi.hoisted(() => vi.fn())
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => true, acquireChannel: () => ({ bind, unbind: vi.fn() }), releaseChannel: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))

const at = Date.parse("2026-12-20T20:00:00")
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const failure = (error: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status: 409, data: { success: false, error } } })
const base = (over: Partial<ClosingDto> = {}): ClosingDto => ({
    campaignId: "c1",
    canEdit: true,
    play: { id: "p1", sessionId: "s1", title: "Descida", chapter: "A cripta", status: "closed", startedAt: at, endedAt: at + 1000 },
    closing: { summary: "", notes: [], without: [], shared: [], finished: null, updatedAt: 0, revision: 3 },
    elapsed: null,
    elapsedVersion: null,
    notes: [
        { id: "f1", kind: "fact", text: "O altar quebrou.", at },
        { id: "n1", kind: "note", text: "O duque mente.", at },
    ],
    journal: [{ id: "d1", title: "Suspeita", excerpt: "Acho que é ele", author: "Bia" }],
    scenes: [{ id: "sc1", title: "Portão", mark: "done" }, { id: "sc2", title: "Altar", mark: null }],
    recordings: [],
    linkable: [],
    sessions: [{ id: "s1", title: "Descida", chapter: "A cripta" }, { id: "s2", title: "Ritual", chapter: "A cripta" }],
    analysis: { id: "p1", status: "none", waiting: false },
    ...over,
})
let dto: ClosingDto
beforeEach(() => {
    vi.clearAllMocks()
    dto = base()
    http.get.mockImplementation(async (url: string) => {
        if (url.endsWith("/closing")) return ok(dto)
        if (url.endsWith("/plays")) return ok({ campaignId: "c1", canEdit: true, open: null, past: [], sessions: [{ id: "s1", title: "Descida", chapter: { id: "k", title: "A cripta" }, lived: false, scenes: 2, written: true }] })
        return ok({ items: [{ id: "g1", startedAt: at, endedAt: at + 5000 }, { id: "g2", startedAt: at, endedAt: 0 }], more: false, next: null })
    })
    http.request.mockImplementation(async ({ data }: { data: Partial<ClosingDto["closing"]> }) => ok((dto = { ...dto, closing: { ...dto.closing, ...data, revision: dto.closing.revision + 1 } })))
})
const summary = () => screen.findByLabelText<HTMLTextAreaElement>("O que aconteceu, nas suas palavras")
const write = async (value: string) => fireEvent.change(await summary(), { target: { value } })

describe("fontes da sessão", () => {
    function LiveClosing() {
        useCampaignRealtime("u-ana", "c1")
        return <ClosingDialog campaignId="c1" playId="p1" onClose={vi.fn()} />
    }
    const revoke = () => act(() => {
        for (const [event, notify] of bind.mock.calls) if (event === CAMPAIGN_EVENTS.journal) notify({ campaignId: "c1", noteRevoked: true })
    })

    it("ignora o primeiro GET do Encerramento que chega após a revogação", async () => {
        const first = Promise.withResolvers<void>()
        http.get.mockImplementationOnce(async () => {
            await first.promise
            return ok(base())
        }).mockResolvedValue(ok(base({ journal: [] })))
        renderWithQueryClient(<LiveClosing />)
        await waitFor(() => expect(http.get).toHaveBeenCalledTimes(1))
        revoke()
        await act(async () => first.resolve())
        await summary()
        expect(http.get).toHaveBeenCalledTimes(2)
        expect(screen.queryByText(/Suspeita|Acho que é ele/)).toBeNull()
    })

    it.each([false, true])("mantém a nota que saiu das recentes, escolha durante o GET=%s", async during => {
        const chosen = { id: "a".repeat(24), title: "Centésima", excerpt: "Texto", author: "Bia" }
        dto = base({ journal: [chosen] })
        renderWithQueryClient(<LiveClosing />)
        await write("Resumo em edição")
        const box = () => screen.getByRole("checkbox", { name: "Usar a nota: Centésima" })
        if (!during) fireEvent.click(box())
        const next = Promise.withResolvers<void>()
        http.get.mockImplementation(async (_url: string, { params }: { params: URLSearchParams }) => {
            await next.promise
            const recent = { ...chosen, id: "b".repeat(24), title: "Mais recente" }
            return ok(base({ journal: params.getAll("shared").includes(chosen.id) ? [recent, chosen] : [recent] }))
        })
        act(() => {
            for (const [event, notify] of bind.mock.calls) if (event === CAMPAIGN_EVENTS.journal) notify({ campaignId: "c1" })
        })
        if (during) fireEvent.click(box())
        next.resolve()
        await screen.findByText("Mais recente")
        await waitFor(() => expect(box()).toBeChecked())
        fireEvent.click(screen.getByRole("button", { name: "Salvar fontes" }))
        await waitFor(() => expect(http.request).toHaveBeenCalled())
        expect(http.request.mock.calls[0]![0].data).toMatchObject({ shared: [chosen.id], summary: "Resumo em edição" })
    })

    it("permite repetir a conferência da última nota marcada no limite sem perder as escolhas e o resumo", async () => {
        const limit = CLOSING_LIMITS.shared
        const notes = Array.from({ length: limit + 1 }, (_, i) => ({ id: i.toString(16).padStart(24, "0"), title: `Fonte ${i}`, excerpt: "Texto", author: "Bia" }))
        const selected = notes.slice(0, limit - 1).map(note => note.id)
        const last = notes[limit - 1]!
        dto = base({ journal: notes, closing: { ...base().closing, shared: selected } })
        renderWithQueryClient(<LiveClosing />)
        await write("Resumo em andamento")
        const box = (i: number) => screen.getByRole("checkbox", { name: `Usar a nota: Fonte ${i}` })
        const next = Promise.withResolvers<void>()
        http.get.mockImplementationOnce(async () => {
            await next.promise
            return ok({ ...dto, journal: notes.filter(note => note !== last) })
        }).mockRejectedValueOnce(new Error("Sem conexão"))
        act(() => {
            for (const [event, notify] of bind.mock.calls) if (event === CAMPAIGN_EVENTS.journal) notify({ campaignId: "c1" })
        })
        await waitFor(() => expect(http.get).toHaveBeenCalledTimes(2))
        fireEvent.click(box(limit - 1))
        next.resolve()
        const message = /Não foi possível atualizar as notas do diário/
        await screen.findByText(message)
        expect(screen.queryByText(last.title)).toBeNull()
        expect(box(limit)).toBeDisabled()
        expect(await summary()).toHaveValue("Resumo em andamento")
        fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }))
        await screen.findByText(last.title)
        expect(http.get.mock.calls.at(-1)![1].params.getAll("shared")).toEqual([...selected, last.id])
        expect(screen.queryByText(message)).toBeNull()
        expect(await summary()).toHaveValue("Resumo em andamento")
        expect(box(limit - 1)).toBeChecked()
        fireEvent.click(box(limit - 1))
        expect(box(limit)).toBeEnabled()
    })

    it("libera a vaga da nota revogada sem perder a seleção válida ou o resumo", async () => {
        const limit = CLOSING_LIMITS.shared
        const notes = Array.from({ length: limit + 1 }, (_, i) => ({ id: i.toString(16).padStart(24, "0"), title: `Fonte ${i}`, excerpt: "Texto", author: "Bia" }))
        dto = base({ journal: notes })
        renderWithQueryClient(<LiveClosing />)
        await write("Resumo local")
        const boxes = () => screen.getAllByRole<HTMLInputElement>("checkbox", { name: /Usar a nota:/, hidden: true })
        for (const box of boxes().slice(0, limit)) fireEvent.click(box)
        expect(boxes().at(-1)).toBeDisabled()
        const next = Promise.withResolvers<void>()
        http.get.mockImplementation(async () => {
            await next.promise
            return ok(base({ journal: notes.slice(1) }))
        })
        revoke()
        await waitFor(() => expect(screen.queryByText("Fonte 0")).toBeNull())
        next.resolve()
        await screen.findByText(new RegExp(`· ${limit - 1} em uso`))
        expect(boxes().filter(box => box.checked)).toHaveLength(limit - 1)
        fireEvent.click(boxes().at(-1)!)
        expect(await summary()).toHaveValue("Resumo local")
        fireEvent.click(screen.getByRole("button", { name: "Salvar fontes" }))
        await waitFor(() => expect(http.request).toHaveBeenCalled())
        expect(http.request.mock.calls[0]![0].data).toMatchObject({ shared: notes.slice(1).map(note => note.id), summary: "Resumo local" })
    })

    it("retira a nota compartilhada sem desmontar o resumo durante a releitura", async () => {
        renderWithQueryClient(<LiveClosing />)
        await write("Ainda estou escrevendo.")
        expect(screen.getByText("Suspeita")).toBeInTheDocument()
        const next = Promise.withResolvers<void>()
        http.get.mockImplementation(async () => {
            await next.promise
            return ok(base({ journal: [{ id: "d2", title: "Outra nota", excerpt: "Texto", author: null }] }))
        })
        revoke()
        await waitFor(() => expect(screen.queryByText("Suspeita")).toBeNull())
        expect(screen.getByLabelText("O que aconteceu, nas suas palavras")).toHaveValue("Ainda estou escrevendo.")
        next.resolve()
        await screen.findByText("Outra nota")
        expect(await summary()).toHaveValue("Ainda estou escrevendo.")
    })

    const open = (onClose = vi.fn()) => {
        renderWithQueryClient(<ClosingDialog campaignId="c1" playId="p1" onClose={onClose} />)
        return onClose
    }

    it("o fato vem marcado, a anotação e a nota do jogador só entram se o mestre escolher", async () => {
        open()
        expect((await screen.findByRole<HTMLInputElement>("checkbox", { name: /Usar o fato/ })).checked).toBe(true)
        expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /Usar a anotação/ }).checked).toBe(false)
        expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /Usar a nota: Suspeita/, hidden: true }).checked).toBe(false)
        fireEvent.click(screen.getByRole<HTMLInputElement>("checkbox", { name: /Usar o fato/ }))
        fireEvent.click(screen.getByRole<HTMLInputElement>("checkbox", { name: /Usar a anotação/ }))
        fireEvent.click(screen.getByRole("radio", { name: "Continua outro dia" }))
        await write("O altar ruiu.")
        fireEvent.click(screen.getByRole("button", { name: "Salvar fontes" }))
        const link = await screen.findByRole("link", { name: /Revisar a sessão/ })
        expect(link.getAttribute("href")).toBe("/campanhas/c1/sessoes/p1/analise")
        expect(http.request).toHaveBeenCalledWith(expect.objectContaining({ url: "/campaigns/c1/plays/p1/closing", data: { summary: "O altar ruiu.", notes: ["n1"], without: ["f1"], shared: [], finished: false }, headers: expect.objectContaining({ "If-Match": "3" }) }))
    })

    it("o tempo da história só vai quando muda, e vazio o apaga", async () => {
        dto = base({ elapsed: 48, elapsedVersion: "t1:6" })
        open()
        const time = await screen.findByLabelText<HTMLInputElement>("Quanto tempo passou na história?")
        expect(time.value).toBe("2")
        fireEvent.change(time, { target: { value: "" } })
        fireEvent.click(screen.getByRole("button", { name: "Salvar fontes" }))
        await screen.findByRole("link", { name: /Revisar a sessão/ })
        expect(http.request.mock.calls[0]![0].data).toMatchObject({ elapsed: null, elapsedVersion: "t1:6" })
    })
    it("o tempo corrigido no calendário não é sobrescrito: o mestre decide qual vale", async () => {
        dto = base({ elapsed: 96, elapsedVersion: "t1:1" })
        open()
        const time = await screen.findByLabelText<HTMLInputElement>("Quanto tempo passou na história?")
        fireEvent.change(time, { target: { value: "2" } })
        // Outra janela excluiu o trecho e registrou outro; a revisão do encerramento continua a mesma.
        dto = { ...dto, elapsed: 72, elapsedVersion: "t2:1" }
        http.request.mockRejectedValueOnce(failure("Mudou."))
        fireEvent.click(screen.getByRole("button", { name: "Salvar fontes" }))
        fireEvent.click(await screen.findByRole("button", { name: "Manter o meu" }))
        fireEvent.click(screen.getByRole("button", { name: "Salvar fontes" }))
        await waitFor(() => expect(http.request).toHaveBeenCalledTimes(2))
        expect(http.request.mock.calls.map(([request]) => [request.data.elapsed, request.data.elapsedVersion, request.headers["If-Match"]])).toEqual([[48, "t1:1", "3"], [48, "t2:1", "3"]])
    })
    it("mudar só o resumo não toca no tempo", async () => {
        dto = base({ elapsed: 48, elapsedVersion: "t1:6" })
        open()
        await write("O altar ruiu.")
        fireEvent.click(screen.getByRole("button", { name: "Salvar fontes" }))
        await screen.findByRole("link", { name: /Revisar a sessão/ })
        expect(http.request.mock.calls[0]![0].data.elapsed).toBeUndefined()
    })

    it("manter o meu resumo não desfaz o tempo corrigido no calendário", async () => {
        dto = base({ elapsed: 96, elapsedVersion: "t1:1" })
        open()
        await write("O meu.")
        dto = { ...dto, closing: { ...dto.closing, summary: "O da outra.", revision: 4 }, elapsed: 72, elapsedVersion: "t1:2" }
        http.request.mockRejectedValueOnce(failure("Mudou."))
        fireEvent.click(screen.getByRole("button", { name: "Salvar fontes" }))
        fireEvent.click(await screen.findByRole("button", { name: "Manter o meu" }))
        expect(screen.getByLabelText<HTMLInputElement>("Quanto tempo passou na história?").value).toBe("3")
        fireEvent.click(screen.getByRole("button", { name: "Salvar fontes" }))
        await waitFor(() => expect(http.request).toHaveBeenCalledTimes(2))
        expect(http.request.mock.calls[1]![0].data.elapsed).toBeUndefined()
    })

    it("falha mantém o texto, e a nova tentativa usa a mesma operação", async () => {
        const close = open()
        await write("O altar ruiu.")
        http.request.mockRejectedValueOnce(failure("Sem espaço."))
        fireEvent.click(screen.getByRole("button", { name: "Salvar fontes" }))
        expect((await screen.findByRole("alert")).textContent).toContain("O que você escreveu continua aqui")
        expect((await summary()).value).toBe("O altar ruiu.")
        fireEvent.click(screen.getByRole("button", { name: "Salvar fontes" }))
        await screen.findByRole("link", { name: /Revisar a sessão/ })
        const [first, second] = http.request.mock.calls.map(([request]) => request.headers["X-Operation"])
        expect(second).toBe(first)
        expect(close).not.toHaveBeenCalled()
    })

    it("outra janela salvou antes: o mestre decide qual texto vale", async () => {
        open()
        await write("O meu.")
        dto = { ...dto, closing: { ...dto.closing, summary: "O da outra.", revision: 4 } }
        http.request.mockRejectedValueOnce(failure("Mudou."))
        fireEvent.click(screen.getByRole("button", { name: "Salvar fontes" }))
        fireEvent.click(await screen.findByRole("button", { name: "Manter o meu" }))
        expect((await summary()).value).toBe("O meu.")
        fireEvent.click(screen.getByRole("button", { name: "Salvar fontes" }))
        await waitFor(() => expect(http.request).toHaveBeenLastCalledWith(expect.objectContaining({ headers: expect.objectContaining({ "If-Match": "4" }) })))
    })

    it("fechar com texto novo pede confirmação", async () => {
        const close = open()
        await write("Quase perdido.")
        fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
        const leaving = await screen.findByRole("alertdialog")
        expect(close).not.toHaveBeenCalled()
        fireEvent.click(within(leaving).getByRole("button", { name: "Descartar" }))
        await waitFor(() => expect(close).toHaveBeenCalled())
    })

    it("trocar a sessão do plano só vale depois de confirmar", async () => {
        open()
        fireEvent.click(await screen.findByRole("combobox", { name: "Sessão do plano" }))
        fireEvent.click(await screen.findByRole("option", { name: /Ritual/ }))
        const dialog = await screen.findByRole("alertdialog")
        expect(http.request).not.toHaveBeenCalled()
        fireEvent.click(within(dialog).getByRole("button", { name: "Trocar" }))
        await waitFor(() => expect(http.request).toHaveBeenCalledWith(expect.objectContaining({ url: "/campaigns/c1/plays/p1/plan", data: { sessionId: "s2" } })))
    })

    it("avisa quando a análise ainda espera a transcrição", async () => {
        dto = base({ analysis: { id: "g1", status: "none", waiting: true }, recordings: [{ id: "g1", startedAt: at, endedAt: at + 1, status: "completed" } as ClosingDto["recordings"][number]] })
        open()
        await write("O altar ruiu.")
        fireEvent.click(screen.getByRole("button", { name: "Salvar fontes" }))
        expect((await screen.findByText(/quando a transcrição das gravações terminar/))).toBeTruthy()
    })
})

describe("registrar sessão", () => {
    it("exige título fora do plano e envia o período, as gravações e o resumo", async () => {
        http.request.mockImplementation(async () => ok(base()))
        renderWithQueryClient(<RegisterPlayDialog campaignId="c1" from={{ recordingId: "g1", startedAt: at, endedAt: at + 3 * 36e5 }} onClose={vi.fn()} />)
        const send = await screen.findByRole("button", { name: "Registrar sessão" })
        expect(send.hasAttribute("disabled")).toBe(true)
        expect(screen.getByText("Dê um título à sessão.")).toBeTruthy()
        expect(screen.getAllByRole("checkbox", { name: /Gravação de/ })).toHaveLength(1)
        fireEvent.change(screen.getByLabelText("Título"), { target: { value: "A noite na taverna" } })
        await write("Beberam até cair.")
        fireEvent.click(send)
        expect(await screen.findByRole("link", { name: /Revisar a sessão/ })).toBeTruthy()
        expect(http.request).toHaveBeenCalledWith(
            expect.objectContaining({ url: "/campaigns/c1/plays/manual", data: { sessionId: null, title: "A noite na taverna", startedAt: at, endedAt: at + 3 * 36e5, recordings: ["g1"], summary: "Beberam até cair.", finished: null } }),
        )
    })

    it("o fim antes do começo é do dia seguinte", () => {
        const now = Date.parse("2026-12-23T12:00:00")
        expect(periodOf("2026-12-20", "20:00", "01:30", now)).toEqual({ startedAt: at, endedAt: at + 5.5 * 36e5, overnight: true, future: false })
        expect(periodOf("2026-12-24", "20:00", "23:00", now)?.future).toBe(true)
        expect(periodOf("", "20:00", "23:00", now)).toBeNull()
    })
})
