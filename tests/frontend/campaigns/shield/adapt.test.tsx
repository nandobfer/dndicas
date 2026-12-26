/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { P } from "../../../backend/campaigns/plan/build"
import { ShieldButton } from "@/features/campaigns/components/shield/ShieldButton"
import type { AdaptBoard, AdaptClue, AdaptOption } from "@/features/campaigns/play/adapt"
import type { PlayDto, PlayScriptDto } from "@/features/campaigns/play/dto"
import { openingPace, tracked } from "@/features/campaigns/play/pacing"
import { emptyPlay } from "@/features/campaigns/play/rules"
import type { PaceSettings } from "@/features/campaigns/play/types"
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

const at = (hours: number, minutes = 0) => new Date(2026, 11, 25, hours, minutes).getTime()
const START = at(19)
const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign
const path = "/campaigns/c1/plays"
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const refusal = (status: number, code: string, error: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error, code } } })
const lost = () => Object.assign(new Error("Network Error"), { isAxiosError: true })

// Chegada 60, Taverna 45 (opcional), Cripta 60 e Ritual 60: 3 h 45.
const paceBlock = (name: string, minutes: number, required = true): PrepBlockDto => ({ id: P(`tempo-${name}`), sceneId: P(name), order: 0, content: { ...emptyBlock("pace"), minutes, required } as PrepContent, trace: [], alerts: [], edited: false, locked: false, suggestion: null, revision: 1 })
const NAMES = ["Chegada", "Taverna", "Cripta", "Ritual"]
const script: PlayScriptDto = {
    session: { id: P("Noite"), title: "Noite", summary: "", chapter: "" },
    scenes: NAMES.map((name) => ({ id: P(name), title: name, summary: "", involved: [], resources: [], sceneId: null, imageId: null, link: "none" as const })),
    route: null, before: {}, previous: null,
    blocks: [paceBlock("Chegada", 60), paceBlock("Taverna", 45, false), paceBlock("Cripta", 60), paceBlock("Ritual", 60)],
    entries: [], catalog: {}, images: [], catalogImages: {},
}
const option = (type: AdaptOption["type"], name: string, over: Partial<AdaptOption> = {}): AdaptOption => ({ id: `${type}:${P(name)}`, type, sceneId: P(name), title: name, source: "planned", minutes: null, how: "", transition: "", blocked: null, ...over })
const rumor = (over: Partial<AdaptClue> = {}): AdaptClue => ({ id: P("rumor"), title: "O rumor", important: true, locked: false, homes: [P("Taverna")], at: P("Taverna"), partial: null, stray: false, known: [{ id: P("rumor"), sceneId: P("Cripta"), text: "O coveiro conta.", source: null }], text: "Há um culto.", ...over })
const boardOf = (over: Partial<AdaptBoard> = {}): AdaptBoard => ({ basis: "b1", scenes: NAMES.map((name) => ({ id: P(name), title: name, open: name !== "Chegada" })), options: [option("condense", "Cripta", { source: "essential", minutes: 30, how: "Vá direto ao altar." }), option("skip", "Taverna")], clues: [rumor()], undo: null, ...over })
const summary = { id: "p1", sessionId: P("Noite"), title: "Noite", chapter: "", status: "open" as const, startedAt: START, endedAt: null }

let play: PlayDto
let board: AdaptBoard
const opened = (end: number | null, settings: Partial<PaceSettings> | null = {}) => {
    const pace = tracked(openingPace(START, settings && { on: true, end: end === null ? null : { type: "clock", at: end }, climax: null, reserves: {}, epilogue: 0, ...settings }), { sceneId: P("Chegada") }, START)
    play = { campaignId: "c1", canEdit: true, revision: 1, now: 0, suggestedPace: { on: true, end: null, climax: null, reserves: {}, epilogue: 0 }, play: summary, state: { ...emptyPlay(), current: { sceneId: P("Chegada"), revision: 1 }, pace }, script, versions: [{ version: 1, at: START }], changed: false, recordings: [], linkable: [] }
}
const requests = (tail: string) => http.request.mock.calls.map(([request]) => request).filter(({ url }) => url === `${path}/p1/${tail}`)
const sent = () => requests("adapt")
const reads = () => http.get.mock.calls.filter(([url]) => url === `${path}/p1/adapt`).length

beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    vi.useFakeTimers({ toFake: ["Date"], now: START })
    board = boardOf()
    // Termina às 22h45; o combinado era 22h05.
    opened(at(22, 5))
    http.get.mockImplementation(async (url: string) => {
        if (url === path) return ok({ campaignId: "c1", canEdit: true, open: summary, past: [], sessions: [{ id: P("Noite"), title: "Noite", chapter: { id: P("Cap"), title: "Cap" }, lived: false, scenes: 4, written: true }] })
        if (url === `${path}/p1`) return ok({ ...play, now: Date.now() })
        if (url === `${path}/p1/adapt`) return ok(board)
        if (url.endsWith("/journal")) return ok({ campaignId: "c1", name: "Brumas", color: "#fff", status: "active", canEdit: true, myMemberId: "m1", counts: {}, state: {}, activeQuests: [], members: [] })
        return ok({ items: [], more: false })
    })
    http.request.mockImplementation(async () => {
        play = { ...play, revision: play.revision + 1, versions: [...play.versions, { version: 2, at: START }] }
        return ok({ ...play, now: Date.now() })
    })
})
afterEach(() => {
    cleanup()
    vi.useRealTimers()
})

const open = async (paused = false) => {
    const view = renderWithQueryClient(<ShieldButton campaign={campaign} paused={paused} openScript={vi.fn()} openScenes={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: /Escudo/ }))
    await screen.findByRole("tab", { name: /Cenas/ })
    return view
}
const panel = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Ajustar cenas" }))
    const region = await screen.findByRole("region", { name: "Ajustar o restante da partida" })
    await waitFor(() => expect(within(region).queryByRole("status", { name: "Carregando os ajustes" })).toBeNull())
    return within(region)
}
const apply = async (inside: Awaited<ReturnType<typeof panel>>) => {
    fireEvent.click(inside.getByRole("button", { name: "Aplicar" }))
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Aplicar" }))
}

describe("sugestão", () => {
    it("avisa o atraso numa linha, e só pede os ajustes quando o mestre quer ver", async () => {
        await open()
        const see = await screen.findByRole("button", { name: "Ver ajustes" })
        expect(see.closest("p")).toHaveTextContent("Passa 40 min do combinado.")
        expect(reads()).toBe(0)
        fireEvent.click(see)
        const region = within(await screen.findByRole("region", { name: "Ajustar o restante da partida" }))
        const gains = within(await region.findByRole("group", { name: "Para ganhar tempo" }))
        expect(gains.getAllByRole("checkbox").map((box) => box.closest("li")!.textContent)).toEqual([expect.stringContaining("Condensar “Cripta” −30 min"), expect.stringContaining("Pular “Taverna” −45 min")])
        expect(screen.queryByRole("button", { name: "Ver ajustes" })).toBeNull()
        expect(screen.getByRole("button", { name: "Ajustar cenas" })).toHaveFocus()
        expect(http.request).not.toHaveBeenCalled()
    })
    it("com a folga, oferece o que cabe; sem término ou com o ritmo desligado, não avisa mas deixa abrir", async () => {
        opened(at(23, 30))
        board = boardOf({ options: [option("skip", "Taverna"), option("extra", "Moinho", { source: "extended", minutes: 30 }), option("extra", "Baile", { source: "extended", minutes: 120 })], clues: [] })
        await open()
        expect((await screen.findByRole("button", { name: "Ver ajustes" })).closest("p")).toHaveTextContent("Sobram 45 min no fim.")
        const inside = await panel()
        expect(inside.getAllByRole("checkbox").map((box) => box.closest("li")!.textContent)).toEqual([expect.stringContaining("Acrescentar “Moinho” +30 min")])
        cleanup()
        sessionStorage.clear()
        opened(null, null)
        await open()
        const off = await panel()
        expect(off.getByText(/Sem um término combinado/)).toBeInTheDocument()
        expect(off.getAllByRole("checkbox")).toHaveLength(3)
        expect(screen.getByRole("button", { name: "Acompanhar o ritmo" })).toBeInTheDocument()
        expect(screen.queryByRole("button", { name: "Ver ajustes" })).toBeNull()
    })
    it("sem nada preparado, diz isso e oferece o Agente Opex", async () => {
        board = boardOf({ options: [], clues: [] })
        await open()
        const inside = await panel()
        expect(inside.getByText(/Nada do que você preparou/)).toBeInTheDocument()
        expect(inside.queryByRole("button", { name: "Aplicar" })).toBeNull()
        fireEvent.click(inside.getByRole("button", { name: /Pedir ideias ao Agente Opex/ }))
        await waitFor(() => expect(screen.getByRole("tab", { name: /Cenas/ })).toHaveAttribute("aria-selected", "true"))
        expect(http.request).not.toHaveBeenCalled()
    })
    it("a falha ao carregar deixa tentar de novo", async () => {
        const real = http.get.getMockImplementation()!
        http.get.mockImplementation(async (url: string) => (url.endsWith("/adapt") ? Promise.reject(lost()) : real(url)))
        await open()
        const inside = await panel()
        expect(await inside.findByRole("alert")).toHaveTextContent("Não foi possível ver os ajustes.")
        http.get.mockImplementation(real)
        fireEvent.click(inside.getByRole("button", { name: "Tentar de novo" }))
        expect(await inside.findAllByRole("checkbox")).toHaveLength(2)
    })
})

describe("aplicar", () => {
    it("mostra o término e para onde a pista vai, e só grava depois de confirmar", async () => {
        await open()
        const inside = await panel()
        expect(inside.getByRole("button", { name: "Aplicar" })).toBeDisabled()
        fireEvent.click(inside.getByRole("checkbox", { name: /Pular “Taverna”/ }))
        expect(inside.getByText(/Com isto:/)).toHaveTextContent("Com isto: termina por volta de 22h00, em vez de 22h45.")
        expect(within(inside.getByRole("list", { name: "Pistas" })).getByText("O coveiro conta.")).toBeInTheDocument()
        fireEvent.click(inside.getByRole("button", { name: "Aplicar" }))
        const dialog = within(await screen.findByRole("alertdialog"))
        expect(dialog.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Pular “Taverna”", "Pista “O rumor” em “Cripta”"])
        expect(http.request).not.toHaveBeenCalled()
        fireEvent.click(dialog.getByRole("button", { name: "Aplicar" }))
        await waitFor(() => expect(screen.queryByRole("region", { name: "Ajustar o restante da partida" })).toBeNull())
        expect(sent()).toMatchObject([{ method: "POST", data: { basis: "b1", choices: [`skip:${P("Taverna")}`], clues: [{ id: P("rumor"), sceneId: P("Cripta") }] }, headers: { "X-Operation": expect.any(String) } }])
    })
    it("com pista sem destino, espera a escolha; a bloqueada diz por que não dá", async () => {
        board = boardOf({ clues: [rumor({ known: [] })] })
        await open()
        const inside = await panel()
        fireEvent.click(inside.getByRole("checkbox", { name: /Pular “Taverna”/ }))
        expect(inside.getByRole("button", { name: "Aplicar" })).toBeDisabled()
        expect(inside.getByRole("combobox", { name: "Onde descobrir “O rumor”" })).toBeInTheDocument()
        cleanup()
        sessionStorage.clear()
        board = boardOf({ clues: [rumor({ locked: true, known: [] })] })
        await open()
        const locked = await panel()
        fireEvent.click(locked.getByRole("checkbox", { name: /Pular “Taverna”/ }))
        expect(locked.getByText(/está bloqueada no roteiro/)).toBeInTheDocument()
        expect(locked.getByRole("button", { name: "Aplicar" })).toBeDisabled()
    })
    it("a sugestão vencida não vale: a conta é refeita, e o que ainda serve continua marcado", async () => {
        await open()
        const inside = await panel()
        fireEvent.click(inside.getByRole("checkbox", { name: /Condensar “Cripta”/ }))
        fireEvent.click(inside.getByRole("checkbox", { name: /Pular “Taverna”/ }))
        http.request.mockImplementationOnce(async () => {
            board = boardOf({ basis: "b2", options: [option("skip", "Taverna")] })
            throw refusal(409, "ADAPT_STALE", "Mudou.")
        })
        await apply(inside)
        expect(await inside.findByRole("alert")).toHaveTextContent("nada foi aplicado")
        expect(await inside.findByText(/isto não dá mais para fazer: Condensar “Cripta”/)).toBeInTheDocument()
        expect(inside.getByRole("checkbox", { name: /Pular “Taverna”/ })).toBeChecked()
        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
        await waitFor(() => expect(inside.getByRole("button", { name: "Aplicar" })).toBeEnabled())
        await apply(inside)
        await waitFor(() => expect(sent()).toHaveLength(2))
        expect(sent()[1]!.data).toMatchObject({ basis: "b2", choices: [`skip:${P("Taverna")}`] })
        expect(sent()[1]!.headers["X-Operation"]).not.toBe(sent()[0]!.headers["X-Operation"])
    })
    it("se a resposta se perder, diz que não sabe, e tentar de novo repete o mesmo pedido mesmo que ele já tenha valido", async () => {
        await open()
        const inside = await panel()
        fireEvent.click(inside.getByRole("checkbox", { name: /Pular “Taverna”/ }))
        http.request.mockImplementationOnce(async () => {
            play = { ...play, revision: 2 }
            board = boardOf({ basis: "b2", options: [option("restore", "Taverna", { minutes: 45 })], clues: [] })
            throw lost()
        })
        await apply(inside)
        expect(await inside.findByRole("alert")).toHaveTextContent("Não deu para confirmar se o ajuste valeu.")
        await waitFor(() => expect(inside.queryByRole("checkbox", { name: /Pular “Taverna”/ })).toBeNull())
        expect(inside.queryByText(/não dá mais para fazer/)).toBeNull()
        expect(inside.queryByRole("button", { name: "Aplicar" })).toBeNull()
        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
        fireEvent.click(inside.getByRole("button", { name: "Tentar de novo" }))
        await waitFor(() => expect(screen.queryByRole("region", { name: "Ajustar o restante da partida" })).toBeNull())
        expect(sent()).toHaveLength(2)
        expect(sent()[1]).toEqual(sent()[0])
    })
    it("sem conexão com a mesa, deixa ver mas não aplicar", async () => {
        await open(true)
        const inside = await panel()
        fireEvent.click(inside.getByRole("checkbox", { name: /Pular “Taverna”/ }))
        expect(inside.getByText(/Sem conexão com a mesa/)).toBeInTheDocument()
        expect(inside.getByRole("button", { name: "Aplicar" })).toBeDisabled()
    })
    it("o caminho adaptado aparece como tal", async () => {
        play = { ...play, script: { ...script, route: { key: "planned", target: 225, scenes: [], adapted: true } } }
        await open()
        expect(await screen.findByTestId("shield-route")).toHaveTextContent("Caminho Planejado, adaptado")
        await act(async () => {})
    })
})

describe("ignorar", () => {
    it.each([["na faixa", "Ignorar", false, []], ["no painel", "Ignorar sugestão", true, ["condense", "skip"]]] as const)("%s: o aviso some até a cena mudar, os ajustes continuam à mão, e vai junto o que estava à vista", async (_, name, inside, offered) => {
        http.request.mockImplementation(async ({ data }: { data: { key: string } }) => {
            play = { ...play, revision: play.revision + 1, state: { ...play.state, pace: { ...play.state.pace!, dismissed: [data.key] } } }
            return ok({ state: play.state, revision: play.revision, now: Date.now() })
        })
        await open()
        if (inside) await panel()
        fireEvent.click(await screen.findByRole("button", { name }))
        await waitFor(() => expect(requests("pace/dismiss")).toMatchObject([{ data: { key: "adapt-late:1", offered } }]))
        expect(screen.queryByRole("button", { name: "Ver ajustes" })).toBeNull()
        expect(screen.queryByRole("region", { name: "Ajustar o restante da partida" })).toBeNull()
        expect(screen.getByRole("button", { name: "Ajustar cenas" })).toHaveFocus()
        expect(sent()).toHaveLength(0)
    })
})

describe("desfazer", () => {
    const last = { id: "a1", made: [{ type: "skip" as const, title: "Taverna" }, { type: "condense" as const, title: "Cripta" }], back: [{ type: "skip" as const, title: "Taverna" }], kept: [{ type: "condense" as const, title: "Cripta", why: "a cena já foi jogada ou marcada" }], problem: null }
    it("diz o que volta e o que fica, e só desfaz depois de confirmar", async () => {
        board = boardOf({ options: [], clues: [], undo: last })
        await open()
        const inside = await panel()
        expect(inside.getByRole("group", { name: "Último ajuste" })).toHaveTextContent("Nem tudo volta: Condensar “Cripta”, porque a cena já foi jogada ou marcada.")
        fireEvent.click(inside.getByRole("button", { name: "Desfazer" }))
        const dialog = within(await screen.findByRole("alertdialog"))
        expect(dialog.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Desfazer: Pular “Taverna”", "Continua: Condensar “Cripta”, porque a cena já foi jogada ou marcada"])
        expect(http.request).not.toHaveBeenCalled()
        fireEvent.click(dialog.getByRole("button", { name: "Desfazer" }))
        await waitFor(() => expect(requests("adapt/undo")).toMatchObject([{ method: "POST", data: { basis: "b1", id: "a1" } }]))
        await waitFor(() => expect(screen.queryByRole("region", { name: "Ajustar o restante da partida" })).toBeNull())
    })
    it("quando não dá mais, diz por quê", async () => {
        board = boardOf({ undo: { ...last, back: [], problem: "Nada deste ajuste pode mais ser desfeito." } })
        await open()
        const inside = await panel()
        expect(inside.getByText("Nada deste ajuste pode mais ser desfeito.")).toBeInTheDocument()
        expect(inside.getByRole("button", { name: "Desfazer" })).toBeDisabled()
    })
})

describe("o que o corte leva junto", () => {
    const seal = { key: "document:1", kind: "document" as const, label: "Selo", state: "linked" as const, note: "", options: [] }
    const npc = { key: "npc:1", kind: "npc" as const, label: "Mira", state: "linked" as const, note: "", options: [] }
    it("mostra na opção e na confirmação o recurso que continua e o que fica de fora", async () => {
        play = { ...play, script: { ...script, scenes: script.scenes.map((scene) => ({ ...scene, resources: scene.title === "Taverna" ? [seal, npc] : scene.title === "Ritual" ? [seal] : [] })) } }
        await open()
        const inside = await panel()
        const box = inside.getByRole("checkbox", { name: /Pular “Taverna”/ })
        expect(box.closest("li")).toHaveTextContent("Item ou documento “Selo” continua em “Ritual”; NPC “Mira” fica de fora.")
        fireEvent.click(box)
        fireEvent.click(inside.getByRole("button", { name: "Aplicar" }))
        const items = within(await screen.findByRole("alertdialog")).getAllByRole("listitem").map((item) => item.textContent)
        expect(items.slice(-2)).toEqual(["Item ou documento “Selo” continua em “Ritual”", "NPC “Mira” fica de fora"])
    })
    it("diz quem já sabe da pista e a cena em que ela continua", async () => {
        board = boardOf({ clues: [rumor({ partial: { by: ["Bruno"], missing: ["Clara"] } }), rumor({ id: P("selo"), title: "O selo", homes: [P("Taverna"), P("Ritual")] })] })
        await open()
        const inside = await panel()
        fireEvent.click(inside.getByRole("checkbox", { name: /Pular “Taverna”/ }))
        expect(within(inside.getByRole("list", { name: "Pistas" })).getByText("Já sabe: Bruno. Falta descobrir: Clara.")).toBeInTheDocument()
        expect(inside.getByRole("list", { name: "Pistas que continuam" })).toHaveTextContent("“O selo” passa a aparecer em “Ritual”.")
    })
})
