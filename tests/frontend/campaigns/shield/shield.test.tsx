/** @vitest-environment happy-dom */
import { useEffect, useState, type ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { PreparationVisitContext } from "@/features/campaigns/hooks/usePreparationTelemetry"
import { visiting } from "../../telemetry/visit"
import { P } from "../../../backend/campaigns/plan/build"
import type { ClosingDto, PlayDto, PlayScriptDto, PlaysDto } from "@/features/campaigns/play/dto"
import { onOpenCombat } from "@/features/campaigns/combat/open-combat"
import { requestOpenShield } from "@/features/campaigns/play/open-shield"
import { emptyPlay } from "@/features/campaigns/play/rules"
import type { PlayState } from "@/features/campaigns/play/types"
import type { PrepBlockDto } from "@/features/campaigns/session-prep/dto"
import type { PrepContent } from "@/features/campaigns/session-prep/schema"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import type { RouteSceneView } from "@/features/campaigns/session-routes/types"
import type { Campaign } from "@/features/campaigns/types"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { Library, Scene } from "@/features/campaigns/scenes/schema"
import { CombatProvider } from "@/features/campaigns/components/combat/CombatProvider"
import { CampaignScenes } from "@/features/campaigns/components/scenes/CampaignScenes"
import { ShieldButton } from "@/features/campaigns/components/shield/ShieldButton"
import { PreparationWindow } from "@/features/campaigns/components/table/PreparationWindow"
import { DiceContext, type TableDice } from "@/features/campaigns/hooks/useCampaignDice"
import { trackCampaignAction } from "@/lib/observability/umami"
import { campaignPlaysKey } from "@/features/campaigns/hooks/useCampaignPlay"

const http = vi.hoisted(() => ({ get: vi.fn(), request: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
const table = vi.hoisted(() => ({ save: vi.fn(), library: undefined as Library | undefined, paused: false, toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), dismiss: vi.fn() } }))
vi.mock("sonner", () => ({ toast: table.toast }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
vi.mock("@/features/campaigns/components/journal/editor/JournalMarkdownEditor", () => ({
    JournalMarkdownEditor: ({ label, value, onChange }: { label: string; value: string; onChange: (text: string) => void }) => <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />,
}))
vi.mock("@/features/campaigns/hooks/useCampaignScenes", () => ({
    useCampaignScenes: () => ({ list: { data: table.library, paused: table.paused, lost: false, refetch: async () => ({ data: table.library }) }, save: table.save, locked: table.paused || !table.library, busy: false, requiredRevision: {}, isCurrent: () => true }),
}))
vi.mock("@/features/campaigns/hooks/useCampaignCombat", () => ({ useCampaignCombat: () => ({ snapshot: { encounter: "e1", status: "ended", round: 0, revision: 1, sequence: 1, actors: [] }, suspended: false, busy: false, send: table.save }) }))
vi.mock("@/features/campaigns/components/preparation/CampaignPreparation", () => ({ CampaignPreparation: () => null }))
vi.mock("@/features/campaigns/hooks/useCampaignPlaces", () => ({ useCampaignPlaces: () => ({ items: [], ready: true, refetch: async () => ({ data: [] }) }) }))
vi.mock("@/lib/observability/umami", () => ({ trackCampaignAction: vi.fn() }))

const ok = <T,>(data: T) => ({ data: { success: true, data } })
const failure = (status: number, error: string, code: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error, code } } })
const offline = () => Object.assign(new Error("Network Error"), { isAxiosError: true })
const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign
const path = "/campaigns/c1/plays"
const S = P("Descida")
const at = Date.parse("2026-12-23T18:00:00Z")

const block = (name: string, scene: string | null, content: PrepContent): PrepBlockDto => ({ id: P(name), sceneId: scene && P(scene), order: 0, content, trace: [], alerts: [], edited: false, locked: false, suggestion: null, revision: 1 })
const scene = (name: string, over = {}) => ({ id: P(name), title: name, summary: "", involved: [], resources: [], sceneId: null, imageId: null, link: "none" as const, ...over })
const script = (): PlayScriptDto => ({
    session: { id: S, title: "Descida", summary: "O grupo desce.", chapter: "A cripta" },
    scenes: [scene("Portão", { sceneId: "cena1", link: "linked" }), scene("Altar"), scene("Fuga")],
    route: null,
    before: { [P("Fuga")]: { mark: "done", at: Date.parse("2026-12-16T18:00:00Z") } },
    previous: { id: "p0", sessionId: P("Chegada"), title: "Chegada", chapter: "A cripta", status: "closed", startedAt: at - 9e8, endedAt: at - 8e8, postponed: ["A taverna"], facts: ["O prefeito mentiu."] },
    blocks: [
        block("abre", null, { ...emptyBlock("recap"), text: "Vocês chegaram à vila." } as PrepContent),
        block("runas", "Portão", { ...emptyBlock("aloud"), text: "Runas brilham." } as PrepContent),
        block("luta", "Portão", emptyBlock("encounter", "Guardas")),
        block("anel", "Altar", { ...emptyBlock("clue", "O anel do duque"), truth: "O duque está vivo." } as PrepContent),
        block("vela", "Altar", emptyBlock("npc", "Irmã Vela")),
    ],
    entries: [],
    catalog: {},
    images: [],
    catalogImages: {},
})
const mapped = (id: string, name: string, over: Partial<Scene> = {}): Scene => ({ id, name, mapId: "m", mapVersionId: `v-${id}`, revision: 2, mapName: `Mapa ${name}`, mapVersion: 1, thumbnail: "/t", image: "/i", width: 100, height: 100, grid: initialGrid, state: "ready", missing: [], pending: null, live: null, ...over })
const library = (...items: Scene[]): Library => {
    const active = items.find((row) => row.state === "active") ?? null
    return { items, broken: [], version: 5, selection: 7, published: active ? [active.id] : [], active }
}
const gate = (over: Partial<Scene> = {}) => mapped("cena1", "Portão da cripta", over)
const vila = (over: Partial<Scene> = {}) => mapped("vila", "Vila", { state: "active", ...over })
const summaryOf = (status: "open" | "closed" = "open") => ({ id: "p1", sessionId: S, title: "Descida", chapter: "A cripta", status, startedAt: at, endedAt: status === "open" ? null : at + 1 })

const closing = (): ClosingDto => ({
    campaignId: "c1",
    canEdit: true,
    play: play.play,
    closing: { summary: "", notes: [], without: [], shared: [], finished: null, updatedAt: 0, revision: 0 },
    elapsed: null,
    elapsedVersion: null,
    notes: [],
    journal: [],
    scenes: [],
    recordings: play.recordings,
    linkable: [],
    sessions: [],
    analysis: { id: "p1", status: "none", waiting: false },
})
let list: PlaysDto
let play: PlayDto
let answer: (sent: { method: string; url: string; data?: Record<string, unknown>; headers: Record<string, string> }) => unknown
const sent = (end: string) => http.request.mock.calls.map(([request]) => request).filter(({ url }) => url === `${path}${end}`)
const change = (next: Partial<PlayState>) => (play = { ...play, revision: play.revision + 1, state: { ...play.state, ...next } })

beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    table.library = library(gate(), vila())
    table.paused = false
    table.save.mockResolvedValue(undefined)
    list = {
        campaignId: "c1",
        canEdit: true,
        open: summaryOf(),
        past: [],
        sessions: [
            { id: S, title: "Descida", chapter: { id: P("A cripta"), title: "A cripta" }, lived: false, scenes: 3, written: true },
            { id: P("Ritual"), title: "Ritual", chapter: { id: P("A cripta"), title: "A cripta" }, lived: false, scenes: 0, written: false },
        ],
    }
    play = { campaignId: "c1", canEdit: true, revision: 1, now: Date.now(), suggestedPace: null, play: summaryOf(), state: emptyPlay(), script: script(), versions: [{ version: 3, at }], changed: false, recordings: [], linkable: [] }
    http.get.mockImplementation(async (url: string) => {
        if (url === path) return ok(list)
        if (url === `${path}/p1`) return ok(play)
        if (url === `${path}/p1/closing`) return ok(closing())
        if (url.startsWith(`${path}/script`)) return ok(url.endsWith(S) ? script() : { ...script(), session: { ...script().session, id: P("Ritual"), title: "Ritual" }, scenes: [], blocks: [] })
        if (url === "/campaigns/c1/scenes") return ok(table.library)
        if (url.endsWith("/journal")) return ok({ campaignId: "c1", name: "Brumas", color: "#fff", status: "active", canEdit: true, myMemberId: "m1", counts: {}, state: {}, activeQuests: [], members: [] })
        // As ações do encontro têm testes próprios (encounters.test.tsx).
        if (url.includes("/encounters/")) throw failure(404, "Não encontrado.", "NOT_FOUND")
        return ok({ items: [], more: false })
    })
    answer = ({ url, data, headers }) => {
        const revision = Number(headers["If-Match"] ?? 0) + 1
        const id = url.split("/").at(-1)!
        if (url === path) {
            list = { ...list, open: summaryOf() }
            return play
        }
        if (url.endsWith("/end")) {
            list = { ...list, open: null, past: [summaryOf("closed")] }
            play = { ...play, revision: play.revision + 1, play: summaryOf("closed") }
            return play
        }
        if (url.endsWith("/current")) change({ current: { sceneId: data!.sceneId as string, revision } as PlayState["current"] })
        if (url.includes("/scenes/")) change({ scenes: { ...play.state.scenes, [id]: { mark: data!.mark as "done", at, revision } } })
        if (url.includes("/clues/")) change({ clues: { ...play.state.clues, [id]: { found: data!.found as boolean, sceneId: null, at, revision } } })
        if (url.endsWith("/notes")) change({ notes: [...play.state.notes, { id: data!.id as string, kind: data!.kind as "fact", text: data!.text as string, sceneId: null, at, revision: 1 }] })
        return { revision: play.revision, now: Date.now(), play: play.play, state: play.state }
    }
    http.request.mockImplementation(async (request) => ok(answer(request)))
    // O servidor: a partida e a mesa mudam juntas.
    applied.clear()
    http.post.mockImplementation(async (url: string, data: Record<string, unknown>, { headers }: { headers: Record<string, string> }) => {
        if (url === settle) return ok({ applied: applied.has(headers["X-Operation"]!) })
        // Desistir da pergunta não mexe na mesa.
        if (url.endsWith("/dismiss")) return ok({ dismissed: true })
        applied.add(headers["X-Operation"]!)
        show()
        return ok(url.endsWith("/activate") ? null : answer({ method: "POST", url, data, headers }))
    })
})
const settle = "/campaigns/c1/scenes/settle"
/** Os pedidos que o servidor efetivou. */
const applied = new Set<string>()
/** A mesa passa a mostrar o Portão. */
const show = () => (table.library = { ...library(gate({ state: "active" }), vila({ state: "ready" })), version: 6 })

const openScript = vi.fn()
const openScenes = vi.fn()
const cache: { client?: QueryClient } = {}
function Client() {
    const client = useQueryClient()
    useEffect(() => {
        cache.client = client
    }, [client])
    return null
}
/** A biblioteca de Cenas, aberta depois do Escudo. */
function Shelf() {
    const [open, set] = useState(false)
    return open ? (
        <section aria-label="Biblioteca">
            <CampaignScenes campaign={campaign} paused={false} visible maps={vi.fn()} />
        </section>
    ) : (
        <button onClick={() => set(true)}>Abrir biblioteca</button>
    )
}
const mount = (rest?: ReactNode, paused = false) =>
    renderWithQueryClient(
        <>
            <Client />
            <ShieldButton campaign={campaign} paused={paused} openScript={openScript} openScenes={openScenes} />
            {rest}
        </>,
    )
/** Outra aba mudou a partida, e o aviso chegou a esta. */
const elsewhere = async (next: Partial<PlayState>) => {
    change(next)
    await act(() => cache.client!.invalidateQueries({ queryKey: campaignPlaysKey("u-ana", "c1") }))
}
const tab = (name: string) => fireEvent.click(screen.getByRole("tab", { name: new RegExp(name) }))
const openShield = async (rest?: ReactNode, paused = false) => {
    const view = mount(rest, paused)
    fireEvent.click(screen.getByRole("button", { name: /Escudo/ }))
    await screen.findByRole("tab", { name: /Cenas/ })
    return view
}
const openScene = async (name: string) => {
    tab("Cenas")
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(name) }))
    return screen.findByRole("region", { name })
}

describe("caminho de duração (DND-175)", () => {
    const view = (name: string, over: Partial<RouteSceneView> = {}): RouteSceneView => ({ id: P(name), title: name, summary: "", mode: "keep", out: false, before: 60, minutes: 60, required: true, how: "", transition: "", locked: false, fixed: null, changed: false, moved: [], lost: [], extra: null, ...over })
    it("mostra o caminho só para leitura, com as cenas fora dele recolhidas", async () => {
        play = { ...play, script: { ...script(), route: { key: "essential", target: 120, scenes: [view("Portão", { mode: "condense", minutes: 25, how: "Vá direto ao portão." }), view("Altar", { mode: "skip", out: true, minutes: null, transition: "O zelador conta." }), view("Fuga")] } } }
        await openShield()
        expect((await screen.findByTestId("shield-route")).textContent).toContain("Caminho Essencial · 2 h")
        expect(screen.queryByRole("group", { name: "Caminho de duração" })).toBeNull()
        tab("Cenas")
        const names = (list: string) => within(screen.getByRole("list", { name: list })).getAllByRole("button").map((button) => button.textContent)
        expect(names("Cenas do roteiro")).toHaveLength(2)
        fireEvent.click(screen.getByText("Fora deste caminho (1)"))
        expect(names("Cenas fora deste caminho")[0]).toContain("Altar")
        const portao = await openScene("Portão")
        expect(within(portao).getByText("Vá direto ao portão.")).toBeTruthy()
        expect(within(portao).getByText("1 h → 25 min", { exact: false })).toBeTruthy()
    })
    it("no Planejado não fala de caminho", async () => {
        await openShield()
        tab("Cenas")
        await screen.findByRole("list", { name: "Cenas do roteiro" })
        expect(screen.queryByTestId("shield-route")).toBeNull()
        expect(screen.queryByText(/Fora deste caminho/)).toBeNull()
    })
})

describe("consultar", () => {
    it("sem partida, percorre o roteiro inteiro sem gravar nada", async () => {
        list = { ...list, open: null }
        await openShield()
        expect(screen.getByText(/nada é salvo até você começar/)).toBeTruthy()
        expect(await screen.findByText("O prefeito mentiu.")).toBeTruthy()
        expect(screen.getByText("A taverna")).toBeTruthy()
        const portao = await openScene("Portão")
        expect(within(portao).getByText("Runas brilham.")).toBeTruthy()
        expect(within(portao).queryByRole("button", { name: "Concluir" })).toBeNull()
        tab("Elenco")
        expect(await screen.findByText("Irmã Vela")).toBeTruthy()
        expect(http.request).not.toHaveBeenCalled()
        expect(table.save).not.toHaveBeenCalled()
    })

    it("começar é um pedido explícito, só da sessão que está na tela", async () => {
        list = { ...list, open: null }
        await openShield()
        fireEvent.click(await screen.findByRole("button", { name: /Começar partida/ }))
        expect(await screen.findByText(/em andamento há/)).toBeTruthy()
        expect(sent("")).toEqual([expect.objectContaining({ method: "POST", data: { sessionId: S } })])
        expect(table.save).not.toHaveBeenCalled()
    })

    it("com uma partida aberta, outra sessão só se consulta", async () => {
        mount()
        await act(async () => void requestOpenShield({ campaignId: "c1", sessionId: P("Ritual") }))
        const begin = await screen.findByRole<HTMLButtonElement>("button", { name: /Começar partida/ })
        expect(begin.disabled).toBe(true)
        expect(screen.getByText(/Encerre a partida em andamento/)).toBeTruthy()
    })

    it("sem sessão no plano, explica o que falta", async () => {
        list = { ...list, open: null, sessions: [] }
        mount()
        fireEvent.click(screen.getByRole("button", { name: /Escudo/ }))
        expect(await screen.findByText("Nenhuma sessão no plano")).toBeTruthy()
    })
})

describe("conduzir", () => {
    it("sem mapa ligado, põe em jogo fora de ordem e adia, sem mexer na mesa", async () => {
        await openShield()
        const altar = await openScene("Altar")
        fireEvent.click(within(altar).getByRole("button", { name: /Pôr em jogo/ }))
        expect(await within(altar).findByText("Em jogo")).toBeTruthy()
        fireEvent.click(within(altar).getByRole("button", { name: "Adiar" }))
        expect(await within(altar).findByText("Adiada")).toBeTruthy()
        await waitFor(() => expect(sent(`/p1/scenes/${P("Altar")}`)).toHaveLength(1))
        expect(sent("/p1/current")[0]).toMatchObject({ data: { sceneId: P("Altar"), sceneRevision: null }, headers: { "If-Match": "0" } })
        expect(sent(`/p1/scenes/${P("Altar")}`)[0].data).toEqual({ mark: "postponed", currentRevision: 1 })
        expect(within(altar).getByText(/não tem mapa ligado/)).toBeTruthy()
        expect(http.post).not.toHaveBeenCalled()
        expect(table.toast.error).not.toHaveBeenCalled()
    })

    it("a marca de uma partida anterior aparece à parte e não conta nesta", async () => {
        await openShield()
        tab("Cenas")
        expect(await screen.findByText(/Concluída antes, em 16/)).toBeTruthy()
        expect(screen.queryByText("Concluída")).toBeNull()
    })

    it("registra um fato com Ctrl+Enter e recolhe o campo vazio", async () => {
        await openShield()
        fireEvent.click(screen.getByRole("button", { name: /Registrar fato/ }))
        const field = screen.getByLabelText<HTMLTextAreaElement>("Texto do registro")
        fireEvent.change(field, { target: { value: "O grupo poupou Vela." } })
        fireEvent.keyDown(field, { key: "Enter", ctrlKey: true })
        await waitFor(() => expect(sent("/p1/notes")).toHaveLength(1))
        expect(sent("/p1/notes")[0].data).toMatchObject({ kind: "fact", text: "O grupo poupou Vela." })
        fireEvent.click(screen.getByRole("button", { name: /Registrar fato/ }))
        expect(screen.getByLabelText<HTMLTextAreaElement>("Texto do registro").value).toBe("")
        tab("Registro")
        expect(await screen.findByTestId("shield-note")).toBeTruthy()
    })

    it("uma pista marcada numa aba vale na outra", async () => {
        await openShield()
        tab("Elenco")
        fireEvent.click(await screen.findByLabelText("O grupo descobriu"))
        expect(await screen.findByText("1 de 1 descobertas")).toBeTruthy()
        const altar = await openScene("Altar")
        expect(within(altar).getByLabelText<HTMLInputElement>("O grupo descobriu").checked).toBe(true)
    })

    it("a pista descoberta vai para o diário já preenchida, sem a verdade dela, e só depois de confirmar", async () => {
        const entry = "e".repeat(24)
        const base = http.get.getMockImplementation()!
        http.get.mockImplementation(async (url: string) => {
            if (url.endsWith(`/entries/${entry}/knowledge`)) return ok({ revision: 2, readers: null, items: [], known: [], sessions: [{ id: "analise-p1", play: "p1", title: "Descida", startedAt: at }] })
            if (url.endsWith(`/entries/${entry}`)) return ok({ id: entry, kind: "item", title: "Anel", aliases: [], master: { visibility: { mode: "party", memberIds: [] }, revision: 2, secretAliases: [] } })
            if (url.endsWith("/journal/summary")) return ok({ campaignId: "c1", canEdit: true, members: [{ memberId: "a".repeat(24), name: "Bia" }] })
            return base(url)
        })
        const clue = block("anel", "Altar", { ...emptyBlock("clue", "O anel do duque"), truth: "O duque está vivo.", reveals: "O anel tem o brasão do duque.", ref: { type: "entry", id: entry } } as PrepContent)
        play = { ...play, script: { ...script(), entries: [{ id: entry, kind: "item", title: "Anel" }] as unknown as PlayScriptDto["entries"], blocks: [clue] } }
        http.post.mockResolvedValue(ok({ revision: 2, readers: null, items: [], known: [], sessions: [] }))
        await openShield()
        tab("Elenco")
        expect(screen.queryByRole("button", { name: /Contar no diário/ })).toBeNull()
        fireEvent.click(await screen.findByLabelText("O grupo descobriu"))
        fireEvent.click(await screen.findByRole("button", { name: /Contar no diário/ }))
        const dialog = await screen.findByTestId("knowledge-dialog")
        expect(within(dialog).getByLabelText<HTMLTextAreaElement>("Informação").value).toBe("O anel tem o brasão do duque.")
        expect(dialog.innerHTML).not.toContain("está vivo")
        expect(http.post).not.toHaveBeenCalled()
        fireEvent.click(within(dialog).getByRole("button", { name: "Revelar" }))
        await waitFor(() => expect(http.post).toHaveBeenCalledTimes(1))
        expect(http.post.mock.calls[0]![1]).toMatchObject({ knowledge: { kind: "fact", text: "O anel tem o brasão do duque.", grants: [{ to: "party", session: "analise-p1" }] } })
    })

    it("encerra só a partida e continua mostrando o que ela guardou", async () => {
        play = { ...play, recordings: [{ id: "g1", startedAt: at, endedAt: 0, status: "recording" } as PlayDto["recordings"][number]] }
        await openShield()
        fireEvent.click(screen.getByRole("button", { name: /Encerrar/ }))
        const dialog = await screen.findByRole("dialog", { name: "Encerrar a partida" })
        expect(await within(dialog).findByText(/A gravação continua/)).toBeTruthy()
        fireEvent.click(within(dialog).getByRole("radio", { name: "Continua outro dia" }))
        fireEvent.click(within(dialog).getByRole("button", { name: "Encerrar partida" }))
        expect((await screen.findByRole("link", { name: /Revisar a sessão/, hidden: true })).getAttribute("href")).toBe("/campanhas/c1/sessoes/p1/analise")
        expect(await screen.findByText(/encerrada em/)).toBeTruthy()
        expect(http.request).toHaveBeenCalledTimes(1)
        expect(sent("/p1/end")[0]!.data).toEqual({ closing: { summary: "", notes: [], without: [], shared: [], finished: false } })
    })

    it("o aviso do encerramento que chega antes da resposta não troca de sessão nem perde a revisão", async () => {
        await openShield()
        let release = () => {}
        http.request.mockImplementationOnce(async (request) => {
            const data = ok(answer(request))
            await cache.client!.invalidateQueries()
            await new Promise<void>((done) => (release = done))
            return data
        })
        fireEvent.click(screen.getByRole("button", { name: /Encerrar/ }))
        const dialog = await screen.findByRole("dialog", { name: "Encerrar a partida" })
        fireEvent.click(await within(dialog).findByRole("button", { name: "Encerrar partida" }))
        expect(await screen.findByText(/encerrada em/)).toBeTruthy()
        await act(async () => release())
        expect(await screen.findByRole("link", { name: /Revisar a sessão/, hidden: true })).toBeTruthy()
    })
})

describe("na mesa", () => {
    const current = `${path}/p1/current`
    const posts = (url: string) => http.post.mock.calls.filter(([to]) => to === url)
    const press = (region: HTMLElement) => within(region).getByRole<HTMLButtonElement>("button", { name: /Pôr em jogo|Retomar cena/ })

    /** O aviso da ativação, com o texto dado. */
    const refusal = async (region: HTMLElement, text: string | RegExp) => within((await within(region).findByText(text)).closest<HTMLElement>("[role=alert]")!)
    const retry = (region: HTMLElement) => within(region).queryByRole("button", { name: "Tentar de novo" })

    it("um toque põe a cena e o mapa em jogo, sem diálogo e sem outro passo", async () => {
        await openShield()
        const portao = await openScene("Portão")
        expect(within(portao).getByText("A mesa mostra “Vila”.")).toBeTruthy()
        fireEvent.click(press(portao))
        expect(screen.queryByRole("alertdialog")).toBeNull()
        expect(await within(portao).findByText("Em jogo")).toBeTruthy()
        expect(await within(portao).findByText("Os jogadores estão vendo “Portão da cripta”.")).toBeTruthy()
        expect(posts(current)).toEqual([[current, { sceneId: P("Portão"), sceneRevision: null, activate: { scene: { id: "cena1", revision: 2 }, tableVersion: 5, tableSelection: 7 } }, { headers: { "X-Operation": expect.any(String), "If-Match": "0" } }]])
        // Fora da fila: um pedido que troca o mapa nunca é reenviado depois.
        expect(http.request).not.toHaveBeenCalled()
        expect(within(portao).queryByRole("button", { name: /Publicar|Mostrar este mapa/ })).toBeNull()
        await waitFor(() => expect(within(portao).getByRole("status")).toHaveFocus())
    })

    it("um toque duplo faz um pedido só", async () => {
        let release = () => {}
        const server = http.post.getMockImplementation()!
        http.post.mockImplementationOnce(async (...request) => {
            await new Promise<void>((done) => (release = done))
            return server(...request)
        })
        await openShield()
        const portao = await openScene("Portão")
        const button = press(portao)
        fireEvent.click(button)
        fireEvent.click(button)
        expect(await within(portao).findByText("Levando “Portão da cripta” para a mesa…")).toBeTruthy()
        expect(button.disabled).toBe(true)
        await act(async () => release())
        expect(await within(portao).findByText("Em jogo")).toBeTruthy()
        expect(posts(current)).toHaveLength(1)
    })

    it("retomar uma cena adiada também leva o mapa dela", async () => {
        change({ scenes: { [P("Portão")]: { mark: "postponed", at, revision: 3 } } })
        await openShield()
        const portao = await openScene("Portão")
        fireEvent.click(within(portao).getByRole("button", { name: "Retomar cena" }))
        await waitFor(() => expect(posts(current)[0]?.[1]).toMatchObject({ sceneRevision: 3, activate: { tableVersion: 5 } }))
    })

    it("mapa “Só mestre” pergunta antes, e voltar não muda nada", async () => {
        table.library = library(gate({ exposure: "master" }), vila())
        await openShield()
        const portao = await openScene("Portão")
        fireEvent.click(press(portao))
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Voltar" }))
        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
        expect(http.post.mock.calls.map(([url]) => url)).toEqual([expect.stringMatching(/\/scenes\/dismiss$/)])
        fireEvent.click(press(portao))
        const dialog = within(await screen.findByRole("alertdialog"))
        fireEvent.click(dialog.getByRole("checkbox", { name: /mesmo assim/ }))
        fireEvent.click(dialog.getByRole("button", { name: "Ativar cena" }))
        await waitFor(() => expect(posts(current)[0]?.[1]).toMatchObject({ activate: { tableVersion: 5, confirmed: true, publication: "cena1:v-cena1:master" } }))
    })

    it("mapa que não está pronto explica o motivo, e a cena pode ser conduzida sem ele", async () => {
        table.library = library(gate({ state: "pending", missing: [{ reason: "grid", sceneId: "cena1" }] }), vila())
        await openShield()
        const portao = await openScene("Portão")
        expect(within(portao).getByText(/a grade do mapa ainda não foi calibrada/i)).toBeTruthy()
        expect(within(portao).queryByRole("button", { name: /Pôr em jogo/ })).toBeNull()
        fireEvent.click(within(portao).getByRole("button", { name: "Resolver em Cenas" }))
        expect(openScenes).toHaveBeenCalledOnce()
        fireEvent.click(within(portao).getByRole("button", { name: "Conduzir sem trocar o mapa" }))
        expect(await within(portao).findByText("Em jogo")).toBeTruthy()
        expect(http.post).not.toHaveBeenCalled()
        await waitFor(() => expect(sent("/p1/current")[0]?.data).toEqual({ sceneId: P("Portão"), sceneRevision: null }))
    })

    it("mapa excluído não se confunde com cena sem mapa", async () => {
        play.script.scenes[0] = { ...play.script.scenes[0]!, sceneId: null, link: "lost" }
        await openShield()
        const portao = await openScene("Portão")
        expect(within(portao).getByText("O mapa ligado a esta cena foi excluído.")).toBeTruthy()
        fireEvent.click(within(portao).getByRole("button", { name: /Ligar mapa/ }))
        expect(openScript).toHaveBeenCalledWith(S)
    })

    it("com a mesa em outro mapa, avisa e oferece mostrar o desta cena", async () => {
        change({ current: { sceneId: P("Portão"), revision: 1 } as PlayState["current"] })
        await openShield()
        const portao = await openScene("Portão")
        expect(within(portao).getByText("A mesa mostra “Vila”.")).toBeTruthy()
        fireEvent.click(within(portao).getByRole("button", { name: /Mostrar este mapa/ }))
        await waitFor(() => expect(posts("/campaigns/c1/scenes/cena1/activate")[0]?.[2]).toMatchObject({ headers: { "If-Match": 2, "X-Table-Version": 5, "X-Table-Selection": 7 } }))
        expect(posts(current)).toHaveLength(0)
    })

    it("a recusa mostra o motivo e não põe a cena em jogo", async () => {
        http.post.mockRejectedValueOnce(failure(409, "A mesa mudou em outra janela.", "TABLE_CHANGED"))
        await openShield()
        const portao = await openScene("Portão")
        fireEvent.click(press(portao))
        const alert = await refusal(portao, "A mesa mudou em outra janela.")
        expect(within(portao).queryByText("Em jogo")).toBeNull()
        fireEvent.click(alert.getByRole("button", { name: "Tentar de novo" }))
        expect(await within(portao).findByText("Em jogo")).toBeTruthy()
        const [first, second] = posts(current).map(([, , config]) => config.headers["X-Operation"])
        expect(second).not.toBe(first)
        expect(retry(portao)).toBeNull()
    })

    it("sem resposta, confere a mesa antes de falar em erro", async () => {
        const server = http.post.getMockImplementation()!
        http.post.mockImplementationOnce(async (...request) => {
            await server(...request)
            throw offline()
        })
        await openShield()
        const portao = await openScene("Portão")
        fireEvent.click(press(portao))
        expect(await within(portao).findByText("Em jogo")).toBeTruthy()
        expect(retry(portao)).toBeNull()
        expect(posts(current)).toHaveLength(1)
    })

    it("se o pedido não chegou, diz que nada mudou e repete com um pedido novo", async () => {
        http.post.mockRejectedValueOnce(offline())
        await openShield()
        const portao = await openScene("Portão")
        fireEvent.click(press(portao))
        const alert = await refusal(portao, /nada mudou/)
        fireEvent.click(alert.getByRole("button", { name: "Tentar de novo" }))
        expect(await within(portao).findByText("Em jogo")).toBeTruthy()
        // O primeiro foi cancelado no servidor: não pode ser reaproveitado, nem trocar a mesa se chegar depois.
        const [first, second] = posts(current).map(([, , config]) => config.headers["X-Operation"])
        expect(posts(settle).map(([, , config]) => config.headers["X-Operation"])).toEqual([first])
        expect(second).not.toBe(first)
    })

    it("sem saber o desfecho, não fala em falha nem deixa conduzir: confere, e o pedido que valeu aparece", async () => {
        let land = () => {}
        const server = http.post.getMockImplementation()!
        http.post
            .mockImplementationOnce(async (...request) => {
                land = () => void server(...request)
                throw offline()
            })
            .mockRejectedValueOnce(offline())
        await openShield()
        const portao = await openScene("Portão")
        fireEvent.click(press(portao))
        const alert = await refusal(portao, /ainda não dá para saber/)
        expect(within(portao).queryByText(/nada mudou/)).toBeNull()
        expect(retry(portao)).toBeNull()
        expect(within(portao).queryByRole("button", { name: "Conduzir sem trocar o mapa" })).toBeNull()
        expect(press(portao).disabled).toBe(true)
        // O pedido termina no servidor só agora.
        land()
        fireEvent.click(alert.getByRole("button", { name: "Conferir a mesa" }))
        expect(await within(portao).findByText("Em jogo")).toBeTruthy()
        expect(await within(portao).findByText("Os jogadores estão vendo “Portão da cripta”.")).toBeTruthy()
        expect(posts(current)).toHaveLength(1)
        expect(http.request).not.toHaveBeenCalled()
    })

    it("voltar à lista não solta a condução enquanto o pedido está a caminho ou sem desfecho", async () => {
        let fall = () => {}
        http.post.mockImplementationOnce(() => new Promise((_, reject) => (fall = () => reject(offline())))).mockRejectedValueOnce(offline())
        await openShield()
        const portao = await openScene("Portão")
        fireEvent.click(press(portao))
        fireEvent.click(within(portao).getByRole("button", { name: "Todas as cenas" }))
        // Ainda a caminho: uma cena sem mapa também espera.
        const altar = await openScene("Altar")
        expect(within(altar).getByText("Outro mapa está indo para a mesa. Espere terminar.")).toBeTruthy()
        expect(press(altar).disabled).toBe(true)
        fall()
        await refusal(altar, /ainda não dá para saber se “Portão da cripta” foi para a mesa/)
        expect(press(altar).disabled).toBe(true)
        fireEvent.click(press(altar))
        expect(within(altar).queryByRole("button", { name: "Conduzir sem trocar o mapa" })).toBeNull()
        // Nem a própria cena, reaberta, esquece.
        fireEvent.click(within(altar).getByRole("button", { name: "Todas as cenas" }))
        const again = await openScene("Portão")
        expect(press(again).disabled).toBe(true)
        expect(http.request).not.toHaveBeenCalled()
        // O pedido não valeu, e o servidor o cancelou: agora o mestre pode seguir.
        fireEvent.click(within(again).getByRole("button", { name: "Todas as cenas" }))
        const back = await openScene("Altar")
        fireEvent.click(within(back).getByRole("button", { name: "Conferir a mesa" }))
        await waitFor(() => expect(press(back).disabled).toBe(false))
        expect(table.toast.error).toHaveBeenLastCalledWith(expect.stringContaining("nada mudou"))
        expect(new Set([...posts(current), ...posts(settle)].map(([, , { headers }]) => headers["X-Operation"])).size).toBe(1)
        fireEvent.click(press(back))
        expect(await within(back).findByText("Em jogo")).toBeTruthy()
        expect(posts(current)).toHaveLength(1)
    })

    it("conferir em Cenas um pedido do Escudo não o repete de lá: a biblioteca só troca o mapa", async () => {
        change({ scenes: { [P("Portão")]: { mark: "done", at, revision: 1 } } })
        http.post.mockRejectedValueOnce(offline()).mockRejectedValueOnce(offline())
        await openShield(<Shelf />)
        const portao = await openScene("Portão")
        fireEvent.click(within(portao).getByRole("button", { name: "Retomar cena" }))
        await refusal(portao, /ainda não dá para saber/)
        fireEvent.click(screen.getByRole("button", { name: "Abrir biblioteca" }))
        const shelf = within(screen.getByRole("region", { name: "Biblioteca" }))
        fireEvent.click(await shelf.findByRole("button", { name: "Conferir a mesa" }))
        await waitFor(() => expect(table.toast.error).toHaveBeenLastCalledWith(expect.stringContaining("nada mudou. Tente de novo pelo Escudo.")))
        expect(posts(settle)).toHaveLength(2)
        expect(shelf.queryByRole("alert")).toBeNull()
        expect(shelf.queryByRole("button", { name: "Tentar de novo" })).toBeNull()
        // O que a biblioteca oferece é só o mapa: a partida e a marca da cena ficam como estavam.
        fireEvent.click(shelf.getByRole("button", { name: "Ativar cena" }))
        await waitFor(() => expect(posts("/campaigns/c1/scenes/cena1/activate")).toHaveLength(1))
        expect(posts(current)).toHaveLength(1)
        expect(play.state).toMatchObject({ current: { sceneId: null }, scenes: { [P("Portão")]: { mark: "done" } } })
        // No Escudo, a ação continua à mão.
        await waitFor(() => expect(within(portao).getByRole<HTMLButtonElement>("button", { name: "Retomar cena" }).disabled).toBe(false))
    })

    it("uma condução recusada antes também espera o desfecho para ser reaplicada", async () => {
        http.request.mockRejectedValueOnce(failure(409, "Isto mudou em outra janela.", "REVISION_CONFLICT"))
        await openShield()
        fireEvent.click(press(await openScene("Altar")))
        const again = () => screen.queryByRole("button", { name: "Aplicar mesmo assim" })
        await waitFor(() => expect(again()).toBeTruthy())
        fireEvent.click(screen.getByRole("button", { name: "Todas as cenas" }))
        const portao = await openScene("Portão")
        http.post.mockRejectedValueOnce(offline()).mockRejectedValueOnce(offline())
        fireEvent.click(press(portao))
        await within(portao).findByRole("button", { name: "Conferir a mesa" })
        expect(again()).toBeNull()
        fireEvent.click(within(portao).getByRole("button", { name: "Conferir a mesa" }))
        await waitFor(() => expect(again()).toBeTruthy())
        expect(http.request).toHaveBeenCalledOnce()
    })

    it("com a janela fechada, o aviso ainda confere o pedido sem desfecho", async () => {
        let fall = () => {}
        http.post.mockImplementationOnce(() => new Promise((_, reject) => (fall = () => reject(offline())))).mockRejectedValueOnce(offline())
        const view = await openShield()
        fireEvent.click(press(await openScene("Portão")))
        view.unmount()
        fall()
        await waitFor(() => expect(table.toast.error).toHaveBeenCalledWith(expect.stringContaining("ainda não dá para saber"), expect.objectContaining({ action: expect.objectContaining({ label: "Conferir a mesa" }) })))
        const [, { action }] = table.toast.error.mock.calls.at(-1) as unknown as [string, { action: { onClick: () => void } }]
        action.onClick()
        await waitFor(() => expect(table.toast.error).toHaveBeenLastCalledWith(expect.stringContaining("nada mudou")))
        expect(posts(settle)).toHaveLength(2)
    })

    it("sem conexão com a mesa, não troca o mapa: só conduz a cena", async () => {
        table.paused = true
        await openShield(undefined, true)
        const portao = await openScene("Portão")
        expect(press(portao).disabled).toBe(true)
        fireEvent.click(within(portao).getByRole("button", { name: "Conduzir sem trocar o mapa" }))
        expect(await within(portao).findByText("Em jogo")).toBeTruthy()
        expect(http.post).not.toHaveBeenCalled()
    })

    it("o combate abre a janela dele, sem começar", async () => {
        const fight = vi.fn()
        const stop = onOpenCombat("c1", fight)
        await openShield()
        const portao = await openScene("Portão")
        fireEvent.click(within(portao).getByRole("button", { name: /Abrir combate/ }))
        expect(fight).toHaveBeenCalledOnce()
        stop()
        fireEvent.click(within(portao).getByRole("button", { name: /Abrir combate/ }))
        expect(table.toast.info).toHaveBeenCalled()
        expect(http.request).not.toHaveBeenCalled()
    })
})

describe("combate já aberto", () => {
    it("o pedido traz a janela de volta à frente, mesmo minimizada", async () => {
        const dice = { enabled: true, to: { visibility: "public" }, destination: { suffix: "" }, sheet: vi.fn() } as unknown as TableDice
        await openShield(
            <DiceContext.Provider value={dice}>
                <CombatProvider campaign={campaign}>{null}</CombatProvider>
            </DiceContext.Provider>,
        )
        const portao = await openScene("Portão")
        const combat = () => screen.getByText("Sem combate ativo").closest<HTMLElement>("[data-window-group]")!
        const shield = portao.closest<HTMLElement>("[data-window-group]")!
        const abrir = () => fireEvent.click(within(portao).getByRole("button", { name: /Abrir combate/ }))
        abrir()
        await waitFor(() => expect(combat().className).toContain("z-[48]"))
        fireEvent.click(within(combat()).getByRole("button", { name: /Minimizar/ }))
        expect(combat().hidden).toBe(true)
        abrir()
        expect(combat().hidden).toBe(false)
        expect(combat().className).toContain("z-[48]")
        // Aberta, mas atrás do escudo: o pedido também a traz.
        fireEvent.pointerDown(portao)
        expect(shield.className).toContain("z-[48]")
        abrir()
        expect(combat().className).toContain("z-[48]")
        expect(shield.className).not.toContain("z-[48]")
        expect(table.save).not.toHaveBeenCalled()
    })
})

describe("combate atrás da Preparação", () => {
    it("o pedido põe o Combate à frente das outras janelas do grupo dele, até outra ser clicada", async () => {
        const dice = { enabled: true, to: { visibility: "public" }, destination: { suffix: "" }, sheet: vi.fn() } as unknown as TableDice
        const Desk = () => {
            const [preparing, prepare] = useState(false)
            return (
                <>
                    <DiceContext.Provider value={dice}>
                        <CombatProvider campaign={campaign}>{null}</CombatProvider>
                    </DiceContext.Provider>
                    <button onClick={() => prepare(true)}>Preparar</button>
                    {preparing && (
                        <PreparationWindow title="Preparação" close={() => prepare(false)}>
                            <p>Linha do tempo</p>
                        </PreparationWindow>
                    )}
                </>
            )
        }
        await openShield(<Desk />)
        const portao = await openScene("Portão")
        const rootOf = (text: string) => screen.getByText(text).closest<HTMLElement>("[data-window-group]")!
        const combat = () => rootOf("Sem combate ativo")
        const level = (root: HTMLElement) => Number(/z-\[(\d+)\]/.exec(root.className)![1])
        const abrir = () => fireEvent.click(within(portao).getByRole("button", { name: /Abrir combate/ }))
        abrir()
        await waitFor(() => expect(level(combat())).toBe(48))
        fireEvent.click(within(combat()).getByRole("button", { name: /Minimizar/ }))
        // A Preparação abre depois: no DOM, vem por cima do Combate.
        fireEvent.click(screen.getByRole("button", { name: "Preparar" }))
        const preparation = rootOf("Linha do tempo")
        expect(combat().compareDocumentPosition(preparation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        fireEvent.pointerDown(portao)
        abrir()
        expect(combat().hidden).toBe(false)
        const shield = portao.closest<HTMLElement>("[data-window-group]")!
        expect(level(combat())).toBe(48)
        expect(level(preparation)).toBe(47)
        expect(level(shield)).toBe(46)
        // Trazer o escudo e pedir de novo, com o Combate aberto atrás dos dois, dá no mesmo.
        fireEvent.pointerDown(portao)
        expect([level(shield), level(combat()), level(preparation)]).toEqual([48, 47, 46])
        abrir()
        expect([level(combat()), level(preparation), level(shield)]).toEqual([48, 47, 46])
        // Clicar na Preparação a devolve para cima, sem tirar o Combate do lugar no grupo.
        fireEvent.pointerDown(preparation.querySelector("p")!)
        expect([level(preparation), level(combat()), level(shield)]).toEqual([48, 48, 47])
        abrir()
        expect(level(preparation)).toBe(47)
        // Fechado o Combate, a pilha volta ao normal.
        fireEvent.click(within(combat()).getByRole("button", { name: /Fechar/ }))
        await waitFor(() => expect(level(preparation)).toBe(48))
        expect(level(shield)).toBe(47)
    })
})

describe("duas abas", () => {
    const note = { id: "n1", kind: "fact" as const, text: "Vela fugiu.", sceneId: P("Altar"), at, revision: 1 }

    it("excluir vale para o registro que o mestre viu ao abrir a pergunta", async () => {
        change({ notes: [note] })
        await openShield()
        tab("Registro")
        fireEvent.click(await screen.findByRole("button", { name: /Excluir registro/ }))
        const dialog = await screen.findByRole("alertdialog")
        await elsewhere({ notes: [{ ...note, text: "Vela morreu.", revision: 2 }] })
        expect(await screen.findByText("Vela morreu.")).toBeTruthy()
        http.request.mockRejectedValueOnce(failure(409, "Isto mudou em outra janela.", "REVISION_CONFLICT"))
        fireEvent.click(within(dialog).getByRole("button", { name: "Excluir" }))
        expect(within(await screen.findByRole("alert")).getByText("Isto mudou em outra janela.")).toBeTruthy()
        expect(sent("/p1/notes/n1")).toEqual([expect.objectContaining({ method: "DELETE", headers: expect.objectContaining({ "If-Match": "1" }) })])
        expect(screen.getByText("Vela morreu.")).toBeTruthy()
    })

    it("o registro excluído em outra aba não leva a correção: ela vira um novo", async () => {
        change({ notes: [note] })
        await openShield()
        tab("Registro")
        fireEvent.click(await screen.findByRole("button", { name: /Editar registro/ }))
        fireEvent.change(screen.getAllByLabelText("Texto do registro")[0]!, { target: { value: "Vela fugiu ferida." } })
        // A correção também sobrevive a mudar de aba.
        tab("Cenas")
        await elsewhere({ notes: [] })
        tab("Registro")
        expect(await screen.findByText(/excluído em outra janela/)).toBeTruthy()
        expect(screen.getAllByLabelText<HTMLTextAreaElement>("Texto do registro")[0]!.value).toBe("Vela fugiu ferida.")
        fireEvent.click(screen.getByRole("button", { name: "Guardar como novo registro" }))
        await waitFor(() => expect(sent("/p1/notes")).toHaveLength(1))
        expect(sent("/p1/notes")[0].data).toMatchObject({ kind: "fact", text: "Vela fugiu ferida.", sceneId: P("Altar") })
        expect(sent("/p1/notes")[0].data.id).not.toBe("n1")
        expect(await screen.findByTestId("shield-note")).toBeTruthy()
        expect(screen.queryByText(/excluído em outra janela/)).toBeNull()
    })

    it("a exclusão remota com o editor aberto na tela mantém o texto", async () => {
        change({ notes: [note] })
        await openShield()
        tab("Registro")
        fireEvent.click(await screen.findByRole("button", { name: /Editar registro/ }))
        const field = screen.getAllByLabelText<HTMLTextAreaElement>("Texto do registro")[0]!
        fireEvent.change(field, { target: { value: "Pela metade" } })
        await elsewhere({ notes: [] })
        expect(await screen.findByText(/excluído em outra janela/)).toBeTruthy()
        expect(screen.getAllByLabelText("Texto do registro")[0]).toBe(field)
        expect(field.value).toBe("Pela metade")
        fireEvent.click(screen.getByRole("button", { name: "Descartar" }))
        expect(await screen.findByText(/Nada registrado ainda/)).toBeTruthy()
        expect(http.request).not.toHaveBeenCalled()
    })

    it("uma resposta atrasada não desfaz o que uma leitura mais nova trouxe", async () => {
        await openShield()
        const altar = await openScene("Altar")
        let release = () => {}
        http.request.mockImplementationOnce((request) => {
            const late = ok(answer(request))
            return new Promise((resolve) => (release = () => resolve(late)))
        })
        fireEvent.click(within(altar).getByRole("button", { name: "Adiar" }))
        await waitFor(() => expect(http.request).toHaveBeenCalledOnce())
        await elsewhere({ clues: { [P("anel")]: { found: true, sceneId: null, at, revision: 1 } } })
        const clue = () => within(altar).getByLabelText<HTMLInputElement>("O grupo descobriu").checked
        await waitFor(() => expect(clue()).toBe(true))
        await act(async () => release())
        await waitFor(() => expect(sessionStorage.getItem("campaigns:play-queue:u-ana:c1")).toBeNull())
        expect(clue()).toBe(true)
        expect(within(altar).getByText("Adiada")).toBeTruthy()
    })
})

describe("reconectar", () => {
    it("sem conexão guarda a ordem, sobrevive a recarregar e reenvia com o mesmo identificador", async () => {
        http.request.mockRejectedValue(offline())
        const view = await openShield()
        const altar = await openScene("Altar")
        fireEvent.click(within(altar).getByRole("button", { name: /Pôr em jogo/ }))
        fireEvent.click(within(altar).getByRole("button", { name: "Concluir" }))
        expect(await screen.findByText(/Aguardando conexão: 2 alterações/)).toBeTruthy()
        expect(within(altar).getByText("Concluída")).toBeTruthy()
        const first = http.request.mock.calls[0]![0].headers["X-Operation"]
        view.unmount()
        cleanup()

        http.request.mockClear()
        http.request.mockImplementation(async (request) => ok(answer(request)))
        mount()
        // A mesma janela, aba e cena de antes.
        expect(await screen.findByRole("region", { name: "Altar" })).toBeTruthy()
        await waitFor(() => expect(http.request).toHaveBeenCalledTimes(2))
        expect(http.request.mock.calls.map(([{ url }]) => url)).toEqual([`${path}/p1/current`, `${path}/p1/scenes/${P("Altar")}`])
        expect(http.request.mock.calls[0]![0].headers["X-Operation"]).toBe(first)
        await waitFor(() => expect(sessionStorage.getItem("campaigns:play-queue:u-ana:c1")).toBeNull())
    })

    it("uma edição em conflito não se perde: o mestre escolhe aplicar sobre o texto novo", async () => {
        const note = { id: "n1", kind: "fact" as const, text: "Vela fugiu.", sceneId: null, at, revision: 1 }
        change({ notes: [note] })
        await openShield()
        tab("Registro")
        fireEvent.click(await screen.findByRole("button", { name: /Editar registro/ }))
        change({ notes: [{ ...note, text: "Vela morreu.", revision: 2 }] })
        http.request.mockRejectedValueOnce(failure(409, "Isto mudou em outra janela.", "REVISION_CONFLICT"))
        const edit = screen.getAllByLabelText<HTMLTextAreaElement>("Texto do registro")[0]!
        fireEvent.change(edit, { target: { value: "Vela fugiu ferida." } })
        fireEvent.click(screen.getByRole("button", { name: "Salvar" }))
        const refused = await screen.findByRole("alert")
        expect(within(refused).getByText(/Vela fugiu ferida\./)).toBeTruthy()
        expect(await screen.findByText("Vela morreu.")).toBeTruthy()
        fireEvent.click(within(refused).getByRole("button", { name: "Aplicar mesmo assim" }))
        await waitFor(() => expect(sent("/p1/notes/n1")).toHaveLength(2))
        expect(sent("/p1/notes/n1")[1]).toMatchObject({ method: "PATCH", data: { text: "Vela fugiu ferida." }, headers: { "If-Match": "2" } })
    })

    it("fechar o escudo guarda o rascunho e o lugar", async () => {
        await openShield()
        fireEvent.click(screen.getByRole("button", { name: /Registrar fato/ }))
        fireEvent.change(screen.getByLabelText("Texto do registro"), { target: { value: "Pela metade" } })
        await openScene("Fuga")
        fireEvent.click(screen.getByRole("button", { name: /Fechar/ }))
        await waitFor(() => expect(screen.queryByRole("tab", { name: /Cenas/ })).toBeNull())
        fireEvent.click(screen.getByRole("button", { name: /Escudo/ }))
        expect(await screen.findByRole("region", { name: "Fuga" })).toBeTruthy()
        expect(screen.getByLabelText<HTMLTextAreaElement>("Texto do registro").value).toBe("Pela metade")
    })
})

describe("coleta", () => {
    it("abrir o Escudo conta uma vez por visita", async () => {
        const { visit } = visiting()
        renderWithQueryClient(
            <PreparationVisitContext.Provider value={visit}>
                <ShieldButton campaign={campaign} paused={false} openScript={openScript} openScenes={openScenes} />
            </PreparationVisitContext.Provider>,
        )
        expect(trackCampaignAction).not.toHaveBeenCalled()
        const toggle = () => fireEvent.click(screen.getByRole("button", { name: /Escudo/ }))
        toggle()
        await screen.findByRole("tab", { name: /Cenas/ })
        expect(vi.mocked(trackCampaignAction).mock.calls).toEqual([["preparacao_escudo_aberto"]])
    })
})
