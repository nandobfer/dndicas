/** @vitest-environment happy-dom */
import { useLayoutEffect, useMemo, useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { toast } from "sonner"
import { renderWithQueryClient } from "../../test-utils"
import { P } from "../../../backend/campaigns/plan/build"
import { block, clue, extra, NIGHT, paces, row, TIMES, way } from "../../../backend/campaigns/session-routes/build"
import { movePreparation } from "@/features/campaigns/components/preparation/preparation-navigation"
import { SessionsView } from "@/features/campaigns/components/preparation/sessions/SessionsView"
import type { SessionPrepDto, SessionPrepsDto } from "@/features/campaigns/session-prep/dto"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { applyRoute } from "@/features/campaigns/session-routes/apply"
import type { SessionRoutesDto } from "@/features/campaigns/session-routes/dto"
import type { RouteCommand } from "@/features/campaigns/session-routes/schema"
import type { RouteState } from "@/features/campaigns/session-routes/types"
import type { Campaign } from "@/features/campaigns/types"
import { parsePreparation, preparationQuery, type PreparationLocation } from "@/features/campaigns/world/links"
import { NO_RUN, noRoutes, routesDto } from "./build"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))

const ok = <T,>(data: T) => ({ data: { success: true, data } })
const failure = (status: number, error: string, code?: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error, code } } })
const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign
const path = `/campaigns/c1/session-routes/${NIGHT}`
const MIRA = "a".repeat(24)

const make = () => ({
    scenes: TIMES.map(([name]) => ({ id: P(name), title: name, summary: "", involved: name === "Salão" ? [MIRA] : [], played: false })),
    blocks: [...paces(), block("carta", "Cripta", 1, clue("A carta", { ways: [way("lareira"), way("Mira", null, { type: "entry", id: MIRA })] }))],
})
let script: ReturnType<typeof make>
let state: RouteState
let over: Partial<SessionRoutesDto>
let revision: number
let rejects: Error[]
let location: PreparationLocation
let width: number
const answer = () => routesDto({ script }, state, { revision, entries: [{ id: MIRA, kind: "npc", title: "Mira", portraitUrl: null } as SessionRoutesDto["entries"][number]], links: { [P("Salão")]: { people: [MIRA], map: { id: "m1", name: "Salão do duque" }, image: null } }, ...over })
const list = () => ({ campaignId: "c1", canEdit: true, ai: { available: true, reason: null }, pacing: { minutes: 240, pace: "normal" }, planned: null, recent: null, party: null, houseRules: "", sessions: [] }) as unknown as SessionPrepsDto
const detail = () => ({
    campaignId: "c1", canEdit: true, planRevision: 1, session: { id: NIGHT, title: "Noite 1", summary: "", chapter: { id: P("Cap"), title: "Cap" }, lived: false, happened: false }, run: null,
    config: { minutes: 240, pace: "normal", freedom: "balanced", scopes: [], guidance: "" }, gaps: [], trimmed: 0, scenes: script.scenes.map((scene) => ({ ...scene, resources: [] })), blocks: script.blocks,
    timing: { required: 195, optional: 45, target: 240, missing: 0, fit: "ok" }, route: null, place: null, entries: [], catalog: {}, images: [], catalogImages: {}, sources: { titles: {}, labels: {} },
}) as unknown as SessionPrepDto
const sent = (action: string) => http.post.mock.calls.filter(([url]) => url === `${path}/${action}`).map(([, body, config]) => ({ body, seen: (config as { headers?: Record<string, string> } | undefined)?.headers?.["If-Match"] }))

beforeEach(() => {
    vi.clearAllMocks()
    window.sessionStorage.clear()
    script = make()
    state = noRoutes()
    over = {}
    revision = 0
    rejects = []
    width = 0
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width)
    http.get.mockImplementation(async (url: string) => {
        if (url === "/campaigns/c1/session-prep") return ok(list())
        if (url === path) return ok(answer())
        if (url === `/campaigns/c1/session-prep/${NIGHT}`) return ok(detail())
        if (url === `/campaigns/c1/scene-prep/sessions/${NIGHT}`) return ok({ campaignId: "c1", canEdit: true, ai: { available: true, reason: null }, places: [] })
        if (url === `/campaigns/c1/cast/${NIGHT}`) return ok({ members: [], scenes: [] })
        return ok({ items: [], more: false })
    })
    http.post.mockImplementation(async (url: string, body: RouteCommand & { route: "essential" | "extended" }, config?: { headers: Record<string, string> }) => {
        if (url === `${path}/estimate`) return ok({ route: body.route, calls: 1, usd: 0.12 })
        const error = rejects.shift()
        if (error) throw error
        if (config && config.headers["If-Match"] !== String(revision)) throw failure(409, "Os caminhos mudaram em outra aba.", "REVISION_CONFLICT")
        if (url === `${path}/edit`) state = { ...state, routes: { ...state.routes, [body.route]: applyRoute(state.routes[body.route], body, script, state.added) } }
        if (url === `${path}/choose`) state = { ...state, applied: (body.route as string) === "planned" ? null : { key: body.route, plan: state.routes[body.route] } }
        if (url === `${path}/start`) over = { routes: answer().routes.map((route) => (route.key === body.route ? { ...route, run: { ...NO_RUN, running: "route" as const, operation: "op-1" } } : route)) }
        if (url === `${path}/stop`) over = {}
        revision++
        return ok(answer())
    })
})
afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

function Screen({ start }: { start: string }) {
    const [now, setNow] = useState(() => parsePreparation(new URLSearchParams(start)))
    useLayoutEffect(() => void (location = now), [now])
    // Passa pelo endereço, como na página: o que não couber nele se perde.
    const navigation = useMemo(() => ({ location: now, go: (next: Partial<PreparationLocation>) => setNow((before) => parsePreparation(new URLSearchParams(preparationQuery(movePreparation(before, next))))), windowed: false }), [now])
    return <SessionsView campaign={campaign} navigation={navigation} active />
}
async function open(route = "essencial") {
    renderWithQueryClient(<Screen start={`area=sessoes&roteiro=${NIGHT}&caminhos=${route}`} />)
    await screen.findByRole("group", { name: "Caminho de duração" })
}
const cell = (name: string, route = "Essencial") => screen.getByRole("button", { name: `${route}: ${name}` })
const opened = () => within(screen.getByTestId("route-scene-detail"))
const openScene = (name: string, route?: string) => fireEvent.click(cell(name, route))
const selector = () => within(screen.getByRole("group", { name: "Caminho de duração" }))
const pick = (name: RegExp) => fireEvent.click(selector().getByRole("button", { name }))
const mode = (name: string) => fireEvent.click(within(opened().getByRole("group", { name: "O que acontece com a cena" })).getByRole("button", { name }))
const cut = (plan: Partial<RouteState["routes"]["essential"]>, route: "essential" | "extended" = "essential") => (state = { ...state, routes: { ...state.routes, [route]: { ...state.routes[route], ...plan } } })
const short = () => cut({ target: 120, scenes: [row("Portão", "condense", { minutes: 25 }), row("Salão", "condense", { minutes: 35 }), row("Cripta", "skip", { transition: "O zelador conta." }), row("Ritual", "condense", { minutes: 60 })] })

describe("comparar os caminhos", () => {
    it("em tela larga alinha os três, com o que muda em cada cena e o que é o mesmo", async () => {
        width = 1200
        short()
        cut({ extras: [extra("Moinho", "Salão")] }, "extended")
        await open()
        await waitFor(() => expect(cell("Portão", "Planejado")).toBeInTheDocument())
        const rows = within(screen.getByRole("list", { name: "Cenas da sessão" })).getAllByRole("listitem")
        expect(rows.map((item) => within(item).queryAllByRole("button").length)).toEqual([3, 3, 1, 3, 3])
        expect(cell("Portão")).toHaveTextContent("Condensada1 h → 25 min")
        expect(cell("Cripta")).toHaveTextContent("Pulada45 min a menos")
        expect(cell("Salão")).toHaveTextContent("Salão do duque, o mesmo mapa")
        expect(cell("Moinho", "Estendido")).toHaveTextContent("Nova")
        expect(screen.getAllByText("Não existe no Essencial")).toHaveLength(1)
        expect(selector().getByRole("button", { name: /Essencial/ })).toHaveTextContent("2 h")
        expect(selector().getByRole("button", { name: /Planejado/ })).toHaveTextContent("4 h · Escolhido")
    })
    it("em tela estreita mostra um por vez e mantém a cena aberta ao trocar", async () => {
        short()
        await open()
        expect(screen.queryByRole("button", { name: "Planejado: Portão" })).toBeNull()
        openScene("Salão")
        expect(opened().getByText("35 min", { exact: false })).toBeInTheDocument()
        pick(/Planejado/)
        await waitFor(() => expect(cell("Salão", "Planejado")).toHaveAttribute("aria-expanded", "true"))
        expect(location.routes).toBe("planned")
        expect(opened().getByText(/Este é o próprio roteiro/)).toBeInTheDocument()
    })
    const round = async () => {
        fireEvent.click(screen.getByRole("button", { name: "Voltar ao roteiro" }))
        fireEvent.click(await screen.findByRole("button", { name: "Caminhos" }))
        await screen.findByRole("group", { name: "Caminho de duração" })
    }
    it("voltar ao roteiro e reabrir mantém a cena e o caminho; a que saiu do roteiro não volta aberta", async () => {
        short()
        await open()
        openScene("Cripta")
        await round()
        expect(location.routes).toBe("essential")
        expect(cell("Cripta")).toHaveAttribute("aria-expanded", "true")
        await waitFor(() => expect(cell("Cripta")).toHaveFocus())
        // Vale o último caminho em que ela esteve à vista.
        pick(/Planejado/)
        await waitFor(() => expect(cell("Cripta", "Planejado")).toHaveAttribute("aria-expanded", "true"))
        await round()
        expect(location.routes).toBe("planned")
        await waitFor(() => expect(cell("Cripta", "Planejado")).toHaveFocus())
        // Excluída no roteiro, com a comparação fechada: volta a valer o caminho em uso.
        pick(/Essencial/)
        await waitFor(() => expect(cell("Cripta")).toHaveAttribute("aria-expanded", "true"))
        script.scenes = script.scenes.filter((scene) => scene.title !== "Cripta")
        fireEvent.click(screen.getByRole("button", { name: "Voltar ao roteiro" }))
        expect(screen.queryAllByText("Cripta")).not.toHaveLength(0)
        await waitFor(() => expect(screen.queryAllByText("Cripta")).toHaveLength(0))
        fireEvent.click(screen.getByRole("button", { name: "Caminhos" }))
        await screen.findByRole("group", { name: "Caminho de duração" })
        expect(location.routes).toBe("planned")
        await waitFor(() => expect(screen.queryByTestId("route-scene-detail")).toBeNull())
    })
    it("remover a cena aberta a esquece, e reabrir volta ao caminho em uso", async () => {
        cut({ target: 300, extras: [extra("Moinho", "Salão")] }, "extended")
        await open("estendido")
        openScene("Moinho", "Estendido")
        fireEvent.click(opened().getByRole("button", { name: "Remover do caminho" }))
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remover" }))
        await waitFor(() => expect(screen.queryByTestId("route-scene-detail")).toBeNull())
        expect(location.routes).toBe("extended")
        await round()
        expect(location.routes).toBe("planned")
        expect(screen.queryByTestId("route-scene-detail")).toBeNull()
    })
    it.each([0, 1200])("a cena nova, que só existe no Estendido, também volta aberta com o Planejado em uso (largura %i)", async (size) => {
        width = size
        cut({ target: 300, extras: [extra("Moinho", "Salão")] }, "extended")
        await open("estendido")
        openScene("Moinho", "Estendido")
        const back = async () => {
            await round()
            expect(location.routes).toBe("extended")
            expect(cell("Moinho", "Estendido")).toHaveAttribute("aria-expanded", "true")
            expect(screen.getByTestId("route-scene-detail")).toBeInTheDocument()
            await waitFor(() => expect(cell("Moinho", "Estendido")).toHaveFocus())
        }
        await back()
        // Passar por um caminho em que ela não existe não a perde.
        pick(/Planejado/)
        await waitFor(() => expect(screen.queryByTestId("route-scene-detail")).toBeNull())
        await back()
        // Fechada por ele, a comparação volta a abrir no caminho em uso.
        openScene("Moinho", "Estendido")
        await round()
        expect(location.routes).toBe("planned")
        expect(screen.queryByTestId("route-scene-detail")).toBeNull()
    })
    it("mostra só as diferenças e anda entre elas pelo teclado", async () => {
        cut({ scenes: [row("Salão", "condense", { minutes: 30 }), row("Ritual", "condense", { minutes: 30 })] })
        await open()
        fireEvent.click(screen.getByRole("checkbox", { name: "Só diferenças" }))
        expect(screen.queryByRole("button", { name: "Essencial: Portão" })).toBeNull()
        const scenes = screen.getByRole("list", { name: "Cenas da sessão" })
        fireEvent.keyDown(scenes, { key: "ArrowDown", altKey: true })
        expect(cell("Salão")).toHaveAttribute("aria-expanded", "true")
        fireEvent.keyDown(scenes, { key: "ArrowDown", altKey: true })
        await waitFor(() => expect(cell("Ritual")).toHaveFocus())
        expect(screen.getByText("Diferença 2 de 2: Ritual, Essencial")).toBeInTheDocument()
        fireEvent.click(screen.getByRole("button", { name: "Próxima diferença" }))
        expect(cell("Salão")).toHaveAttribute("aria-expanded", "true")
    })
    it("sem diferença nenhuma diz isso e oferece ver tudo", async () => {
        await open()
        fireEvent.click(screen.getByRole("checkbox", { name: "Só diferenças" }))
        fireEvent.click(screen.getByRole("button", { name: "Mostrar todas as cenas" }))
        expect(cell("Portão")).toBeInTheDocument()
    })
    it("uma falha ao abrir oferece tentar de novo; a sessão que saiu do plano, não", async () => {
        const get = http.get.getMockImplementation()!
        let error: Error | null = failure(500, "caiu")
        http.get.mockImplementation(async (url: string) => {
            if (url === path && error) throw error
            return get(url)
        })
        renderWithQueryClient(<Screen start={`area=sessoes&roteiro=${NIGHT}&caminhos=essencial`} />)
        await screen.findByText("Não foi possível abrir os caminhos.")
        error = null
        fireEvent.click(screen.getByRole("button", { name: /Tentar/ }))
        await screen.findByRole("group", { name: "Caminho de duração" })
        cleanup()
        error = failure(404, "não achei", "NOT_FOUND")
        renderWithQueryClient(<Screen start={`area=sessoes&roteiro=${NIGHT}&caminhos=essencial`} />)
        await screen.findByText("Sessão não encontrada")
    })
})

describe("ajustar um caminho", () => {
    it("o estado da cena vale na hora, com uma duração de partida", async () => {
        await open()
        openScene("Portão")
        mode("Condensada")
        await waitFor(() => expect(cell("Portão")).toHaveTextContent("1 h → 30 min"))
        expect(sent("edit")).toEqual([{ body: { type: "scene", route: "essential", id: P("Portão"), mode: "condense", minutes: 30, how: "", transition: "" }, seen: "0" }])
        expect(opened().getByLabelText("O que fica e o que sai")).toBeInTheDocument()
    })
    it("a pista perdida impede; levá-la para onde a fonte já está libera", async () => {
        cut({ scenes: [row("Cripta", "skip", { transition: "O zelador conta." })] })
        await open()
        const blocked = await screen.findByRole("region", { name: "O que impede este caminho" })
        expect(screen.getByRole("button", { name: "Usar este caminho" })).toBeDisabled()
        fireEvent.click(within(blocked).getByRole("button", { name: "Ver cena" }))
        expect(cell("Cripta")).toHaveAttribute("aria-expanded", "true")
        fireEvent.click(within(blocked).getByRole("button", { name: "Levar para “Salão”" }))
        await waitFor(() => expect(screen.queryByRole("region", { name: "O que impede este caminho" })).toBeNull())
        expect(cell("Salão")).toHaveTextContent("Recebe 1 pista de outra cena")
        openScene("Salão")
        fireEvent.click(opened().getByRole("button", { name: "Devolver" }))
        await screen.findByRole("region", { name: "O que impede este caminho" })
    })
    it("condensar em vez de pular também resolve", async () => {
        cut({ scenes: [row("Cripta", "skip", { transition: "x" })] })
        await open()
        fireEvent.click(await screen.findByRole("button", { name: "Condensar “Cripta” em vez de pular" }))
        await waitFor(() => expect(cell("Cripta")).toHaveTextContent("Condensada"))
        expect(screen.queryByRole("region", { name: "O que impede este caminho" })).toBeNull()
    })
    it("a pista bloqueada explica que não muda de cena e oferece manter a cena da descoberta", async () => {
        script.blocks = [...paces(), block("senha", "Salão", 1, clue("A senha", { ways: [way("livro", "Cripta")] }), { locked: true })]
        cut({ scenes: [row("Cripta", "skip", { transition: "x" })] })
        await open()
        const blocked = within(await screen.findByRole("region", { name: "O que impede este caminho" }))
        expect(blocked.getByText(/bloqueada no roteiro/)).toBeInTheDocument()
        expect(blocked.queryByRole("button", { name: /^Levar|outras formas/ })).toBeNull()
        fireEvent.click(blocked.getByRole("button", { name: "Condensar “Cripta” em vez de pular" }))
        await waitFor(() => expect(screen.queryByRole("region", { name: "O que impede este caminho" })).toBeNull())
    })
    it.each([true, false])("o que ele digita enquanto o estado da cena é gravado fica (texto começado antes: %s)", async (before) => {
        short()
        await open()
        openScene("Portão")
        const text = () => opened().getByLabelText("Transição para a cena seguinte")
        const type = (value: string) => fireEvent.change(text(), { target: { value } })
        if (before) type("Os guardas")
        const post = http.post.getMockImplementation()!
        let release = () => {}
        const held = new Promise<void>((resolve) => (release = resolve))
        http.post.mockImplementation(async (...args: Parameters<typeof post>) => (await held, post(...args)))
        mode("Ampliada")
        await waitFor(() => expect(sent("edit")).toHaveLength(1))
        type("Os guardas abrem o portão.")
        release()
        await waitFor(() => expect(cell("Portão")).toHaveTextContent("Ampliada"))
        expect(text()).toHaveValue("Os guardas abrem o portão.")
        await waitFor(() => expect(opened().getByLabelText("Duração neste caminho, em minutos")).toHaveValue(90))
    })
    it("descartar o texto enquanto o estado é gravado não o traz de volta", async () => {
        short()
        await open()
        openScene("Portão")
        fireEvent.change(opened().getByLabelText("Transição para a cena seguinte"), { target: { value: "Os guardas" } })
        const post = http.post.getMockImplementation()!
        let release = () => {}
        const held = new Promise<void>((resolve) => (release = resolve))
        http.post.mockImplementation(async (...args: Parameters<typeof post>) => (await held, post(...args)))
        mode("Ampliada")
        await waitFor(() => expect(sent("edit")).toHaveLength(1))
        fireEvent.click(opened().getByRole("button", { name: "Descartar" }))
        release()
        await waitFor(() => expect(cell("Portão")).toHaveTextContent("Ampliada"))
        expect(opened().queryByText("Texto não salvo")).toBeNull()
    })
    it("a cena já jogada e a que tem trecho bloqueado explicam o que não dá para fazer", async () => {
        script.scenes[0]!.played = true
        script.blocks.push(block("runas", "Salão", 2, emptyBlock("aloud"), { locked: true }))
        await open()
        openScene("Portão")
        expect(opened().getByText(/Já jogada/)).toBeInTheDocument()
        openScene("Salão")
        expect(opened().getByRole("button", { name: "Pulada" })).toBeDisabled()
        expect(opened().getByRole("button", { name: "Ampliada" })).toBeEnabled()
    })
    it("o texto não salvo sobrevive a trocar de caminho, a um erro, a um conflito e a recarregar", async () => {
        short()
        await open()
        openScene("Portão")
        fireEvent.change(opened().getByLabelText("O que fica e o que sai"), { target: { value: "Vá direto ao portão." } })
        expect(screen.getByRole("button", { name: "Propor de novo" })).toBeDisabled()
        pick(/Planejado/)
        await waitFor(() => expect(cell("Portão", "Planejado")).toBeInTheDocument())
        pick(/Essencial/)
        await waitFor(() => expect(opened().getByLabelText("O que fica e o que sai")).toHaveValue("Vá direto ao portão."))
        rejects = [failure(500, "caiu")]
        fireEvent.click(opened().getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(toast.error).toHaveBeenCalled())
        expect(opened().getByLabelText("O que fica e o que sai")).toHaveValue("Vá direto ao portão.")
        cleanup()

        // Enquanto isso, outra aba mudou o texto da mesma cena.
        cut({ scenes: state.routes.essential.scenes.map((scene) => (scene.id === P("Portão") ? { ...scene, how: "Outro texto." } : scene)) })
        await open()
        openScene("Portão")
        expect(opened().getByLabelText("O que fica e o que sai")).toHaveValue("Vá direto ao portão.")
        expect(opened().getByText(/mudou enquanto você escrevia/)).toBeInTheDocument()
        revision = 7
        fireEvent.click(opened().getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2))
        expect(opened().getByLabelText("O que fica e o que sai")).toHaveValue("Vá direto ao portão.")
        await waitFor(() => expect(opened().getByRole("button", { name: "Salvar" })).toBeEnabled())
        // O conflito releu a comparação: agora a revisão é a certa.
        await waitFor(() => expect(http.get.mock.calls.filter(([url]) => url === path).length).toBeGreaterThan(2))
        fireEvent.click(opened().getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(opened().queryByRole("button", { name: "Salvar" })).toBeNull())
        expect(state.routes.essential.scenes.find((scene) => scene.id === P("Portão"))!.how).toBe("Vá direto ao portão.")
        expect(window.sessionStorage.length).toBe(0)
    })
    it("uma cena nova do Estendido pede nome, entra no lugar dela e pode ser removida", async () => {
        await open("estendido")
        fireEvent.click(screen.getByRole("button", { name: "Nova cena" }))
        const form = within(await screen.findByRole("region", { name: "Nova cena do Estendido" }))
        fireEvent.change(form.getByLabelText("Resumo"), { target: { value: "Um desvio." } })
        fireEvent.click(form.getByRole("button", { name: "Salvar" }))
        expect(await form.findByText("Dê um nome à cena.")).toBeInTheDocument()
        expect(sent("edit")).toEqual([])
        fireEvent.change(form.getByLabelText("Nome da cena"), { target: { value: "O moinho" } })
        fireEvent.click(form.getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(cell("O moinho", "Estendido")).toHaveTextContent("Nova"))
        openScene("O moinho", "Estendido")
        fireEvent.click(opened().getByRole("button", { name: "Remover do caminho" }))
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remover" }))
        await waitFor(() => expect(screen.queryByRole("button", { name: "Estendido: O moinho" })).toBeNull())
    })
})

describe("proposta da IA", () => {
    it("diz o custo antes, pede uma vez e deixa parar", async () => {
        await open()
        expect(await screen.findByText(/Uma chamada, cerca de/)).toBeInTheDocument()
        expect(sent("start")).toEqual([])
        fireEvent.click(screen.getByRole("button", { name: "Propor com IA" }))
        await screen.findByText("A IA está montando o Essencial…")
        expect(sent("start")).toMatchObject([{ body: { route: "essential", minutes: 120, operation: expect.any(String) } }])
        openScene("Portão")
        expect(opened().getByRole("button", { name: "Pulada" })).toBeDisabled()
        fireEvent.click(screen.getByRole("button", { name: "Parar" }))
        await screen.findByRole("button", { name: "Propor com IA" })
        expect(sent("stop")).toMatchObject([{ body: { operation: "op-1" } }])
    })
    it("um pedido sem resposta repete o mesmo identificador", async () => {
        await open()
        await screen.findByText(/cerca de/)
        rejects = [Object.assign(new Error("Network Error"), { isAxiosError: true })]
        fireEvent.click(screen.getByRole("button", { name: "Propor com IA" }))
        await waitFor(() => expect(toast.error).toHaveBeenCalled())
        await waitFor(() => expect(screen.getByRole("button", { name: "Propor com IA" })).toBeEnabled())
        fireEvent.click(screen.getByRole("button", { name: "Propor com IA" }))
        await waitFor(() => expect(sent("start")).toHaveLength(2))
        const [first, second] = sent("start") as { body: { operation: string } }[]
        expect(second!.body.operation).toBe(first!.body.operation)
    })
    it("sem IA explica e deixa montar à mão", async () => {
        over = { ai: { available: false, reason: "A IA não está disponível." } }
        await open()
        expect(screen.getByText("A IA não está disponível.")).toBeInTheDocument()
        expect(screen.queryByRole("button", { name: "Propor com IA" })).toBeNull()
        openScene("Portão")
        expect(opened().getByRole("button", { name: "Pulada" })).toBeEnabled()
    })
})

describe("usar um caminho", () => {
    it("troca na hora e volta ao Planejado; um ajuste depois pede para usar de novo", async () => {
        cut({ target: 120, scenes: [row("Portão", "condense", { minutes: 25 })] })
        await open()
        fireEvent.click(screen.getByRole("button", { name: "Usar este caminho" }))
        await screen.findByText("A sessão segue este caminho")
        expect(selector().getByRole("button", { name: /Essencial/ })).toHaveTextContent("Escolhido")
        over = { stale: true }
        openScene("Salão")
        mode("Condensada")
        expect(await screen.findByRole("button", { name: "Usar com os ajustes" })).toBeEnabled()
        pick(/Planejado/)
        fireEvent.click(await screen.findByRole("button", { name: "Usar este caminho" }))
        await waitFor(() => expect(sent("choose").map(({ body }) => (body as { route: string }).route)).toEqual(["essential", "planned"]))
    })
    it("o Estendido lista as cenas que entram no plano antes de confirmar", async () => {
        cut({ target: 300, extras: [extra("O moinho", "Salão")] }, "extended")
        await open("estendido")
        fireEvent.click(screen.getByRole("button", { name: "Usar este caminho" }))
        const dialog = within(await screen.findByRole("alertdialog"))
        expect(dialog.getByText("O moinho")).toBeInTheDocument()
        expect(sent("choose")).toEqual([])
        fireEvent.click(dialog.getByRole("button", { name: "Usar este caminho" }))
        await waitFor(() => expect(sent("choose")).toHaveLength(1))
    })
    it("o caminho em uso que o roteiro quebrou avisa em qualquer aba e não diz que está tudo certo", async () => {
        cut({ target: 120, scenes: [row("Cripta", "skip", { transition: "x" })], clues: [{ id: P("carta"), sceneId: P("Salão"), text: "Mira confessa.", source: null }] })
        state = { ...state, applied: { key: "essential", plan: state.routes.essential } }
        script.scenes = script.scenes.filter((scene) => scene.title !== "Salão")
        await open("planejado")
        expect(screen.getByText(/a partida não começa assim/)).toHaveTextContent("A carta")
        fireEvent.click(screen.getByRole("button", { name: "Abrir o Essencial" }))
        const blocked = within(await screen.findByRole("region", { name: "O que impede este caminho" }))
        expect(screen.queryByText("A sessão segue este caminho")).toBeNull()
        over = { stale: true }
        fireEvent.click(blocked.getByRole("button", { name: "Condensar “Cripta” em vez de pular" }))
        fireEvent.click(await screen.findByRole("button", { name: "Usar com os ajustes" }))
        over = {}
        await screen.findByText("A sessão segue este caminho")
        expect(screen.queryByText(/a partida não começa assim/)).toBeNull()
    })
    it("com uma partida em andamento só consulta, e diz por quê", async () => {
        short()
        over = { closed: "Há uma partida em andamento nesta sessão. Encerre-a para trocar o caminho." }
        await open()
        expect(screen.getByRole("button", { name: "Usar este caminho" })).toBeDisabled()
        expect(screen.getByText(/Há uma partida em andamento/)).toBeInTheDocument()
    })
})
