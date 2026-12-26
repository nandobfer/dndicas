/** @vitest-environment happy-dom */
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { OpexChat } from "@/features/opex-agent/components/chat/OpexChat"
import { OpexDraftChat } from "@/features/opex-agent/components/chat/OpexDraftChat"
import { requestText } from "@/features/campaigns/improvisation/time"
import type { OpexComposeRequest } from "@/features/opex-agent/compose"
import type { OpexFocusItem } from "@/features/opex-agent/focus"
import { useProvideOpexFocus } from "@/features/opex-agent/hooks/useOpexFocus"
import { DEFAULT_OPEX_AGENT_SETTINGS } from "@/features/opex-agent/schemas"
import { renderWithQueryClient } from "../test-utils"

const m = vi.hoisted(() => ({
    http: { get: vi.fn(), post: vi.fn() },
    campaignId: "00000000000000000000000a" as string | null,
    live: null as object | null,
    loading: false,
}))
vi.mock("@/features/opex-agent/components/OpexScopeProvider", () => ({ OPEX_SETTINGS_PAGE_HREF: "/", useOpexScope: () => ({ http: m.http, apiBase: "/opex", queryPrefix: "opex-agent", campaignId: m.campaignId, role: "user" }) }))
vi.mock("@/features/opex-agent/hooks/useOpexSettings", () => ({ useOpexView: () => ({ data: m.loading ? undefined : { availability: { available: true, reason: null }, files: DEFAULT_OPEX_AGENT_SETTINGS.files } }) }))
vi.mock("@/features/opex-agent/hooks/useOpexStream", () => ({ useOpexStream: () => ({ live: m.live, settled: null, status: m.live ? "running" : "idle", connected: true }) }))
vi.mock("@/features/opex-agent/hooks/useOpexUploads", () => ({ useOpexUploads: () => ({ items: [], ready: [], enqueue: vi.fn(), retry: vi.fn(), remove: vi.fn(), clearSent: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const C = "00000000000000000000000a"
const session = { id: "s1", title: "Mesa", status: "idle", messageCount: 0, lastMessageAt: "2026-01-01T00:00:00.000Z" }
const scene: OpexFocusItem = { kind: "scene", id: "00000000-0000-4000-8000-000000000001", label: "Praça" }
const open: OpexFocusItem = { kind: "session", id: "00000000-0000-4000-8000-000000000002", label: "Chegada" }
const OTHER = "00000000000000000000000b"
const request: OpexComposeRequest = { text: "Improvise um rumor.", campaignId: C, focus: [scene] }
const stored = { kind: "message", job: null, files: [], parts: [], error: null, usage: null, durationMs: null, model: null, campaignId: C, createdAt: "2026-01-01T00:00:00.000Z" }
const ok = (data: unknown) => ({ data: { success: true, data } })
const field = () => screen.getByRole("textbox") as HTMLTextAreaElement
const type = (value: string) => fireEvent.change(field(), { target: { value } })
const ids = (items: { kind: string; id: string }[]) => items.map(({ kind, id }) => ({ kind, id }))

/** A tela da campanha, que publica o que está aberto. */
function Screen({ children }: { children: React.ReactNode }) {
    useProvideOpexFocus(C, [open])
    return children
}

beforeEach(() => {
    m.campaignId = C
    m.live = null
    m.loading = false
    m.http.get.mockReset().mockResolvedValue(ok({ session, messages: [] }))
    let sent = 0
    m.http.post.mockReset().mockImplementation(async (path: string, body: { text: string; campaignId: string | null }) =>
        ok(path.endsWith("/messages") ? { ...stored, id: `m${++sent}`, role: "user", text: body.text, status: "complete", campaignId: body.campaignId } : { session, message: null }),
    )
})

describe("pedido vindo da tela numa conversa nova", () => {
    it("cria a conversa uma vez, com a campanha e o foco do pedido somado ao da tela", async () => {
        const created = vi.fn()
        const taken = vi.fn()
        const { rerender } = renderWithQueryClient(<Screen><OpexDraftChat onCreated={created} request={request} onRequestTaken={taken} /></Screen>)
        await waitFor(() => expect(created).toHaveBeenCalledWith("s1", undefined))
        rerender(<Screen><OpexDraftChat onCreated={created} request={request} onRequestTaken={taken} /></Screen>)
        expect(taken).toHaveBeenCalledTimes(1)
        expect(m.http.post).toHaveBeenCalledTimes(1)
        const [path, body] = m.http.post.mock.calls[0]!
        expect(path).toBe("/opex/sessions")
        expect(body).toMatchObject({ text: request.text, campaignId: C })
        expect(ids(body.focus)[0]).toEqual({ kind: "scene", id: scene.id })
    })

    it("se falhar, o pedido volta ao campo sem apagar o que já estava escrito", async () => {
        let fail: (error: Error) => void = () => undefined
        m.http.post.mockImplementation(() => new Promise((_, reject) => (fail = reject)))
        renderWithQueryClient(<OpexDraftChat onCreated={vi.fn()} request={request} />)
        await waitFor(() => expect(m.http.post).toHaveBeenCalled())
        type("minha pergunta")
        await act(async () => fail(new Error("sem rede")))
        await waitFor(() => expect(field().value).toBe("minha pergunta\n\nImprovise um rumor."))
    })
})

describe("pedido vindo da tela numa conversa aberta", () => {
    it("envia na mesma conversa", async () => {
        renderWithQueryClient(<OpexChat sessionId="s1" request={request} />)
        await waitFor(() => expect(m.http.post).toHaveBeenCalledTimes(1))
        const [path, body] = m.http.post.mock.calls[0]!
        expect(path).toBe("/opex/sessions/s1/messages")
        expect(body).toMatchObject({ text: request.text, campaignId: C })
        expect(ids(body.focus)).toEqual([{ kind: "scene", id: scene.id }])
    })

    it("com uma resposta em andamento, espera no campo em vez de ser recusado", async () => {
        m.live = { id: "a", parts: [], status: "running" }
        renderWithQueryClient(<OpexChat sessionId="s1" request={request} />)
        await waitFor(() => expect(field().value).toBe(request.text))
        expect(m.http.post).not.toHaveBeenCalled()
    })

    it("a pessoa troca de campanha enquanto o chat carrega: nada sai, e o pedido espera ela voltar", async () => {
        m.loading = true
        const { rerender } = renderWithQueryClient(<OpexChat sessionId="s1" request={request} />)
        await waitFor(() => expect(m.http.get).toHaveBeenCalled())
        for (const elsewhere of [OTHER, null]) {
            m.loading = false
            m.campaignId = elsewhere
            rerender(<OpexChat sessionId="s1" request={request} />)
            expect(await screen.findByText(/texto esperando/)).toBeTruthy()
            expect(field().value).toBe("")
            fireEvent.keyDown(field(), { key: "Enter" })
            expect(m.http.post).not.toHaveBeenCalled()
        }
        m.campaignId = C
        rerender(<OpexChat sessionId="s1" request={request} />)
        expect(field().value).toBe(request.text)
        fireEvent.click(screen.getByRole("button", { name: "Enviar mensagem" }))
        await waitFor(() => expect(m.http.post).toHaveBeenCalledTimes(1))
        const body = m.http.post.mock.calls[0]![1]
        expect(body).toMatchObject({ text: request.text, campaignId: C })
        expect(ids(body.focus)).toEqual([{ kind: "scene", id: scene.id }])
    })

    it("envio recusado e troca de campanha: o texto espera na campanha dele, e o campo segue livre na outra", async () => {
        m.http.post.mockRejectedValueOnce(new Error("ocupado"))
        const { rerender } = renderWithQueryClient(<OpexChat sessionId="s1" request={request} />)
        await waitFor(() => expect(field().value).toBe(request.text))
        m.campaignId = OTHER
        rerender(<OpexChat sessionId="s1" request={request} />)
        fireEvent.keyDown(field(), { key: "Enter" })
        expect(m.http.post).toHaveBeenCalledTimes(1)
        type("Olá")
        fireEvent.keyDown(field(), { key: "Enter" })
        await waitFor(() => expect(m.http.post).toHaveBeenCalledTimes(2))
        expect(m.http.post.mock.calls[1]![1]).toMatchObject({ text: "Olá", campaignId: OTHER, focus: [] })
        m.campaignId = C
        rerender(<OpexChat sessionId="s1" request={request} />)
        expect(field().value).toBe(request.text)
        // Apagar o texto solta o campo.
        type("")
        expect(screen.queryByText(/texto esperando/)).toBeNull()
    })

    it("dois pedidos feitos em campanhas diferentes durante uma resposta esperam separados, e cada um sai na sua", async () => {
        const store: OpexFocusItem = { kind: "scene", id: "00000000-0000-4000-8000-000000000003", label: "Mercado" }
        const second: OpexComposeRequest = { text: "Improvise uma loja.", campaignId: OTHER, focus: [store] }
        m.live = { id: "a", parts: [], status: "running" }
        const { rerender } = renderWithQueryClient(<OpexChat sessionId="s1" request={request} />)
        await waitFor(() => expect(field().value).toBe(request.text))
        m.campaignId = OTHER
        rerender(<OpexChat sessionId="s1" request={second} />)
        await waitFor(() => expect(field().value).toBe(second.text))
        expect(screen.getByText(/texto esperando/)).toBeTruthy()

        m.live = null
        rerender(<OpexChat sessionId="s1" request={null} />)
        fireEvent.click(await screen.findByRole("button", { name: "Enviar mensagem" }))
        await waitFor(() => expect(m.http.post).toHaveBeenCalledTimes(1))
        expect(m.http.post.mock.calls[0]![1]).toMatchObject({ text: second.text, campaignId: OTHER })
        expect(ids(m.http.post.mock.calls[0]![1].focus)).toEqual([{ kind: "scene", id: store.id }])
        await waitFor(() => expect(field().value).toBe(""))

        m.campaignId = C
        rerender(<OpexChat sessionId="s1" request={null} />)
        expect(field().value).toBe(request.text)
        await waitFor(() => expect((screen.getByRole("button", { name: "Enviar mensagem" }) as HTMLButtonElement).disabled).toBe(false))
        fireEvent.click(screen.getByRole("button", { name: "Enviar mensagem" }))
        await waitFor(() => expect(m.http.post).toHaveBeenCalledTimes(2))
        expect(m.http.post.mock.calls[1]![1]).toMatchObject({ text: request.text, campaignId: C })
        expect(ids(m.http.post.mock.calls[1]![1].focus)).toEqual([{ kind: "scene", id: scene.id }])
    })

    it.each([["envia", () => fireEvent.keyDown(field(), { key: "Enter" })], ["apaga", () => type("")]])("o que foi digitado em outra campanha não reaparece quando a pessoa %s o pedido desta", async (_how, clear) => {
        m.live = { id: "a", parts: [], status: "running" }
        const { rerender } = renderWithQueryClient(<OpexChat sessionId="s1" request={request} />)
        await waitFor(() => expect(field().value).toBe(request.text))
        const goTo = (campaignId: string | null) => {
            m.campaignId = campaignId
            rerender(<OpexChat sessionId="s1" request={null} />)
        }
        goTo(OTHER)
        type("O barão é o vampiro.")
        goTo(null)
        expect(field().value).toBe("")
        type("Como funciona descanso?")

        m.live = null
        goTo(C)
        expect(field().value).toBe(request.text)
        clear()
        await waitFor(() => expect(field().value).toBe(""))
        expect(screen.getByText(/texto esperando fora desta campanha/)).toBeTruthy()

        goTo(OTHER)
        expect(field().value).toBe("O barão é o vampiro.")
        goTo(null)
        expect(field().value).toBe("Como funciona descanso?")
        for (const [, body] of m.http.post.mock.calls) expect(body).toMatchObject({ text: request.text, campaignId: C })
    })

    it("recusado depois de a pessoa mudar de lugar, o texto volta para onde foi escrito", async () => {
        let fail: (error: Error) => void = () => undefined
        m.http.post.mockImplementation(() => new Promise((_, reject) => (fail = reject)))
        m.campaignId = null
        const { rerender } = renderWithQueryClient(<OpexChat sessionId="s1" />)
        await screen.findByRole("textbox")
        type("Como funciona descanso?")
        fireEvent.keyDown(field(), { key: "Enter" })
        await waitFor(() => expect(m.http.post).toHaveBeenCalled())
        m.campaignId = C
        rerender(<OpexChat sessionId="s1" />)
        await act(async () => fail(new Error("sem rede")))
        expect(await screen.findByText(/texto esperando fora desta campanha/)).toBeTruthy()
        expect(field().value).toBe("")
        m.campaignId = null
        rerender(<OpexChat sessionId="s1" />)
        expect(field().value).toBe("Como funciona descanso?")
    })

    it("a origem do texto vai junto quando a conversa nova vira uma aba", async () => {
        const created = vi.fn()
        m.http.post.mockRejectedValueOnce(new Error("sem rede"))
        const view = renderWithQueryClient(<OpexDraftChat onCreated={created} request={request} />)
        await waitFor(() => expect(field().value).toBe(request.text))
        fireEvent.change(view.container.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "a.txt")] } })
        await waitFor(() => expect(created).toHaveBeenCalled())
        const [, draft] = created.mock.calls[0]!
        view.unmount()
        m.campaignId = OTHER
        renderWithQueryClient(<OpexChat sessionId="s1" initialDraft={draft} />)
        expect(await screen.findByText(/texto esperando/)).toBeTruthy()
        expect(field().value).toBe("")
    })

    it("“Tentar de novo” não reenvia em outra campanha a pergunta feita nesta", async () => {
        const messages = [{ ...stored, id: "q", role: "user", text: "Quem é a bruxa?", status: "complete" }, { ...stored, id: "a", role: "assistant", text: "", status: "error", error: "caiu" }]
        m.http.get.mockResolvedValue(ok({ session, messages }))
        const { rerender } = renderWithQueryClient(<OpexChat sessionId="s1" />)
        expect(await screen.findByRole("button", { name: /Tentar/ })).toBeTruthy()
        m.campaignId = OTHER
        rerender(<OpexChat sessionId="s1" />)
        expect(screen.queryByRole("button", { name: /Tentar/ })).toBeNull()
    })
})

describe("pedido de tempo (DND-176)", () => {
    const time = { requestId: "00000000-0000-4000-8000-000000000009", action: "end" as const, minutes: 30, told: "", place: null }
    const timed: OpexComposeRequest = { text: requestText(time), campaignId: C, focus: [scene], time }

    it("“Tentar de novo” reenvia o mesmo pedido e o mesmo foco, não só o texto", async () => {
        const messages = [
            { ...stored, id: "q", role: "user", text: timed.text, status: "complete", request: { focus: [{ kind: scene.kind, id: scene.id }], time } },
            { ...stored, id: "a", role: "assistant", text: "", status: "error", error: "caiu" },
        ]
        m.http.get.mockResolvedValue(ok({ session, messages }))
        renderWithQueryClient(<OpexChat sessionId="s1" />)
        fireEvent.click(await screen.findByRole("button", { name: /Tentar/ }))
        await waitFor(() => expect(m.http.post).toHaveBeenCalledTimes(1))
        expect(m.http.post.mock.calls[0]![1]).toMatchObject({ text: timed.text, time, focus: [{ kind: "scene", id: scene.id }] })
    })

    it("o pedido que esperou no campo sai inteiro", async () => {
        m.live = { id: "a", parts: [], status: "running" }
        const { rerender } = renderWithQueryClient(<OpexChat sessionId="s1" request={timed} />)
        await waitFor(() => expect(field().value).toBe(timed.text))
        m.live = null
        rerender(<OpexChat sessionId="s1" />)
        fireEvent.click(await screen.findByRole("button", { name: "Enviar mensagem" }))
        await waitFor(() => expect(m.http.post).toHaveBeenCalledTimes(1))
        expect(m.http.post.mock.calls[0]![1]).toMatchObject({ time })
    })

    it("reescrito no campo, o pedido deixa de ir junto", async () => {
        m.live = { id: "a", parts: [], status: "running" }
        const { rerender } = renderWithQueryClient(<OpexChat sessionId="s1" request={timed} />)
        await waitFor(() => expect(field().value).toBe(timed.text))
        type("Encerre em 45 minutos.")
        m.live = null
        rerender(<OpexChat sessionId="s1" />)
        fireEvent.click(await screen.findByRole("button", { name: "Enviar mensagem" }))
        await waitFor(() => expect(m.http.post).toHaveBeenCalledTimes(1))
        expect(m.http.post.mock.calls[0]![1].time).toBeUndefined()
    })
})
