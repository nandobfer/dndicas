/** @vitest-environment happy-dom */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { EXCHANGE_CONFIRMATION_TIMEOUT_MS, ExternalAppConnectPage } from "@/features/external-apps/external-app-connect-page"

const CHANNEL = "canalAleatorio_0123456789"
const NONCE = "nonce-0123456789"
const VALID_QUERY = `app=bardin&channelId=${CHANNEL}&nonce=${NONCE}`

const state = vi.hoisted(() => ({
    search: new URLSearchParams(),
    auth: { isLoaded: true, isSignedIn: true, fullName: "Ana Aventureira" as string | null, email: "ana@example.com" as string | null, imageUrl: null as string | null },
    signInRedirect: null as string | null,
}))

vi.mock("next/navigation", () => ({ useSearchParams: () => state.search }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => state.auth }))
vi.mock("@/features/auth/auth-components", () => ({
    SignIn: ({ forceRedirectUrl }: { forceRedirectUrl?: string }) => {
        state.signInRedirect = forceRedirectUrl ?? null
        return <div data-testid="sign-in" />
    },
}))

const pusher = vi.hoisted(() => {
    const handlers = new Map<string, (payload: unknown) => void>()
    const channel = { bind: vi.fn((event: string, handler: (payload: unknown) => void) => handlers.set(event, handler)), unbind: vi.fn() }
    return { handlers, channel, subscribe: vi.fn(() => channel), unsubscribe: vi.fn() }
})
vi.mock("@/core/realtime/pusher-browser-config", () => ({ getPusherBrowserConfig: async () => ({ key: "k", cluster: "sa1" }) }))
vi.mock("@/core/realtime/pusher-browser-service", () => ({
    PusherBrowserService: { getInstance: () => ({ subscribe: pusher.subscribe, unsubscribe: pusher.unsubscribe }) },
}))

/** Simula a confirmação que o servidor publica depois da troca do app. */
const confirmExchange = (payload: unknown = { nonce: NONCE, ok: true }) => act(() => pusher.handlers.get("app-auth-completed")?.(payload))

type FetchReply = { ok: boolean; status: number; body: unknown }
let handoffReplies: FetchReply[] = []
let appReply: FetchReply = { ok: true, status: 200, body: { success: true, data: { clientId: "bardin", name: "Bardin" } } }
const fetchMock = vi.fn(async (input: string, _init?: RequestInit) => {
    const reply = input.includes("/api/external-apps/handoff") ? (handoffReplies.shift() ?? { ok: true, status: 200, body: { success: true, data: { appName: "Bardin" } } }) : appReply
    return { ok: reply.ok, status: reply.status, json: async () => reply.body } as Response
})

const handoffCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/external-apps/handoff"))

describe("página /conectar (DND-82)", () => {
    beforeEach(() => {
        vi.useRealTimers()
        fetchMock.mockClear()
        pusher.handlers.clear()
        pusher.subscribe.mockClear()
        handoffReplies = []
        appReply = { ok: true, status: 200, body: { success: true, data: { clientId: "bardin", name: "Bardin" } } }
        state.search = new URLSearchParams(VALID_QUERY)
        state.auth = { isLoaded: true, isSignedIn: true, fullName: "Ana Aventureira", email: "ana@example.com", imageUrl: null }
        state.signInRedirect = null
        global.fetch = fetchMock as unknown as typeof fetch
    })

    it("link sem canal ou com canal curto mostra Link inválido e não consulta nada", () => {
        state.search = new URLSearchParams(`app=bardin&channelId=curto&nonce=${NONCE}`)
        render(<ExternalAppConnectPage />)
        expect(screen.getByText("Link inválido")).toBeInTheDocument()
        expect(fetchMock).not.toHaveBeenCalled()
    })

    it("app inexistente ou inativo mostra App não autorizado e não publica", async () => {
        appReply = { ok: false, status: 404, body: { success: false, error: "não autorizado" } }
        render(<ExternalAppConnectPage />)
        expect(await screen.findByText("App não autorizado")).toBeInTheDocument()
        expect(screen.getByText("Este app não está autorizado a usar a sua conta do Dungeons & Dicas.")).toBeInTheDocument()
        expect(handoffCalls()).toHaveLength(0)
    })

    it("visitante vê o login com o retorno para a própria página", async () => {
        state.auth = { ...state.auth, isSignedIn: false }
        render(<ExternalAppConnectPage />)
        expect(await screen.findByTestId("sign-in")).toBeInTheDocument()
        expect(screen.getByText("Depois do login, você poderá conectar o Bardin.")).toBeInTheDocument()
        expect(state.signInRedirect).toBe(`/conectar?${VALID_QUERY}`)
        expect(handoffCalls()).toHaveLength(0)
    })

    it("logado vê o app e a conta, e nada é publicado antes do clique", async () => {
        render(<ExternalAppConnectPage />)
        expect(await screen.findByText("Conectar o Bardin à sua conta do Dungeons & Dicas")).toBeInTheDocument()
        expect(screen.getByText("Ana Aventureira")).toBeInTheDocument()
        expect(screen.getByText("ana@example.com")).toBeInTheDocument()
        expect(screen.getByText("O Bardin vai receber seu nome, e-mail e foto.")).toBeInTheDocument()
        expect(handoffCalls()).toHaveLength(0)
    })

    it("Conectar publica uma vez, mostra que a autorização foi enviada e só conclui com a confirmação da troca", async () => {
        render(<ExternalAppConnectPage />)
        await waitFor(() => expect(pusher.subscribe).toHaveBeenCalledWith(expect.anything(), `app-auth-${CHANNEL}`))
        fireEvent.click(await screen.findByRole("button", { name: "Conectar" }))
        expect(await screen.findByText("Autorização enviada ao Bardin. Aguardando o Bardin concluir a entrada...")).toBeInTheDocument()
        expect(screen.queryByText("Sua conta foi conectada ao Bardin. Pode fechar esta aba.")).toBeNull()
        expect(handoffCalls()).toHaveLength(1)
        expect(JSON.parse(String(handoffCalls()[0]![1]?.body))).toEqual({ app: "bardin", channelId: CHANNEL, nonce: NONCE })

        confirmExchange({ nonce: "outro-nonce-0000000", ok: true })
        expect(screen.queryByText("Sua conta foi conectada ao Bardin. Pode fechar esta aba.")).toBeNull()
        confirmExchange()
        expect(await screen.findByText("Sua conta foi conectada ao Bardin. Pode fechar esta aba.")).toBeInTheDocument()
    })

    it("sem a confirmação da troca, não anuncia a conexão e oferece Tentar de novo", async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        render(<ExternalAppConnectPage />)
        fireEvent.click(await screen.findByRole("button", { name: "Conectar" }))
        await screen.findByText("Autorização enviada")
        act(() => {
            vi.advanceTimersByTime(EXCHANGE_CONFIRMATION_TIMEOUT_MS + 100)
        })
        expect(await screen.findByText("Sem confirmação")).toBeInTheDocument()
        expect(screen.queryByText("Sua conta foi conectada ao Bardin. Pode fechar esta aba.")).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }))
        await waitFor(() => expect(handoffCalls()).toHaveLength(2))
        await screen.findByText("Autorização enviada")
        confirmExchange()
        expect(await screen.findByText("Sua conta foi conectada ao Bardin. Pode fechar esta aba.")).toBeInTheDocument()
    })

    it("Cancelar não publica", async () => {
        render(<ExternalAppConnectPage />)
        fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }))
        expect(screen.getByText("Conexão cancelada. Pode fechar esta aba.")).toBeInTheDocument()
        expect(handoffCalls()).toHaveLength(0)
    })

    it("erro mostra a mensagem e Tentar de novo publica outra vez", async () => {
        handoffReplies = [{ ok: false, status: 503, body: { success: false, error: "Tempo real indisponível." } }]
        render(<ExternalAppConnectPage />)
        fireEvent.click(await screen.findByRole("button", { name: "Conectar" }))
        expect(await screen.findByText("Tempo real indisponível.")).toBeInTheDocument()
        fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }))
        await waitFor(() => expect(handoffCalls()).toHaveLength(2))
        await screen.findByText("Autorização enviada")
        confirmExchange()
        expect(await screen.findByText("Sua conta foi conectada ao Bardin. Pode fechar esta aba.")).toBeInTheDocument()
    })
})
