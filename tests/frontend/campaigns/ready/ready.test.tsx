/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import type { PreparationNavigation } from "@/features/campaigns/components/preparation/preparation-navigation"
import { ReadyPage } from "@/features/campaigns/components/preparation/ready/ReadyPage"
import { onOpenShield } from "@/features/campaigns/play/open-shield"
import type { ReadyDto, ReadyEstimateDto, ReadyItemDto } from "@/features/campaigns/ready/dto"
import type { Campaign } from "@/features/campaigns/types"
import { parsePreparation, preparationQuery } from "@/features/campaigns/world/links"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
const push = vi.hoisted(() => vi.fn())
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
vi.mock("@/features/campaigns/components/battlemaps/BattlemapWindow", () => ({ default: ({ draft, sceneId }: { draft: string; sceneId?: string }) => <p>{`Mapa ${draft} de ${sceneId}`}</p> }))

const ok = <T,>(data: T) => ({ data: { success: true, data } })
const refused = (status: number, error: string, code: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error, code } } })
const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign
const path = "/campaigns/c1/ready/s1"
const item = (key: string, kind: ReadyItemDto["kind"], name: string, state: ReadyItemDto["state"], over: Partial<ReadyItemDto> = {}): ReadyItemDto => ({ key, kind, name, sceneIds: [], state, detail: "", causes: [], optional: null, stamp: `v-${key}`, canCheck: false, canPrepare: false, target: null, draft: null, out: false, ...over })

let dto: ReadyDto
let estimate: ReadyEstimateDto
const go = vi.fn()
const posts = (action: string) => http.post.mock.calls.filter(([url]) => url === `${path}/${action}`).map(([, body, config]) => ({ body, headers: (config as { headers?: Record<string, string> } | undefined)?.headers }))
const show = async (windowed = false) => {
    renderWithQueryClient(<ReadyPage campaign={campaign} navigation={{ go, windowed } as unknown as PreparationNavigation} sessionId="s1" />)
    await screen.findByText("Conferência: Descida")
}

beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    estimate = { pending: 2, parts: [{ key: "sheets", label: "Fichas escritas", count: 1, usd: 0.02 }, { key: "maps", label: "Mapas gerados, no máximo", count: 1, usd: null }], usd: 0.02, partial: true, unknownRest: false }
    dto = {
        campaignId: "c1",
        sessionId: "s1",
        title: "Descida",
        canEdit: true,
        lived: false,
        route: null,
        scenes: [{ id: "c-1", title: "Portão", played: false, out: false }, { id: "c-2", title: "Altar", played: false, out: false }],
        items: [
            item("script", "script", "Roteiro", "ready"),
            item("cast:1", "cast", "Mira", "failed", { canPrepare: true, detail: "A imagem falhou.", target: "1" }),
            item("cast:2", "cast", "Tobias", "adjust", { canCheck: true, target: "2" }),
            item("place:1", "place", "Portão", "decide", { sceneIds: ["c-1"], target: "c-1", draft: "d1" }),
        ],
        run: null,
    }
    http.get.mockImplementation(async () => ok(dto))
    http.post.mockImplementation(async (url: string) => ok(url.endsWith("/estimate") ? estimate : dto))
})

describe("conferência da sessão", () => {
    it("diz a situação de cada recurso e filtra o que falta", async () => {
        await show()
        const counts = within(screen.getByRole("list", { name: "Situação dos recursos" }))
        expect(counts.getByText("Falhou: 1")).toBeTruthy()
        expect(counts.getByText("Pronto: 1")).toBeTruthy()
        expect(within(screen.getByRole("region", { name: "Mapa e cena" })).getByText("Cena 1")).toBeTruthy()
        expect(within(screen.getByTestId("ready-done")).getByText("Roteiro")).toBeTruthy()
        fireEvent.click(screen.getByRole("radio", { name: "Só o que falta (3)" }))
        expect(screen.queryByTestId("ready-done")).toBeNull()
        expect(screen.getAllByTestId("ready-item")).toHaveLength(3)
    })
    it("a revisão opcional fica com os prontos e não conta como pendência (DND-181)", async () => {
        dto.items = [item("script", "script", "Roteiro", "ready"), ...["Mira", "Goblin"].map((name) => item(`cast:${name}`, "cast", name, "ready", { optional: "A IA escreveu a ficha." }))]
        await show()
        const summary = within(screen.getByTestId("ready-summary"))
        expect(summary.getByText("Tudo pronto para jogar.")).toBeTruthy()
        expect(summary.getByText(/2 revisões opcionais/)).toBeTruthy()
        expect(screen.queryByRole("radio", { name: /Só o que falta/ })).toBeNull()
        expect(screen.queryByRole("button", { name: /Conferir todos|Continua valendo/ })).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: "Abrir a mesa" }))
        const dialog = within(await screen.findByRole("alertdialog"))
        expect(dialog.getByText("Abrir a mesa?")).toBeTruthy()
        expect(dialog.queryByText(/Ainda falta/)).toBeNull()
    })
    it("os encontros que esperam um mapa ficam sob a causa, e o aviso de abrir a mesa faz a mesma conta (DND-181)", async () => {
        dto.items = [
            item("place:1", "place", "Portão", "missing", { target: "c-1", canPrepare: true }),
            item("encounter:1", "encounter", "Emboscada", "blocked", { causes: ["place:1"], detail: "Falta o mapa de “Portão”." }),
            item("encounter:2", "encounter", "Cerco", "blocked", { causes: ["place:1"] }),
        ]
        await show()
        const text = "1 mapa ou cena para resolver · 2 itens esperam por isso"
        expect(within(screen.getByTestId("ready-summary")).getByText(text)).toBeTruthy()
        expect(within(screen.getByRole("region", { name: "Mapa e cena" })).getByText("Segura: Emboscada, Cerco.")).toBeTruthy()
        expect(screen.queryByRole("region", { name: "Encontro" })).toBeNull()
        const waiting = within(screen.getByRole("region", { name: "Esperam por outros itens" }))
        expect(waiting.getAllByTestId("ready-item")).toHaveLength(2)
        expect(waiting.getAllByRole("button", { name: "Portão" })).toHaveLength(2)
        fireEvent.click(screen.getByRole("button", { name: "Abrir a mesa" }))
        const dialog = within(await screen.findByRole("alertdialog"))
        expect(dialog.getByText(new RegExp(`Ainda falta: ${text}`))).toBeTruthy()
        expect(dialog.getByText("Portão: ausente")).toBeTruthy()
        expect(dialog.queryByText(/Emboscada: bloqueado/)).toBeNull()
    })
    it("a rodada que não achou imagens diz o que deixou, e só gera o que falta depois da confirmação (DND-181)", async () => {
        dto.items = [
            item("place:1", "place", "Portão", "missing", { target: "c-1", canPrepare: true }),
            item("place:2", "place", "Altar", "missing", { target: "c-2", canPrepare: true }),
            // Com rascunho aberto, a arte pode já ter sido cobrada.
            item("place:3", "place", "Cripta", "missing", { target: "c-3", canPrepare: true, draft: "d1" }),
        ]
        dto.run = { id: "r1", level: "reuse", state: "done", limitUsd: null, usd: 0, startedAt: "", steps: [{ key: "cast:1", name: "Mira", state: "done", note: "", result: "reused" }, ...["Portão", "Altar"].map((name, i) => ({ key: `place:${i + 1}`, name, state: "skipped" as const, note: "Nada serve.", result: "none" as const }))] }
        await show()
        const run = screen.getByRole("region", { name: "Andamento da preparação" })
        expect(run.textContent).toContain("A preparação terminou")
        expect(run.textContent).toContain("1 reutilizado · 2 sem resultado")
        expect(run.textContent).not.toMatch(/concluída/i)
        expect(within(run).queryByRole("progressbar")).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: "Gerar só o que falta (2)" }))
        const dialog = within(await screen.findByTestId("ready-prepare"))
        expect(dialog.getByRole("radio", { name: "Completo" }).getAttribute("aria-checked")).toBe("true")
        expect(posts("start")).toHaveLength(0)
        await dialog.findByText("sem estimativa")
        await waitFor(() => expect(dialog.getByRole("button", { name: "Preparar" })).toHaveProperty("disabled", false))
        fireEvent.click(dialog.getByRole("button", { name: "Preparar" }))
        await waitFor(() => expect(posts("start")[0]?.body).toMatchObject({ level: "full", only: ["place:1", "place:2"] }))
    })
    it("aceita um recurso que continua valendo com a versão que está na tela", async () => {
        await show()
        fireEvent.click(screen.getByRole("button", { name: "Continua valendo: Tobias" }))
        await waitFor(() => expect(posts("check")[0]?.body).toEqual({ key: "cast:2", stamp: "v-cast:2" }))
    })
    it("mostra o custo sem inventar preço e só começa com um clique, com o teto escolhido", async () => {
        await show()
        fireEvent.click(screen.getByRole("button", { name: "Preparar tudo para jogar" }))
        const dialog = within(await screen.findByTestId("ready-prepare"))
        expect(await dialog.findByText("sem estimativa")).toBeTruthy()
        expect(dialog.getByText(/mais o que está sem estimativa/)).toBeTruthy()
        expect(posts("start")).toHaveLength(0)
        fireEvent.click(dialog.getByRole("radio", { name: "Completo" }))
        fireEvent.click(dialog.getByRole("switch", { name: /Limitar o gasto/ }))
        fireEvent.change(dialog.getByLabelText("Teto de gasto (US$)"), { target: { value: "abc" } })
        expect(dialog.getByRole("button", { name: "Preparar" })).toHaveProperty("disabled", true)
        fireEvent.change(dialog.getByLabelText("Teto de gasto (US$)"), { target: { value: "1,5" } })
        await waitFor(() => expect(dialog.getByRole("button", { name: "Preparar" })).toHaveProperty("disabled", false))
        fireEvent.click(dialog.getByRole("button", { name: "Preparar" }))
        await waitFor(() => expect(screen.queryByTestId("ready-prepare")).toBeNull())
        expect(posts("start")[0]!.body).toEqual({ level: "full", scenes: null, limitUsd: 1.5, repair: true })
        expect(posts("start")[0]!.headers?.["X-Operation"]).toBeTruthy()
    })
    it("com um mapa a procurar e nada a pagar, o Reuso pode começar; sem trabalho nenhum, não", async () => {
        estimate = { pending: 1, parts: [{ key: "search", label: "Lugares a procurar no que já existe", count: 1, usd: 0 }], usd: 0, partial: false, unknownRest: false }
        await show()
        const open = async () => {
            fireEvent.click(screen.getByRole("button", { name: "Preparar tudo para jogar" }))
            return within(await screen.findByTestId("ready-prepare"))
        }
        const dialog = await open()
        fireEvent.click(dialog.getByRole("radio", { name: "Reuso" }))
        expect(await dialog.findByText(/Lugares a procurar/)).toBeTruthy()
        expect(dialog.queryByText(/Não falta nada/)).toBeNull()
        await waitFor(() => expect(dialog.getByRole("button", { name: "Preparar" })).toHaveProperty("disabled", false))
        fireEvent.click(dialog.getByRole("button", { name: "Preparar" }))
        await waitFor(() => expect(posts("start")[0]?.body).toEqual({ level: "reuse", scenes: null, limitUsd: null }))
        await waitFor(() => expect(screen.queryByTestId("ready-prepare")).toBeNull())
        estimate = { ...estimate, pending: 0, parts: [] }
        const again = await open()
        fireEvent.click(again.getByRole("radio", { name: "Narrativo" }))
        expect(await again.findByText(/Não falta nada/)).toBeTruthy()
        expect(again.getByRole("button", { name: "Preparar" })).toHaveProperty("disabled", true)
    })
    it("retoma só o que falhou", async () => {
        await show()
        fireEvent.click(screen.getByRole("button", { name: "Tentar de novo: Mira" }))
        const dialog = within(await screen.findByTestId("ready-prepare"))
        await dialog.findByText("sem estimativa")
        await waitFor(() => expect(dialog.getByRole("button", { name: "Preparar" })).toHaveProperty("disabled", false))
        fireEvent.click(dialog.getByRole("button", { name: "Preparar" }))
        await waitFor(() => expect(posts("start")[0]?.body).toEqual({ level: "reuse", scenes: null, only: ["cast:1"], limitUsd: null }))
    })
    it("mostra o andamento por etapa, para a rodada e abre o mapa que espera aprovação", async () => {
        dto.run = { id: "r1", level: "full", state: "waiting", limitUsd: 2, usd: 0.4, startedAt: "", steps: [{ key: "cast:1", name: "Mira", state: "done", note: "", result: "made" }, { key: "place:1", name: "Portão", state: "waiting", note: "A planta espera a sua aprovação.", result: null }] }
        await show()
        const run = within(screen.getByRole("region", { name: "Andamento da preparação" }))
        expect(run.getByText("A planta espera a sua aprovação.")).toBeTruthy()
        fireEvent.click(run.getByRole("button", { name: "Parar" }))
        await waitFor(() => expect(posts("cancel")[0]?.headers).toEqual({ "X-Operation": "r1" }))
        fireEvent.click(screen.getByRole("button", { name: "Abrir o mapa de Portão" }))
        expect(await screen.findByText("Mapa d1 de c-1")).toBeTruthy()
    })
    it("só abre a mesa depois da confirmação, com as pendências à vista e o Escudo nesta sessão", async () => {
        await show()
        fireEvent.click(screen.getByRole("button", { name: "Abrir a mesa" }))
        const dialog = within(await screen.findByRole("alertdialog"))
        expect(dialog.getByText("Mira: falhou")).toBeTruthy()
        expect(push).not.toHaveBeenCalled()
        fireEvent.click(dialog.getByRole("button", { name: "Abrir a mesa" }))
        expect(push).toHaveBeenCalledTimes(1)
        expect(JSON.parse(sessionStorage.getItem("campaigns:shield:u-ana:c1")!)).toMatchObject({ open: true, sessionId: "s1", playId: null })
        expect(http.post).not.toHaveBeenCalled()
    })
    it("dentro da mesa, abre o Escudo sem sair dela", async () => {
        const opened = vi.fn(() => true)
        const stop = onOpenShield(opened)
        await show(true)
        fireEvent.click(screen.getByRole("button", { name: "Abrir a mesa" }))
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Abrir a mesa" }))
        expect(opened).toHaveBeenCalledWith({ campaignId: "c1", sessionId: "s1" })
        expect(push).not.toHaveBeenCalled()
        stop()
    })
    it("sessão já jogada fica só para consulta, e a que saiu do plano é explicada", async () => {
        dto.lived = true
        await show()
        expect(screen.queryByRole("button", { name: "Preparar tudo para jogar" })).toBeNull()
        expect(screen.queryByRole("button", { name: /Continua valendo/ })).toBeNull()
        http.get.mockRejectedValue(refused(404, "Não encontrada.", "NOT_FOUND"))
        renderWithQueryClient(<ReadyPage campaign={campaign} navigation={{ go, windowed: false } as unknown as PreparationNavigation} sessionId="s2" />)
        expect(await screen.findByText("Sessão não encontrada")).toBeTruthy()
    })
    it("o que é só de cenas fora do caminho fica à parte, sem contar como pendência (DND-175)", async () => {
        dto.route = "essential"
        dto.scenes[1]!.out = true
        dto.items = [item("script", "script", "Roteiro", "ready"), item("place:2", "place", "Altar", "failed", { sceneIds: ["c-2"], target: "c-2", out: true })]
        await show()
        const outside = screen.getByTestId("ready-outside")
        expect(outside.textContent).toContain("Fora do caminho Essencial (1)")
        expect(within(outside).getByText("Altar")).toBeTruthy()
        expect(screen.getAllByText("Altar")).toHaveLength(1)
    })
    it("tem endereço próprio na preparação", () => {
        const location = parsePreparation(new URLSearchParams("area=sessoes&roteiro=11111111-1111-4111-8111-111111111111"))
        expect(parsePreparation(new URLSearchParams(preparationQuery({ ...location, ready: true })))).toMatchObject({ ready: true, script: location.script })
    })
})
