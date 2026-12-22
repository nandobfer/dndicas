/** @vitest-environment happy-dom */
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { OPEX_SESSION_UPDATED_EVENT } from "@/features/opex-agent/constants"
import { DEFAULT_OPEX_AGENT_SETTINGS } from "@/features/opex-agent/schemas"
import type { OpexSessionDto } from "@/features/opex-agent/types"
import { renderWithQueryClient } from "../../test-utils"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
const pusher = vi.hoisted(() => ({ bind: vi.fn(), unbind: vi.fn(), acquire: vi.fn(), release: vi.fn() }))

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
    usePathname: () => "/campanhas/c1",
    useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({
    isPusherClientAvailable: () => true,
    acquireChannel: (name: string) => {
        pusher.acquire(name)
        return { bind: pusher.bind, unbind: pusher.unbind }
    },
    releaseChannel: pusher.release,
}))
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), api: http }))

const { JournalAgentTab } = await import("@/features/campaigns/components/journal/JournalAgent")

const BASE = "/campaigns/c1/journal/agent"
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const session = (title: string) => ({ id: "s1", title, summary: "", titleSource: "auto", status: "idle", lastError: null, archived: false, messageCount: 0, lastMessageAt: "2026-12-22T10:00:00.000Z" }) as OpexSessionDto

let sessions: OpexSessionDto[]

beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessions = []
    // A resposta ao vivo do chat usa `fetch`: sem rede nos testes.
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => undefined)))
    http.get.mockImplementation(async (url: string) => {
        if (url === `${BASE}/status`) return ok({ available: true, reason: null, role: "user", ownerKey: "u-u-ana", modelLabel: "Modelo de teste", files: DEFAULT_OPEX_AGENT_SETTINGS.files })
        if (url === `${BASE}/sessions`) return ok(sessions)
        if (url === `${BASE}/sessions/s1`) return ok({ session: sessions[0], messages: [] })
        throw new Error(`rota inesperada ${url}`)
    })
})

afterEach(() => vi.unstubAllGlobals())

// Painel real, sem mock: fora do botão flutuante, a aba precisa montar tudo o que ele exige.
describe("aba Consultar com o painel real", () => {
    it("abre o chat da campanha, com as sugestões e o campo de mensagem", async () => {
        renderWithQueryClient(<JournalAgentTab campaignId="c1" />)
        expect(await screen.findByText("Modelo de teste")).toBeTruthy()
        expect(await screen.findByRole("button", { name: "Quais missões estão ativas?" })).toBeTruthy()
        expect(screen.getByPlaceholderText("Pergunte sobre a campanha…")).toBeTruthy()
    })

    it("uma sugestão cria a conversa e abre a aba dela", async () => {
        http.post.mockImplementation(async () => {
            sessions = [session("Missões ativas")]
            return ok({ session: sessions[0], message: null })
        })
        renderWithQueryClient(<JournalAgentTab campaignId="c1" />)
        await screen.findByText("Modelo de teste")
        fireEvent.click(await screen.findByRole("button", { name: "Quais missões estão ativas?" }))
        expect(await screen.findByRole("tab", { name: /Missões ativas/ })).toBeTruthy()
        expect(http.post).toHaveBeenCalledWith(`${BASE}/sessions`, { text: "Quais missões estão ativas?" })
    })

    it("assina o canal do usuário e relê as conversas quando uma muda", async () => {
        const { unmount } = renderWithQueryClient(<JournalAgentTab campaignId="c1" />)
        await waitFor(() => expect(pusher.bind.mock.calls.some(([event]) => event === OPEX_SESSION_UPDATED_EVENT)).toBe(true))
        await screen.findByText("Modelo de teste")
        const reads = () => http.get.mock.calls.filter(([url]) => url === `${BASE}/sessions`).length
        const before = reads()
        const [, onUpdated] = pusher.bind.mock.calls.filter(([event]) => event === OPEX_SESSION_UPDATED_EVENT).at(-1)!
        act(() => onUpdated({ id: "s1" }))
        await waitFor(() => expect(reads()).toBeGreaterThan(before))
        unmount()
        expect(pusher.release).toHaveBeenCalledTimes(pusher.acquire.mock.calls.length)
    })
})
