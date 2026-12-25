/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { AxiosError, AxiosHeaders } from "axios"
import { CampaignPage } from "@/features/campaigns/components/CampaignPage"
import type { TableSignals } from "@/features/campaigns/table/telemetry"
import { Collected, client, collected, connectCollector, leavePage } from "./collector"

const api = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock("@/core/auth/server", () => ({ auth: async () => ({ userId: "u" }) }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ isSignedIn: true, userId: "u", user: null, can: () => false, canAny: () => false }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: () => ({ bind: vi.fn(), unbind: vi.fn() }), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: { get: api.get, post: vi.fn() } }))
vi.mock("@/features/campaigns/hooks/useCampaignRealtime", () => ({ useCampaignRealtime: () => ({ revoke: vi.fn(), revoked: false }), useCampaignPresence: () => null, presenceLabel: () => "" }))
vi.mock("@/features/campaigns/components/preparation/CampaignPreparation", () => ({ CampaignPreparation: () => null }))
/** A mesa de verdade está em `table.test.tsx`: aqui importa só se a página entrega a espera a ela. */
vi.mock("@/features/campaigns/components/table/CampaignTable", () => ({ default: ({ signals }: { signals?: TableSignals }) => <button onClick={() => signals?.usable()}>Mesa pronta</button> }))

const me = { userId: "u", id: "1", name: "Ana", role: "player", primaryColor: "#123456" }
const campaign = (over = {}) => ({ data: { success: true, data: { id: "c", name: "Ilha", ownerName: "Bia", status: "active", accessVersion: 1, me, members: [me], updatedAt: new Date().toISOString(), coverUrl: null, ...over } } })
const failure = (status: number) => new AxiosError("x", "ERR", undefined, undefined, { status, statusText: "", data: {}, headers: {}, config: { headers: new AxiosHeaders() } })
const page = (
    <Collected>
        <CampaignPage campaignId="c" table />
    </Collected>
)
const count = () => Object.fromEntries(["ok", "error", "cancelled"].map((outcome) => [outcome, collected("campaigns.table.open", outcome)]))
let before: ReturnType<typeof count>
/** O que esta abertura deixou nas métricas, já entregue à rota. */
const gained = async (expected: Record<string, number>) => {
    await waitFor(() => {
        leavePage()
        expect(Object.fromEntries(Object.entries(count()).map(([key, value]) => [key, value - before[key]!]).filter(([, value]) => value))).toEqual(expected)
    })
}
beforeEach(() => {
    client.clear()
    connectCollector()
    before = count()
})
afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
})

it.each([404, 403, 500])("a campanha que não carrega (%i) é uma abertura que falhou, e sair depois não conta de novo", async (status) => {
    api.get.mockRejectedValue(failure(status))
    const view = render(page)
    await screen.findByText(status === 404 ? "Campanha não encontrada" : "Não foi possível abrir a campanha")
    await gained({ error: 1 })
    view.rerender(<Collected />)
    await gained({ error: 1 })
})

it("sair enquanto a campanha carrega é cancelamento", async () => {
    api.get.mockReturnValue(new Promise(() => {}))
    const view = render(page)
    screen.getByLabelText("Carregando campanha")
    view.rerender(<Collected />)
    await gained({ cancelled: 1 })
})

it("a abertura termina na mesa, e tentar de novo depois da falha é outra abertura", async () => {
    api.get.mockRejectedValue(failure(500))
    const view = render(page)
    await screen.findByText("Não foi possível abrir a campanha")
    api.get.mockResolvedValue(campaign())
    fireEvent.click(screen.getByRole("button", { name: /tentar novamente/i }))
    fireEvent.click(await screen.findByText("Mesa pronta"))
    await gained({ error: 1, ok: 1 })
    view.rerender(<Collected />)
    await gained({ error: 1, ok: 1 })
})

it("abrir direto pelo link é uma abertura só, mesmo com a página remontando quando a campanha chega", async () => {
    api.get.mockResolvedValue(campaign())
    const view = render(page)
    fireEvent.click(await screen.findByText("Mesa pronta"))
    await gained({ ok: 1 })
    view.rerender(<Collected />)
    await gained({ ok: 1 })
    view.rerender(page)
    view.rerender(<Collected />)
    await gained({ ok: 1, cancelled: 1 })
})

it("a campanha arquivada não tem mesa a abrir e não conta", async () => {
    api.get.mockResolvedValue(campaign({ status: "archived" }))
    const view = render(page)
    await screen.findByText("Ilha")
    view.rerender(<Collected />)
    leavePage()
    await act(async () => {})
    await gained({})
})
