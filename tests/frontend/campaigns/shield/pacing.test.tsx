/** @vitest-environment happy-dom */
import { useEffect } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { P } from "../../../backend/campaigns/plan/build"
import { ShieldButton } from "@/features/campaigns/components/shield/ShieldButton"
import { campaignPlaysKey } from "@/features/campaigns/hooks/useCampaignPlay"
import type { PlayDto, PlayScriptDto, PlaysDto } from "@/features/campaigns/play/dto"
import { commandTime, openingPace } from "@/features/campaigns/play/pacing"
import { applyPlay, emptyPlay, isFresh } from "@/features/campaigns/play/rules"
import type { PaceSettings, PlayCommand } from "@/features/campaigns/play/types"
import type { PrepBlockDto } from "@/features/campaigns/session-prep/dto"
import type { PrepContent } from "@/features/campaigns/session-prep/schema"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import type { Campaign } from "@/features/campaigns/types"

const http = vi.hoisted(() => ({ get: vi.fn(), request: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), dismiss: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
vi.mock("@/features/campaigns/components/preparation/CampaignPreparation", () => ({ CampaignPreparation: () => null }))
vi.mock("@/lib/observability/umami", () => ({ trackCampaignAction: vi.fn() }))

const MIN = 60_000
/** Um horário de uma noite de jogo, no fuso de quem roda o teste. */
const at = (hours: number, minutes = 0) => new Date(2026, 11, 25, hours, minutes).getTime()
const START = at(19)
const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign
const path = "/campaigns/c1/plays"
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const offline = () => Object.assign(new Error("Network Error"), { isAxiosError: true })
const conflict = () => Object.assign(new Error("Conflito"), { isAxiosError: true, response: { status: 409, data: { success: false, error: "Isto mudou em outra janela.", code: "REVISION_CONFLICT" } } })

// A tabela do critério de aceite: A 60, B 45 opcional, C 60, clímax 60.
const scene = (name: string) => ({ id: P(name), title: name, summary: "", involved: [], resources: [], sceneId: null, imageId: null, link: "none" as const })
const paceBlock = (name: string, minutes: number, required = true): PrepBlockDto => ({ id: P(`tempo-${name}`), sceneId: P(name), order: 0, content: { ...emptyBlock("pace"), minutes, required } as PrepContent, trace: [], alerts: [], edited: false, locked: false, suggestion: null, revision: 1 })
const script: PlayScriptDto = {
    session: { id: P("Noite"), title: "Noite", summary: "", chapter: "" },
    scenes: ["Chegada", "Taverna", "Cripta", "Ritual"].map(scene),
    route: null,
    before: {},
    previous: null,
    blocks: [paceBlock("Chegada", 60), paceBlock("Taverna", 45, false), paceBlock("Cripta", 60), paceBlock("Ritual", 60)],
    entries: [],
    catalog: {},
    images: [],
    catalogImages: {},
}
const agreed = (over: Partial<PaceSettings> = {}): PaceSettings => ({ on: true, end: { type: "clock", at: at(23) }, climax: P("Ritual"), reserves: {}, epilogue: 15, ...over })

let list: PlaysDto
let play: PlayDto
/** Quanto o relógio do servidor está à frente do navegador. */
let ahead = 0
/** O servidor: as mesmas regras, com a hora calculada pela idade do comando. */
const serve = (command: PlayCommand, age = 0) => {
    const now = Date.now() + ahead
    play = { ...play, revision: play.revision + 1, state: applyPlay(play.state, command, commandTime(play.state.pace, now, age)) }
}
function commandOf({ url, data, headers }: { url: string; data: never; headers: Record<string, string> }): PlayCommand {
    const revision = Number(headers["If-Match"] ?? 0)
    if (url.endsWith("/pace/clock")) return { type: "pace-clock", ...(data as { paused: boolean }), revision }
    if (url.endsWith("/pace/settings")) return { type: "pace-set", settings: data, revision }
    if (url.endsWith("/pace/dismiss")) return { type: "pace-dismiss", ...(data as { key: string }) }
    if (url.endsWith("/current")) return { type: "current", ...(data as { sceneId: string; sceneRevision: null }), revision }
    return { type: "scene", sceneId: url.split("/").at(-1)!, ...(data as { mark: "done"; currentRevision: null }), revision }
}
const sent = (end: string) => http.request.mock.calls.map(([request]) => request).filter(({ url }) => url === `${path}/p1${end}`)
const summary = { id: "p1", sessionId: P("Noite"), title: "Noite", chapter: "", status: "open" as const, startedAt: START, endedAt: null }
const opened = (settings: PaceSettings | null, suggestedPace: PaceSettings | null = null) =>
    (play = { campaignId: "c1", canEdit: true, revision: 1, now: 0, suggestedPace, play: summary, state: { ...emptyPlay(), pace: openingPace(START, settings) }, script, versions: [{ version: 1, at: START }], changed: false, recordings: [], linkable: [] })

beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    ahead = 0
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: START, shouldAdvanceTime: true })
    list = { campaignId: "c1", canEdit: true, open: summary, past: [], sessions: [{ id: P("Noite"), title: "Noite", chapter: { id: P("A cripta"), title: "A cripta" }, lived: false, scenes: 4, written: true }] }
    opened(agreed())
    http.get.mockImplementation(async (url: string) => {
        if (url === path) return ok(list)
        if (url === `${path}/p1`) return ok({ ...play, now: Date.now() + ahead })
        if (url.endsWith("/journal")) return ok({ campaignId: "c1", name: "Brumas", color: "#fff", status: "active", canEdit: true, myMemberId: "m1", counts: {}, state: {}, activeQuests: [], members: [] })
        return ok({ items: [], more: false })
    })
    http.request.mockImplementation(async (request) => {
        const command = commandOf(request)
        if (!isFresh(play.state, command)) throw conflict()
        serve(command, Number(request.headers["X-Operation-Age"]))
        return ok({ revision: play.revision, now: Date.now() + ahead, play: play.play, state: play.state })
    })
})
afterEach(() => {
    cleanup()
    vi.useRealTimers()
})

const cache: { client?: QueryClient } = {}
function Client() {
    const client = useQueryClient()
    useEffect(() => void (cache.client = client), [client])
    return null
}
const mount = () =>
    renderWithQueryClient(
        <>
            <Client />
            <ShieldButton campaign={campaign} paused={false} openScript={vi.fn()} openScenes={vi.fn()} />
        </>,
    )
const open = async () => {
    const view = mount()
    fireEvent.click(screen.getByRole("button", { name: /Escudo/ }))
    await screen.findByRole("tab", { name: /Cenas/ })
    return view
}
const strip = () => screen.findByRole("region", { name: "Ritmo da partida" })
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const details = async () => {
    const region = await strip()
    fireEvent.click(within(region).getByRole("button", { name: /Duração/ }))
    return within(await screen.findByRole("group", { name: "Duração" }))
}
/** Conduzido noutra janela; o aviso chega a esta. */
const elsewhere = async (...commands: PlayCommand[]) => {
    for (const command of commands) serve(command)
    await act(() => cache.client!.invalidateQueries({ queryKey: campaignPlaysKey("u-ana", "c1") }))
}
const current = (name: string, revision = 0): PlayCommand => ({ type: "current", sceneId: P(name), sceneRevision: null, revision })
const mark = (name: string, value: "done" | "postponed", currentRevision: number | null = null): PlayCommand => ({ type: "scene", sceneId: P(name), mark: value, revision: 0, currentRevision })

describe("faixa", () => {
    it("mostra o jogado, o que resta e a hora, e muda com o andamento e o relógio, sem pedir nada ao servidor", async () => {
        serve(current("Chegada"))
        vi.setSystemTime(at(19, 50))
        await open()
        expect((await strip()).textContent).toContain("Jogado 50 min · Restam 3 h 10 min · Termina por volta de 22h15")
        const reads = http.get.mock.calls.length
        await pass(MIN)
        expect((await strip()).textContent).toContain("Jogado 51 min · Restam 3 h 9 min · Termina por volta de 22h15")
        expect(http.get.mock.calls).toHaveLength(reads)
        expect(http.request).not.toHaveBeenCalled()
    })

    it("concluir e adiar refazem o término previsto", async () => {
        serve(current("Chegada"))
        vi.setSystemTime(at(19, 50))
        await open()
        await elsewhere(mark("Chegada", "done", 1))
        await waitFor(async () => expect((await strip()).textContent).toContain("Termina por volta de 22h05"))
        await elsewhere(mark("Cripta", "postponed"))
        await waitFor(async () => expect((await strip()).textContent).toContain("Termina por volta de 21h05"))
    })

    it("com o relógio do aparelho errado, vale a hora do servidor", async () => {
        serve(current("Chegada"))
        ahead = 50 * MIN
        await open()
        expect((await strip()).textContent).toContain("Jogado 50 min · Restam 3 h 10 min")
    })

    it("pausar para o tempo jogado e não muda a hora combinada", async () => {
        serve(current("Chegada"))
        vi.setSystemTime(at(20))
        await open()
        fireEvent.click(within(await strip()).getByRole("button", { name: "Pausar" }))
        expect(await screen.findByText("Pausado")).toBeTruthy()
        await waitFor(() => expect(sent("/pace/clock")).toMatchObject([{ data: { paused: true }, headers: { "If-Match": "0" } }]))
        await pass(30 * MIN)
        await waitFor(async () => expect((await strip()).textContent).toContain("Jogado 1 h · Restam 2 h 30 min"))
        fireEvent.click(within(await strip()).getByRole("button", { name: "Retomar" }))
        await waitFor(() => expect(sent("/pace/clock")).toHaveLength(2))
        expect(screen.queryByText("Pausado")).toBeNull()
    })

    it("sem conexão continua contando, e o que esperou leva há quanto tempo foi feito", async () => {
        await open()
        await strip()
        const serverless = http.request.getMockImplementation()!
        http.request.mockRejectedValue(offline())
        vi.setSystemTime(at(19, 20))
        fireEvent.click(within(await strip()).getByRole("button", { name: "Pausar" }))
        expect(await screen.findByText(/Aguardando conexão/)).toBeTruthy()
        expect((await strip()).textContent).toContain("Pausado")
        http.request.mockImplementation(serverless)
        await pass(10 * MIN)
        await waitFor(() => expect(play.state.pace!.track.at(-1)).toMatchObject({ paused: true }))
        // A pausa vale desde as 19h20, não desde a hora em que a conexão voltou.
        expect(Math.abs(play.state.pace!.track.at(-1)!.at - at(19, 20))).toBeLessThan(5_000)
        const [first, last] = [sent("/pace/clock")[0], sent("/pace/clock").at(-1)]
        expect(first.headers["X-Operation"]).toBe(last.headers["X-Operation"])
    })

    it("sem ritmo, só oferece; ao aceitar, usa o sugerido e abre os ajustes", async () => {
        const suggested = agreed({ end: null, climax: null, epilogue: 0 })
        opened(null, suggested)
        await open()
        fireEvent.click(await screen.findByRole("button", { name: /Acompanhar o ritmo/ }))
        const panel = within(await screen.findByRole("group", { name: "Duração" }))
        await waitFor(() => expect(sent("/pace/settings")).toMatchObject([{ data: suggested }]))
        expect(panel.getByRole("radio", { name: "Sem limite" }).getAttribute("aria-checked")).toBe("true")
        fireEvent.click(panel.getByRole("button", { name: "Parar de acompanhar" }))
        await waitFor(() => expect(sent("/pace/settings").at(-1)).toMatchObject({ data: { on: false } }))
        expect(await screen.findByRole("button", { name: /Acompanhar o ritmo/ })).toBeTruthy()
    })

    it("sem estimativa nas cenas, diz por que não prevê o término", async () => {
        play = { ...play, script: { ...script, blocks: [] } }
        await open()
        expect((await strip()).textContent).toContain("Restam 4 h · Sem previsão de término: faltam as estimativas das cenas")
        await elsewhere(...script.scenes.map(({ title }) => mark(title, "done")))
        await waitFor(async () => expect((await strip()).textContent).toContain("Termina por volta de"))
        expect((await strip()).textContent).not.toContain("Sem previsão")
    })

    it("a partida que não guardou os tempos não mostra nada do ritmo", async () => {
        opened(null)
        play = { ...play, state: emptyPlay() }
        await open()
        await screen.findByText(/em andamento há/)
        expect(screen.queryByText(/Ritmo/)).toBeNull()
    })
})

describe("ajustes", () => {
    it("salva cada escolha a partir do que está na tela, e o recolhido não ocupa a janela", async () => {
        await open()
        await strip()
        expect(screen.queryByRole("group", { name: "Duração" })).toBeNull()
        const panel = await details()
        expect(panel.getByText(/Acaba às 23h00/)).toBeTruthy()
        fireEvent.click(panel.getByRole("button", { name: "Hora de término: 15 minutos a mais" }))
        expect(await panel.findByText(/Acaba às 23h15/)).toBeTruthy()
        const epilogue = panel.getByLabelText("Epílogo")
        fireEvent.change(epilogue, { target: { value: "999" } })
        fireEvent.blur(epilogue)
        expect(panel.getByRole("alert").textContent).toContain("De 0 a 240 minutos")
        fireEvent.change(epilogue, { target: { value: "20" } })
        fireEvent.blur(epilogue)
        const reserve = panel.getByLabelText("Minutos reservados para Cripta")
        fireEvent.change(reserve, { target: { value: "90" } })
        fireEvent.keyDown(reserve, { key: "Enter" })
        await waitFor(() => expect(play.state.pace!.settings).toEqual(agreed({ end: { type: "clock", at: at(23, 15) }, epilogue: 20, reserves: { [P("Cripta")]: 90 } })))
        expect(sent("/pace/settings").map(({ headers }) => headers["If-Match"])).toEqual(["0", "1", "2"])
    })

    it("trocar o modo mantém o término, e um horário que já passou é o de amanhã", async () => {
        vi.setSystemTime(at(20))
        await open()
        const panel = await details()
        fireEvent.click(panel.getByRole("radio", { name: "Tempo de jogo" }))
        await waitFor(() => expect(play.state.pace!.settings!.end).toEqual({ type: "played", minutes: 240 }))
        fireEvent.click(panel.getByRole("radio", { name: "Hora de término" }))
        await waitFor(() => expect(play.state.pace!.settings!.end).toEqual({ type: "clock", at: at(23) }))
        fireEvent.click(panel.getByRole("button", { name: "Hora de término" }))
        fireEvent.click(await screen.findByRole("option", { name: "01:30" }))
        expect(await panel.findByText(/Acaba às 01h30 de amanhã/)).toBeTruthy()
    })

    it("mostra o previsto e o real por cena, com as voltas", async () => {
        serve(current("Chegada"))
        vi.setSystemTime(at(19, 20))
        serve(current("Cripta", 1))
        vi.setSystemTime(at(19, 30))
        serve(current("Chegada", 2))
        vi.setSystemTime(at(19, 45))
        await open()
        const panel = await details()
        expect(panel.getByText("35 min de 1 h · 2ª vez")).toBeTruthy()
        expect(panel.getByText("10 min de 1 h")).toBeTruthy()
        expect(panel.getByText("Opcional · 45 min previstos")).toBeTruthy()
        expect(panel.getByText(/Com as cenas opcionais: termina por volta de 23h00/)).toBeTruthy()
        fireEvent.click(screen.getByRole("tab", { name: /Cenas/ }))
        const row = await screen.findByRole("button", { name: /Ritual/ })
        expect(row.textContent).toContain("Clímax")
        expect(screen.getByRole("button", { name: /Chegada/ }).textContent).toContain("35 min de 1 h · 2ª vez")
    })

    it("o ajuste que outra janela mudou antes espera a escolha do mestre", async () => {
        await open()
        const panel = await details()
        serve({ type: "pace-set", settings: agreed({ epilogue: 40 }), revision: 0 })
        fireEvent.click(panel.getByRole("button", { name: "Hora de término: 15 minutos a mais" }))
        const refused = await screen.findByRole("list", { name: "Não foi salvo" })
        expect(refused.textContent).toContain("Ajustar o ritmo da partida")
        await waitFor(() => expect((screen.getByLabelText("Epílogo") as HTMLInputElement).value).toBe("40"))
        fireEvent.click(within(refused).getByRole("button", { name: "Aplicar mesmo assim" }))
        await waitFor(() => expect(play.state.pace).toMatchObject({ settingsRevision: 2, settings: agreed({ end: { type: "clock", at: at(23, 15) }, epilogue: 40 }) }))
    })

    it("as setas percorrem os horários sem gravar nem fechar a lista", async () => {
        await open()
        const panel = await details()
        fireEvent.click(panel.getByRole("button", { name: "Hora de término" }))
        act(() => screen.getByRole("option", { name: "23:00" }).focus())
        for (const key of ["ArrowUp", "Home", "End", "ArrowUp", "ArrowUp", "ArrowUp", "ArrowUp"]) fireEvent.keyDown(document.activeElement!, { key })
        expect(document.activeElement).toBe(screen.getByRole("option", { name: "22:45" }))
        expect(screen.getByRole("option", { name: "23:00" }).getAttribute("aria-selected")).toBe("true")
        expect(http.request).not.toHaveBeenCalled()
        // Num botão, Enter e Espaço são o clique do navegador.
        fireEvent.click(document.activeElement!)
        expect(await panel.findByText(/Acaba às 22h45/)).toBeTruthy()
        await waitFor(() => expect(sent("/pace/settings")).toHaveLength(1))
        expect(screen.queryByRole("listbox")).toBeNull()
    })
})

describe("aviso do clímax", () => {
    it("aparece na hora certa, uma vez, e dispensado não volta ao recarregar", async () => {
        vi.setSystemTime(at(21, 44))
        const view = await open()
        const region = within(await strip())
        expect(region.getByRole("status").textContent).toBe("")
        await pass(MIN)
        expect(region.getByRole("status").textContent).toContain("Hora de começar “Ritual”: 1 h 15 min reservados, com o epílogo.")
        fireEvent.click(region.getByRole("button", { name: "Dispensar" }))
        expect(region.getByRole("status").textContent).toBe("")
        expect(document.activeElement).toBe(region.getByRole("button", { name: /Duração/ }))
        await waitFor(() => expect(play.state.pace!.dismissed).toEqual(["climax:0"]))
        view.unmount()
        mount()
        expect(within(await strip()).getByRole("status").textContent).toBe("")
        // Mudar o combinado rearma o aviso.
        await elsewhere({ type: "pace-set", settings: agreed({ epilogue: 20 }), revision: 0 })
        await waitFor(async () => expect(within(await strip()).getByRole("status").textContent).toContain("Hora de começar"))
    })

    it("leva ao improviso da cena em jogo, já no pedido de ir para o clímax", async () => {
        serve(current("Chegada"))
        vi.setSystemTime(at(21, 45))
        await open()
        const region = within(await strip())
        fireEvent.click(await region.findByRole("button", { name: "Improvisar" }))
        const form = within(await screen.findByRole("form", { name: "Improvisar nesta cena" }))
        expect(form.getByRole("button", { name: "Ir para o clímax" }).getAttribute("aria-pressed")).toBe("true")
        expect(form.getByRole("button", { name: /O que resta/ }).getAttribute("aria-pressed")).toBe("true")
        // Pedir não mexe na partida nem dispensa o aviso.
        expect(http.request).not.toHaveBeenCalled()
    })

    it("dispensado sem conexão sobre um ajuste que perdeu para outra janela, o aviso dela continua aparecendo", async () => {
        vi.setSystemTime(at(21, 30))
        await open()
        const panel = await details()
        const online = http.request.getMockImplementation()!
        http.request.mockRejectedValue(offline())
        const reserve = panel.getByLabelText("Minutos reservados para Ritual")
        fireEvent.change(reserve, { target: { value: "90" } })
        fireEvent.blur(reserve)
        const region = within(await strip())
        fireEvent.click(await region.findByRole("button", { name: "Dispensar" }))
        expect(region.getByRole("status").textContent).toBe("")
        // Outra janela salva outra reserva: no servidor, ela é a revisão 1.
        serve({ type: "pace-set", settings: agreed({ reserves: { [P("Ritual")]: 120 } }), revision: 0 })
        http.request.mockImplementation(online)
        fireEvent(window, new Event("online"))
        const refused = await screen.findByRole("list", { name: "Não foi salvo" })
        expect(within(refused).getAllByRole("alert")).toHaveLength(1)
        await waitFor(() => expect(region.getByRole("status").textContent).toContain("2 h 15 min reservados"))
        expect(sent("/pace/dismiss")).toHaveLength(0)
        expect(play.state.pace!.dismissed).toEqual([])
    })

    it("o aviso da outra janela, dispensado antes de chegar a recusa do ajuste daqui, fica dispensado", async () => {
        vi.setSystemTime(at(21, 30))
        await open()
        const panel = await details()
        const online = http.request.getMockImplementation()!
        let answer = () => {}
        http.request.mockImplementationOnce(() => new Promise((_, reject) => (answer = () => reject(conflict()))))
        const reserve = panel.getByLabelText("Minutos reservados para Ritual")
        fireEvent.change(reserve, { target: { value: "90" } })
        fireEvent.blur(reserve)
        const region = within(await strip())
        await waitFor(() => expect(region.getByRole("status").textContent).toContain("1 h 45 min reservados"))
        http.request.mockImplementation(online)
        // O estado novo chega antes da recusa: a tela já mostra o aviso da outra janela.
        await elsewhere({ type: "pace-set", settings: agreed({ reserves: { [P("Ritual")]: 120 } }), revision: 0 })
        await waitFor(() => expect(region.getByRole("status").textContent).toContain("2 h 15 min reservados"))
        fireEvent.click(region.getByRole("button", { name: "Dispensar" }))
        expect(region.getByRole("status").textContent).toBe("")
        expect(sent("/pace/dismiss")).toHaveLength(0)
        await act(async () => answer())
        await screen.findByRole("list", { name: "Não foi salvo" })
        await waitFor(() => expect(play.state.pace!.dismissed).toEqual(["climax:1"]))
        expect(sent("/pace/dismiss")).toMatchObject([{ data: { key: "climax:1" } }])
        expect(region.getByRole("status").textContent).toBe("")
    })

    it("com o escudo fechado, o botão avisa, sem mostrar nada na mesa", async () => {
        vi.setSystemTime(at(21, 45))
        mount()
        expect(await screen.findByRole("button", { name: "Escudo: hora de guardar tempo para o clímax" })).toBeTruthy()
        expect(screen.queryByText(/Hora de começar/)).toBeNull()
        await elsewhere(current("Ritual"))
        expect(await screen.findByRole("button", { name: "Escudo" })).toBeTruthy()
    })
})

it("encerrada, mostra só o que foi", async () => {
    serve(current("Chegada"))
    play = { ...play, suggestedPace: null, play: { ...summary, status: "closed", endedAt: at(23, 10) } as never }
    list = { ...list, open: null, past: [play.play], sessions: [] }
    vi.setSystemTime(at(23, 59))
    sessionStorage.setItem("campaigns:shield:u-ana:c1", JSON.stringify({ open: true, playId: "p1" }))
    mount()
    const region = await strip()
    expect(region.textContent).toContain("Jogado 4 h 10 min · Passou 10 min do combinado")
    expect(within(region).queryByRole("button", { name: "Pausar" })).toBeNull()
    const panel = await details()
    expect(panel.getByRole("list", { name: "Tempo por cena" }).textContent).toContain("4 h 10 min de 1 h")
    expect(panel.queryByRole("textbox")).toBeNull()
    expect(panel.queryByRole("radio")).toBeNull()
})
