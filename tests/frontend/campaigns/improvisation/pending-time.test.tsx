/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { PendingTime } from "@/features/campaigns/components/shield/PendingTime"
import type { PendingTimeRequest } from "@/features/campaigns/improvisation/requests"

/** O pedido enviado, com as consultas reais e sem nenhum aviso em tempo real (DND-176). */

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/" }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isLoaded: true, can: () => true }) }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
vi.mock("@/features/opex-agent/hooks/useOpexSettings", () => ({ useOpexView: () => ({ data: { availability: { available: true, reason: null } } }) }))

const C = "1".padStart(24, "0")
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const row = { request: { requestId: "00000000-0000-4000-8000-000000000009", action: "end", minutes: 30, told: "", place: null }, chat: "s1", focus: [] } as unknown as PendingTimeRequest

let session: { id: string; status: string; lastMessageAt: string } | Error
beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
    session = { id: "s1", status: "running", lastMessageAt: "1" }
    http.get.mockImplementation(async (path: string) => {
        if (path === "/opex/status") return ok({ role: "user", ownerKey: "u-ana" })
        if (path === "/opex/sessions") {
            if (session instanceof Error) throw session
            return ok([session])
        }
        return ok({ campaignId: C, canEdit: true, items: [] })
    })
})
afterEach(() => void vi.useRealTimers())

const card = () => within(screen.getByRole("group", { name: "Pedido: Encerrar a sessão" }))
const status = () => card().getByRole("status").textContent
const buttons = () => card().getAllByRole("button").map((button) => button.textContent?.trim())
async function working() {
    const onEdit = vi.fn()
    renderWithQueryClient(<PendingTime campaignId={C} row={row} onEdit={onEdit} />)
    await waitFor(() => expect(buttons()).toEqual(["Abrir conversa", "Desistir"]))
    expect(status()).toBe("Preparando as opções. Você pode seguir com a cena.")
    return onEdit
}
const later = () => act(async () => void (await vi.advanceTimersByTimeAsync(5_000)))

describe("a resposta terminou e o aviso não chegou", () => {
    it("a cena confere sozinha e devolve o pedido", async () => {
        const onEdit = await working()
        session = { id: "s1", status: "error", lastMessageAt: "2" }
        await later()
        await waitFor(() => expect(status()).toContain("parou sem guardar nenhuma opção"))
        expect(buttons()).toEqual(["Pedir de novo", "Editar pedido", "Abrir conversa", "Desistir"])
        fireEvent.click(card().getByRole("button", { name: "Editar pedido" }))
        expect(onEdit).toHaveBeenCalledWith(row)
    })

    it("sem conseguir conferir, diz isso e deixa pedir de novo; volta a esperar se ele ainda trabalha", async () => {
        await working()
        session = new Error("sem rede")
        await later()
        await waitFor(() => expect(status()).toContain("Não foi possível conferir a resposta do Agente Opex."))
        expect(buttons()).toContain("Pedir de novo")
        session = { id: "s1", status: "running", lastMessageAt: "1" }
        await later()
        await waitFor(() => expect(status()).toContain("Preparando as opções."))
    })
})
