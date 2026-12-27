/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { useState } from "react"
import { renderWithQueryClient } from "../test-utils"
import { emptyLobby } from "./lobby-api"
import { CampaignPage } from "@/features/campaigns/components/CampaignPage"
import { CampaignsPage } from "@/features/campaigns/components/CampaignsPage"
import { PacingFields } from "@/features/campaigns/components/preparation/chapters/PacingFields"
import { EMPTY_DEFAULTS } from "@/features/campaigns/format/schema"
import type { Campaign, CampaignMember } from "@/features/campaigns/types"

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn(), patch: vi.fn() }))
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u1" }) }))
vi.mock("@/lib/observability/umami", () => ({ trackCampaignAction: vi.fn() }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api }))

const ok = (data: unknown) => ({ data: { success: true, data } })
const me: CampaignMember = { id: "m1", name: "Ana", role: "owner", userId: "u1", avatarUrl: null, primaryColor: "#ffaa00" }
const base: Campaign = { id: "c1", name: "Ilha", system: "dnd", description: "", ownerName: "Ana", members: [me], me, updatedAt: "2026-12-24T00:00:00.000Z", status: "active", coverUrl: null, accessVersion: 1, format: "campaign", defaults: EMPTY_DEFAULTS }
const nights = { ...EMPTY_DEFAULTS, sessions: 2, minutes: 180 }
let campaigns: Campaign[]
beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    campaigns = []
    api.get.mockImplementation(async (path: string) => {
        const lobby = emptyLobby(path)
        if (lobby) return lobby
        if (path === "/campaigns") return ok(campaigns)
        if (path.endsWith("/copies") || path.endsWith("/sources") || path.endsWith("/pregens")) return ok([])
        if (path.endsWith("/pregen-drafts")) return ok({ canEdit: false, ai: { available: false, reason: null }, images: false, defaults: { count: 1, level: 1 }, batches: [], drafts: [], balance: null })
        if (path.endsWith("/invite")) return ok({ token: "abc" })
        return ok(campaigns[0])
    })
    api.post.mockResolvedValue(ok(base))
    api.patch.mockResolvedValue(ok(base))
})

const pick = (scope: Pick<typeof screen, "getByRole">, group: string, option: string) => {
    const root = within(scope.getByRole("radiogroup", { name: group }))
    fireEvent.click(root.getByRole("radio", { name: option }))
}
const chosen = (scope: Pick<typeof screen, "getByRole">, group: string) => within(scope.getByRole("radiogroup", { name: group })).getByRole("radio", { checked: true }).textContent
const create = async () => {
    renderWithQueryClient(<CampaignsPage />)
    fireEvent.click((await screen.findAllByRole("button", { name: "Nova campanha" }))[0]!)
    return within(await screen.findByRole("dialog"))
}
const edit = async () => {
    renderWithQueryClient(<CampaignPage campaignId="c1" />)
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }))
    return within(await screen.findByRole("dialog"))
}

describe("criar", () => {
    it("one-shot de duas sessões de 3 h, com o total à vista", async () => {
        const dialog = await create()
        expect(dialog.queryByRole("group", { name: "Detalhes do jogo" })).toBeNull()
        pick(dialog, "Formato", "One-shot")
        pick(dialog, "Quantas sessões", "2")
        pick(dialog, "Quanto dura uma sessão", "3h")
        expect(dialog.getByText("2 sessões de 3h · 6h no total")).toBeTruthy()
        fireEvent.change(dialog.getByLabelText(/Nome da campanha/), { target: { value: "A torre" } })
        fireEvent.click(dialog.getByRole("button", { name: "Criar campanha" }))
        await waitFor(() => expect(api.post).toHaveBeenCalledWith("/campaigns", { name: "A torre", description: "", format: "one_shot", defaults: nights }))
    })

    it("aceita mais de quatro sessões e não envia uma duração pela metade", async () => {
        const dialog = await create()
        pick(dialog, "Formato", "One-shot")
        pick(dialog, "Quantas sessões", "Outra")
        fireEvent.change(dialog.getByLabelText("Número de sessões"), { target: { value: "6" } })
        pick(dialog, "Quanto dura uma sessão", "Outra")
        const duration = dialog.getByLabelText("Duração da sessão")
        fireEvent.change(duration, { target: { value: "xis" } })
        fireEvent.change(dialog.getByLabelText(/Nome da campanha/), { target: { value: "A torre" } })
        fireEvent.click(dialog.getByRole("button", { name: "Criar campanha" }))
        await waitFor(() => expect(document.activeElement).toBe(duration))
        expect(api.post).not.toHaveBeenCalled()
        fireEvent.change(duration, { target: { value: "2h30" } })
        fireEvent.blur(duration)
        fireEvent.click(dialog.getByRole("button", { name: "Criar campanha" }))
        await waitFor(() => expect(api.post).toHaveBeenCalledWith("/campaigns", expect.objectContaining({ defaults: { ...EMPTY_DEFAULTS, sessions: 6, minutes: 150 } })))
    })

    it("pelo teclado, confirmar Outra leva ao campo, e as setas continuam no seletor", async () => {
        const dialog = await create()
        pick(dialog, "Formato", "One-shot")
        for (const [group, label, known] of [["Quantas sessões", "Número de sessões", "4"], ["Quanto dura uma sessão", "Duração da sessão", "3h"]] as const) {
            const options = within(dialog.getByRole("radiogroup", { name: group }))
            const other = options.getByRole("radio", { name: "Outra" })
            pick(dialog, group, known)
            const before = other.previousElementSibling as HTMLElement
            fireEvent.click(before)
            before.focus()
            fireEvent.keyDown(before, { key: "ArrowRight" })
            expect(chosen(dialog, group)).toBe("Outra")
            expect(document.activeElement).toBe(other)
            // Enter e espaço num botão chegam como clique.
            fireEvent.click(other)
            expect(document.activeElement).toBe(dialog.getByLabelText(label))
            pick(dialog, group, known)
            expect(dialog.queryByLabelText(label)).toBeNull()
            pick(dialog, group, "Outra")
            expect(document.activeElement).toBe(dialog.getByLabelText(label))
        }
    })

    it("o formato escolhido acompanha a troca para a biblioteca", async () => {
        const dialog = await create()
        pick(dialog, "Formato", "One-shot")
        fireEvent.click(dialog.getByRole("radio", { name: /Usar uma aventura/ }))
        await waitFor(() => expect(chosen(screen, "Formato")).toBe("One-shot"))
    })

    it("se o salvamento falhar, o que foi digitado continua", async () => {
        api.post.mockRejectedValue(new Error("offline"))
        const dialog = await create()
        pick(dialog, "Formato", "One-shot")
        pick(dialog, "Quantas sessões", "3")
        fireEvent.change(dialog.getByLabelText(/Nome da campanha/), { target: { value: "A torre" } })
        fireEvent.click(dialog.getByRole("button", { name: "Criar campanha" }))
        await waitFor(() => expect(api.post).toHaveBeenCalled())
        await waitFor(() => expect(dialog.getByRole("button", { name: "Criar campanha" })).toHaveProperty("disabled", false))
        expect(chosen(dialog, "Quantas sessões")).toBe("3")
        expect(dialog.getByLabelText(/Nome da campanha/)).toHaveProperty("value", "A torre")
    })
})

describe("editar", () => {
    it("reabre com o que foi salvo; alternar o formato mantém os valores e só o que mudou vai no pedido", async () => {
        campaigns = [{ ...base, format: "one_shot", defaults: nights }]
        const dialog = await edit()
        expect([chosen(dialog, "Formato"), chosen(dialog, "Quantas sessões"), chosen(dialog, "Quanto dura uma sessão")]).toEqual(["One-shot", "2", "3h"])
        expect(dialog.getByText(/Mudar o formato não apaga nada/)).toBeTruthy()
        pick(dialog, "Formato", "Campanha")
        expect(chosen(dialog, "Quantas sessões")).toBe("2")
        fireEvent.click(dialog.getByRole("button", { name: "Salvar alterações" }))
        await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/campaigns/c1", { name: "Ilha", description: "", format: "campaign" }))
    })

    it("campanha antiga: a duração desconhecida continua desconhecida", async () => {
        const old: Campaign = { ...base, format: undefined, defaults: undefined }
        campaigns = [old]
        const dialog = await edit()
        expect(chosen(dialog, "Formato")).toBe("Campanha")
        fireEvent.click(dialog.getByRole("button", { name: /Detalhes do jogo/ }))
        expect(chosen(dialog, "Quanto dura uma sessão")).toBe("Não sei")
        pick(dialog, "Formato", "One-shot")
        pick(dialog, "Quantas sessões", "1")
        fireEvent.click(dialog.getByRole("button", { name: "Salvar alterações" }))
        await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/campaigns/c1", { name: "Ilha", description: "", format: "one_shot", defaults: { sessions: 1 } }))
    })

    it("envia só o campo do previsto que mudou", async () => {
        campaigns = [{ ...base, format: "one_shot", defaults: nights }]
        const dialog = await edit()
        pick(dialog, "Quantas sessões", "3")
        fireEvent.click(dialog.getByRole("button", { name: "Salvar alterações" }))
        await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/campaigns/c1", { name: "Ilha", description: "", defaults: { sessions: 3 } }))
    })

    it("a aventura que não diz o formato não o pede ao editar", async () => {
        campaigns = [{ ...base, format: undefined, defaults: undefined, kind: "adventure" }]
        const dialog = await edit()
        expect(dialog.queryByRole("radiogroup", { name: "Formato" })).toBeNull()
        fireEvent.click(dialog.getByRole("button", { name: "Salvar alterações" }))
        await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/campaigns/c1", { name: "Ilha", description: "" }))
    })

    it("a aventura one-shot mostra o dela, mas não o edita", async () => {
        campaigns = [{ ...base, format: "one_shot", defaults: nights, kind: "adventure" }]
        const dialog = await edit()
        expect(dialog.queryByRole("radiogroup", { name: "Formato" })).toBeNull()
        fireEvent.click(dialog.getByRole("button", { name: "Salvar alterações" }))
        await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/campaigns/c1", { name: "Ilha", description: "" }))
    })
})

describe("lista e lobby", () => {
    it("filtra por formato e oferece voltar quando não há nenhuma", async () => {
        campaigns = [base, { ...base, id: "c2", name: "A torre", format: "one_shot", defaults: nights }]
        const view = renderWithQueryClient(<CampaignsPage />)
        expect(await screen.findByText("Ilha")).toBeTruthy()
        expect(screen.getByText("2 sessões de 3h · 6h no total")).toBeTruthy()
        pick(screen, "Formato", "One-shots")
        await waitFor(() => expect(screen.queryByText("Ilha")).toBeNull())
        expect(screen.getByText("A torre")).toBeTruthy()
        view.unmount()

        campaigns = [base]
        renderWithQueryClient(<CampaignsPage />)
        await screen.findByText("Ilha")
        pick(screen, "Formato", "One-shots")
        fireEvent.click(await screen.findByRole("button", { name: "Ver todos os formatos" }))
        expect(await screen.findByText("Ilha")).toBeTruthy()
    })

    it("o detalhe da aventura one-shot tem os selos, o previsto e Criar one-shot, sem nada de jogo", async () => {
        const adventure: Campaign = { ...base, kind: "adventure", format: "one_shot", defaults: nights, adventure: { levels: null, chapters: 1, sessions: 2, created: [], played: false } }
        campaigns = [adventure]
        const view = renderWithQueryClient(<CampaignPage campaignId="c1" />)
        expect(await screen.findByRole("button", { name: "Criar one-shot" })).toBeTruthy()
        expect(screen.getByText("Aventura")).toBeTruthy()
        expect(screen.getByText("One-shot")).toBeTruthy()
        expect(screen.getByText("2 sessões de 3h · 6h no total")).toBeTruthy()
        expect(screen.getByText(/crie uma one-shot com ela/)).toBeTruthy()
        expect(screen.queryByRole("link", { name: "Entrar na mesa" })).toBeNull()
        expect(screen.queryByText(/convite/i)).toBeNull()
        view.unmount()

        campaigns = [{ ...adventure, format: "campaign" }]
        renderWithQueryClient(<CampaignPage campaignId="c1" />)
        expect(await screen.findByRole("button", { name: "Criar campanha" })).toBeTruthy()
        expect(screen.queryByText("One-shot")).toBeNull()
        expect(screen.queryByText("2 sessões de 3h · 6h no total")).toBeNull()
    })

    it("o lobby mostra o formato a todos e o previsto só a quem o recebeu", async () => {
        campaigns = [{ ...base, format: "one_shot", defaults: nights }]
        const view = renderWithQueryClient(<CampaignPage campaignId="c1" />)
        expect(await screen.findByText("One-shot")).toBeTruthy()
        expect(screen.getByText("2 sessões de 3h · 6h no total")).toBeTruthy()
        view.unmount()
        campaigns = [{ ...base, defaults: undefined, format: "one_shot", me: { ...me, role: "player" } }]
        renderWithQueryClient(<CampaignPage campaignId="c1" />)
        expect(await screen.findByText("One-shot")).toBeTruthy()
        expect(screen.queryByText(/sessões de/)).toBeNull()
    })
})

it("ao preparar, a duração da campanha fica a um clique quando o plano já tem outra", () => {
    function Pacing() {
        const [value, set] = useState<{ minutes: number | null; pace: "normal" }>({ minutes: 240, pace: "normal" })
        return <PacingFields value={value} recent={{ minutes: 220, sessions: 3 }} planned={180} onChange={(next) => set({ minutes: next.minutes, pace: "normal" })} />
    }
    renderWithQueryClient(<Pacing />)
    expect(screen.getByText(/Previsto na campanha: 3h/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Usar 3h" }))
    expect(chosen(screen, "Quanto dura uma sessão")).toBe("3h")
    expect(screen.queryByText(/Previsto na campanha/)).toBeNull()
})
