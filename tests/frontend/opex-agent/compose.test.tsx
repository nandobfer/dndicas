/** @vitest-environment happy-dom */
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { OpexChat } from "@/features/opex-agent/components/chat/OpexChat"
import { OpexDraftChat } from "@/features/opex-agent/components/chat/OpexDraftChat"
import type { OpexComposeRequest } from "@/features/opex-agent/compose"
import type { OpexFocusItem } from "@/features/opex-agent/focus"
import { useProvideOpexFocus } from "@/features/opex-agent/hooks/useOpexFocus"
import { DEFAULT_OPEX_AGENT_SETTINGS } from "@/features/opex-agent/schemas"
import { renderWithQueryClient } from "../test-utils"

const m = vi.hoisted(() => ({
    http: { get: vi.fn(), post: vi.fn() },
    campaignId: "00000000000000000000000a" as string | null,
    live: null as object | null,
}))
vi.mock("@/features/opex-agent/components/OpexScopeProvider", () => ({ OPEX_SETTINGS_PAGE_HREF: "/", useOpexScope: () => ({ http: m.http, apiBase: "/opex", queryPrefix: "opex-agent", campaignId: m.campaignId, role: "user" }) }))
vi.mock("@/features/opex-agent/hooks/useOpexSettings", () => ({ useOpexView: () => ({ data: { availability: { available: true, reason: null }, files: DEFAULT_OPEX_AGENT_SETTINGS.files } }) }))
vi.mock("@/features/opex-agent/hooks/useOpexStream", () => ({ useOpexStream: () => ({ live: m.live, settled: null, status: m.live ? "running" : "idle", connected: true }) }))
vi.mock("@/features/opex-agent/hooks/useOpexUploads", () => ({ useOpexUploads: () => ({ items: [], ready: [], enqueue: vi.fn(), retry: vi.fn(), remove: vi.fn(), clearSent: vi.fn() }) }))
vi.mock("@/features/opex-agent/components/chat/OpexMessageList", async (original) => ({ ...(await original<object>()), OpexMessageList: () => null }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const C = "00000000000000000000000a"
const session = { id: "s1", title: "Mesa", status: "idle", messageCount: 0, lastMessageAt: "2026-01-01T00:00:00.000Z" }
const scene: OpexFocusItem = { kind: "scene", id: "00000000-0000-4000-8000-000000000001", label: "Praça" }
const open: OpexFocusItem = { kind: "session", id: "00000000-0000-4000-8000-000000000002", label: "Chegada" }
const request: OpexComposeRequest = { text: "Improvise um rumor.", focus: [scene] }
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
    m.http.get.mockReset().mockResolvedValue(ok({ session, messages: [] }))
    m.http.post.mockReset().mockResolvedValue(ok({ session, message: null }))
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

    it("fora da campanha, nenhum foco sai", async () => {
        m.campaignId = null
        renderWithQueryClient(<OpexChat sessionId="s1" request={request} />)
        await waitFor(() => expect(m.http.post).toHaveBeenCalled())
        expect(m.http.post.mock.calls[0]![1]).toMatchObject({ campaignId: null, focus: [] })
    })
})
