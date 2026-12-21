/** @vitest-environment happy-dom */
import { it, expect, vi, beforeEach } from "vitest"
import { renderHook, act, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import type { Campaign } from "@/features/campaigns/types"

const m = vi.hoisted(() => ({ get: vi.fn(), request: vi.fn() }))
vi.mock("@/lib/api", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/api")>()),
    api: { get: m.get, request: m.request },
}))
const { useCampaignBattlemaps } = await import("@/features/campaigns/hooks/useCampaignBattlemaps")

const campaign = { id: "c", accessVersion: 1, me: { userId: "u" } } as unknown as Campaign
const setup = { name: "Cripta", description: "Três câmaras" }
const ok = <T,>(data: T) => ({ data: { success: true, data } })
/** Servidor simulado: um rascunho por X-Operation de criação e um job por X-Operation de planta. */
const server = { drafts: new Map<string, { id: string; revision: number }>(), jobs: new Set<string>(), losePlan: 0 }
beforeEach(() => {
    vi.clearAllMocks()
    server.drafts.clear()
    server.jobs.clear()
    server.losePlan = 0
    m.get.mockImplementation(() => new Promise(() => {}))
    m.request.mockImplementation(async ({ url, headers }: { url: string; headers: Record<string, string> }) => {
        const op = headers["X-Operation"]
        if (url.endsWith("/battlemaps")) {
            if (!server.drafts.has(op)) server.drafts.set(op, { id: "d" + server.drafts.size, revision: 1 })
            return ok(server.drafts.get(op))
        }
        server.jobs.add(op)
        if (server.losePlan-- > 0) throw new Error("resposta perdida")
        return ok({ id: url.split("/").at(-2), revision: 2, job: "j" })
    })
})
const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
)

it("repetir a confirmação após perder a resposta da planta retoma o mesmo rascunho e a mesma operação", async () => {
    server.losePlan = 1
    const { result } = renderHook(() => useCampaignBattlemaps(campaign), { wrapper })
    const onError = vi.fn(),
        onSuccess = vi.fn()
    act(() => result.current.request(setup, { onError, onSuccess }))
    await waitFor(() => expect(onError).toHaveBeenCalledOnce())
    act(() => result.current.request(setup, { onError, onSuccess }))
    await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce())
    expect(server.drafts.size).toBe(1)
    expect(server.jobs.size).toBe(1)
    const creates = m.request.mock.calls.filter(([r]) => r.url.endsWith("/battlemaps"))
    expect(creates).toHaveLength(1)
})
it("depois do sucesso, uma nova solicitação cria outro rascunho", async () => {
    const { result } = renderHook(() => useCampaignBattlemaps(campaign), { wrapper })
    const onSuccess = vi.fn()
    act(() => result.current.request(setup, { onSuccess }))
    await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce())
    act(() => result.current.request(setup, { onSuccess }))
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(2))
    expect(server.drafts.size).toBe(2)
})
