/** @vitest-environment happy-dom */
import { useEffect, useMemo, useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { toast } from "sonner"
import { renderWithQueryClient } from "../../test-utils"
import { flowState } from "../../../helpers/xyflow"
import { add, childrenOf, node, P, plan } from "../../../backend/campaigns/plan/build"
import { noDivergences } from "../plan/divergences"
import { routesDto } from "../routes/build"
import type { ChapterDto, ChapterPartDto, ChapterRunDto, ChaptersDto } from "@/features/campaigns/chapters/dto"
import type { ChapterCommand } from "@/features/campaigns/chapters/schema"
import { emptyPart, type PartContent } from "@/features/campaigns/chapters/types"
import { applyPlan } from "@/features/campaigns/plan/commands"
import { planIssues } from "@/features/campaigns/plan/reachability"
import type { PlanBlock, PlanCommand } from "@/features/campaigns/plan/schema"
import type { CampaignPlanDto, PlanContent } from "@/features/campaigns/plan/types"
import type { Segment } from "@/features/campaigns/structure/types"
import type { Campaign } from "@/features/campaigns/types"
import { parsePreparation, type PreparationLocation } from "@/features/campaigns/world/links"
import { locatePlace, placeKey } from "@/features/campaigns/coherence/places"
import { PlaceButton } from "@/features/campaigns/components/preparation/coherence/coherence-ui"
import { movePreparation, PreparationNavigationProvider } from "@/features/campaigns/components/preparation/preparation-navigation"
import { TimelineView } from "@/features/campaigns/components/preparation/timeline/TimelineView"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
vi.mock("@xyflow/react", async () => (await import("../../../helpers/xyflow")).xyflowMock())

const E = (n: number) => n.toString(16).padStart(24, "0")
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const conflict = () => Object.assign(new Error("O plano mudou."), { isAxiosError: true, response: { status: 409, data: { success: false, error: "O plano mudou.", code: "REVISION_CONFLICT" } } })
const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign

const said = (text: string, origin: Segment["origin"] = "ai"): Segment => ({ id: P(`seg-${text}`), text, origin, sources: [], notes: [] }) as unknown as Segment
const part = (name: string, kind: ChapterPartDto["kind"], section: ChapterPartDto["section"], content: Partial<PartContent> = {}, over: Partial<ChapterPartDto> = {}): ChapterPartDto => ({
    id: kind === "npc" ? E(50) : P(name),
    kind,
    section,
    status: "pending",
    locked: false,
    news: false,
    target: "new",
    options: [],
    alerts: [],
    place: "new",
    content: { ...emptyPart(name), segments: [said(`Texto de ${name}.`)], ...content },
    original: null,
    update: null,
    takes: false,
    entryId: null,
    ...over,
})
const run = (over: Partial<ChapterRunDto> = {}): ChapterRunDto => ({
    chapterId: P("Cripta"),
    revision: 3,
    state: "ready",
    failure: null,
    progress: { stage: "sessions", done: 1, total: 1 },
    batch: P("lote"),
    waiting: [],
    alone: [],
    redoing: null,
    cost: { calls: 0, usd: null } as ChapterRunDto["cost"],
    round: { calls: 0, usd: null, stages: {} } as unknown as ChapterRunDto["round"],
    startedAt: "2026-12-20T10:00:00Z",
    finishedAt: "2026-12-20T10:05:00Z",
    appliedAt: null,
    ...over,
})

let server: CampaignPlanDto
let list: ChaptersDto
let detail: ChapterDto
let location: PreparationLocation
let rejects: Error[]
const calls = (end: string) => http.post.mock.calls.filter(([url]) => (url as string).endsWith(end)).map(([, body, config]) => ({ body, seen: (config as { headers?: Record<string, string> } | undefined)?.headers?.["If-Match"] }))
const commands = () => calls(`/chapters/${P("Cripta")}/commands`).map((call) => call.body as ChapterCommand)
const serve = (content: PlanContent) => (server = { ...server, ...content, revision: server.revision + 1, issues: planIssues(content) })
const setRun = (next: ChapterRunDto) => {
    list = { ...list, runs: [next] }
    detail = { ...detail, run: next }
}

const block = (name: string, section: PlanBlock["section"], text = ""): PlanBlock => ({ id: P(name), section, title: name, text, entryId: null, ways: [], requires: [] })
const covers = (...names: string[]) => ({ minutes: 60 * names.length, size: "medium" as const, covers: names.map((name) => ({ id: P(name), minutes: 60 })) })
/** O mesmo capítulo depois de aplicado. */
const grown = () =>
    plan(
        add("Vila", "chapter", null, { entryId: E(9) }),
        add("Cripta", "chapter", null, { brief: [block("Porta selada", "situation", "Runas brilham."), block("Altar", "situation")] }),
        add("Descida", "session", "Cripta", { session: covers("Porta selada", "Selo rompido") }),
        add("Ritual", "session", "Cripta", { session: covers("Altar") }),
        add("Selo rompido", "milestone", "Descida"),
        add("Torre", "chapter"),
    )

beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    flowState.transform = [0, 0, 1]
    rejects = []
    const content = plan(add("Vila", "chapter", null, { entryId: E(9) }), add("Cripta", "chapter"), add("Torre", "chapter"))
    server = { ...content, campaignId: "c1", revision: 4, canEdit: true, originalVersion: 1, facts: [{ entryId: E(9), kind: "event", title: "A chegada", excerpt: "", label: "", refs: [], masterOnly: false }], entries: [], scenes: [], images: [], issues: planIssues(content) }
    list = { campaignId: "c1", canEdit: true, ai: { available: true, reason: null }, pacing: null, planned: null, recent: { minutes: 220, sessions: 3 }, party: null, planning: { format: "campaign", defaults: { sessions: null, minutes: null, players: null, level: null, experience: null } }, runs: [] }
    const door = part("Porta selada", "block", "situation", { ways: [{ ...said("Decifrar as runas."), entry: null }] as unknown as PartContent["ways"] })
    detail = {
        campaignId: "c1",
        canEdit: true,
        planRevision: 4,
        planning: { format: "campaign", defaults: { sessions: null, minutes: null, players: null, level: null, experience: null } },
        oneShot: null,
        ends: { first: false, last: false },
        title: "Cripta",
        run: run(),
        config: { minutes: 180, pace: "normal", freedom: "balanced", scopes: [], guidance: "" },
        gaps: [],
        trimmed: 0,
        parts: [door, part("Altar", "block", "situation"), part("Selo rompido", "milestone", null, { parent: door.id }), part("O morto sabe", "block", "revelation", {}, { alerts: ["single"] }), part("Irmã Vela", "npc", null)],
        units: ["Porta selada", "Selo rompido", "Altar"].map((name) => ({ id: P(name), title: name, minutes: 60, stop: 1, requires: [] })),
        options: [
            {
                id: P("op3"),
                origin: "suggested",
                sessions: [
                    { id: P("Descida"), title: "Descida", summary: "", covers: [P("Porta selada"), P("Selo rompido")] },
                    { id: P("Ritual"), title: "Ritual", summary: "", covers: [P("Altar")] },
                ],
            },
            { id: P("op4"), origin: "suggested", sessions: [{ id: P("Tudo"), title: "Tudo", summary: "", covers: [P("Porta selada"), P("Selo rompido"), P("Altar")] }] },
        ],
        chosen: P("op3"),
        estimates: { [P("Descida")]: covers("Porta selada", "Selo rompido"), [P("Ritual")]: covers("Altar") },
        preview: { changes: [`sheet:${E(50)}`, `add:${P("Porta selada")}`, `add:${P("Altar")}`, `session:${P("Descida")}`, `session:${P("Ritual")}`], counts: { sheets: 1, added: 2, updated: 0, sessions: 2 }, blocked: [], tied: [], scripted: [] },
        impacts: [{ chapterId: P("Torre"), title: "Torre", prepared: false, reasons: ["Exige algo daqui"], entries: [] }],
        records: [],
        sources: { titles: {}, labels: {} },
    }
    http.get.mockImplementation(async (url: string) => {
        if (url === "/campaigns/c1/plan") return ok(server)
        if (url === "/campaigns/c1/divergences") return ok(noDivergences())
        if (url.includes("/session-routes/")) return ok(routesDto({ script: { scenes: [], blocks: [] } }))
        if (url === "/campaigns/c1/chapters") return ok(list)
        if (url === `/campaigns/c1/chapters/${P("Cripta")}`) return ok(detail)
        return ok({ items: [], more: false })
    })
    http.post.mockImplementation(async (url: string, body: unknown) => {
        if (url.endsWith("/estimate")) return ok({ chapters: (body as { chapters: { id: string }[] }).chapters.map(({ id }) => ({ id, scopes: [], calls: 6, usd: 0.12, warning: null })), calls: 6, usd: 0.12 })
        const error = rejects.shift()
        if (error) throw error
        if (url === "/campaigns/c1/plan/commands") {
            serve(applyPlan(server, (body as { commands: PlanCommand[] }).commands))
            return ok({ ...server, savedRevision: server.revision })
        }
        if (url.endsWith("/start")) {
            setRun(run({ state: "running", revision: 1, finishedAt: null, progress: { stage: "situations", done: 0, total: 1 } }))
            return ok(list)
        }
        if (url.endsWith("/apply")) {
            serve(grown())
            setRun(run({ revision: 4, appliedAt: "2026-12-20T11:00:00Z" }))
            detail = { ...detail, preview: { ...detail.preview, changes: [] } }
        }
        return ok(detail)
    })
})

function Screen({ start }: { start: string }) {
    const [now, setNow] = useState(() => parsePreparation(new URLSearchParams(start)))
    useEffect(() => void (location = now), [now])
    const navigation = useMemo(() => ({ location: now, go: (next: Partial<PreparationLocation>) => setNow((before) => ({ ...before, ...next })), windowed: false }), [now])
    return <TimelineView campaign={campaign} navigation={navigation} active />
}
const open = async (start = "visao=lista") => {
    renderWithQueryClient(<Screen start={start} />)
    await screen.findByRole("button", { name: "Preparar capítulos" })
}
const review = async (tab = "") => {
    setRun(detail.run)
    renderWithQueryClient(<Screen start={`area=linha-do-tempo&visao=lista&preparo=${P("Cripta")}${tab && `&aba=${tab}`}`} />)
    await screen.findByRole("heading", { name: "Cripta" })
}
const row = (name: string) => document.querySelector<HTMLElement>(`[data-plan-row="${P(name)}"]`)!
const fromMenu = async (name: string, action: RegExp) => {
    fireEvent.click(screen.getByRole("button", { name: `Ações de ${name}` }))
    fireEvent.click(await screen.findByRole("menuitem", { name: action }))
}

describe("Preparar capítulos — pedir", () => {
    it("pelo menu: escolhe a duração das últimas sessões, vê o custo e começa", async () => {
        await open()
        await fromMenu("Cripta", /Preparar capítulo/)
        const dialog = await screen.findByTestId("chapter-setup")
        expect(within(dialog).getByText(/Suas últimas sessões duraram cerca de 3h40/)).toBeTruthy()
        await within(dialog).findByText(/Cerca de 6 pedidos à IA/)
        fireEvent.click(within(dialog).getByRole("button", { name: "Usar 3h40" }))
        fireEvent.change(within(dialog).getByLabelText(/Orientação/), { target: { value: "Mais investigação" } })
        fireEvent.click(within(dialog).getByRole("button", { name: "Preparar" }))
        await waitFor(() => expect(calls("/chapters/start")).toHaveLength(1))
        expect(calls("/chapters/start")[0]!.body).toEqual({ chapters: [{ id: P("Cripta"), revision: 0, scopes: null }], minutes: 220, pace: "normal", freedom: "balanced", guidance: "Mais investigação" })
        await waitFor(() => expect(screen.queryByTestId("chapter-setup")).toBeNull())
        expect(within(await screen.findByTestId("chapter-runs")).getByRole("button", { name: "Parar: Cripta" })).toBeTruthy()
    })

    it("o capítulo que já aconteceu não oferece a preparação", async () => {
        await open()
        fireEvent.click(screen.getByRole("button", { name: "Ações de Vila" }))
        await screen.findByRole("menuitem", { name: "Adicionar sessão" })
        expect(screen.queryByRole("menuitem", { name: /Preparar/ })).toBeNull()
    })

    it("desmarcado no diário, o capítulo volta a oferecer a preparação mesmo com a entrada ainda ligada", async () => {
        server = { ...server, facts: [] }
        await open()
        fireEvent.click(screen.getByRole("button", { name: "Ações de Vila" }))
        expect(await screen.findByRole("menuitem", { name: /Preparar/ })).toBeTruthy()
    })

    it("em lote: clicar marca o capítulo sem abri-lo, e o que já aconteceu é recusado", async () => {
        await open()
        fireEvent.click(screen.getByRole("button", { name: "Preparar capítulos" }))
        const bar = await screen.findByRole("region", { name: "Escolher capítulos para preparar" })
        expect(within(bar).getByRole("button", { name: "Continuar" })).toHaveProperty("disabled", true)
        fireEvent.click(row("Vila"))
        expect(toast.info).toHaveBeenCalledWith("“Vila” já aconteceu e não pode ser preparado.")
        fireEvent.click(row("Cripta"))
        fireEvent.click(row("Torre"))
        expect(row("Cripta").getAttribute("aria-pressed")).toBe("true")
        expect(location.item).toBeNull()
        expect(within(bar).getByText(/2 capítulos escolhidos/)).toBeTruthy()
        fireEvent.click(within(bar).getByRole("button", { name: "Continuar" }))
        expect(await screen.findByRole("dialog", { name: "Preparar 2 capítulos" })).toBeTruthy()
    })

    it.each(["mapa", "linha"])("no modo %s a escolha marca o capítulo", async (view) => {
        // O happy-dom não mede nada, e a linha só desenha o que cabe na largura.
        vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200)
        vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600)
        await open(`visao=${view}`)
        fireEvent.click(screen.getByRole("button", { name: "Preparar capítulos" }))
        const target = view === "mapa" ? document.querySelector(`[data-node-id="${P("Cripta")}"]`) : (document.querySelector(`[data-line-mark="${P("Cripta")}"]`) ?? document.querySelector(`[data-line-chapter="${P("Cripta")}"]`))
        fireEvent.click(target!)
        expect(await screen.findByText(/1 capítulo escolhido/)).toBeTruthy()
        expect(location.item).toBeNull()
    })
})

describe("Preparar capítulos — vindo da Coerência", () => {
    function Both() {
        const [now, setNow] = useState(() => parsePreparation(new URLSearchParams(`area=linha-do-tempo&visao=lista&preparo=${P("Cripta")}`)))
        const navigation = useMemo(() => ({ location: now, go: (next: Partial<PreparationLocation>) => setNow((before) => movePreparation(before, next)), windowed: false }), [now])
        const target = { kind: "node" as const, id: P("Torre") }
        const at = locatePlace({ targets: new Map(), knowledge: [], entries: new Map(), regions: new Map() }, target)!
        return (
            <PreparationNavigationProvider value={navigation}>
                <button onClick={() => navigation.go({ area: "coerencia" })}>Ir à coerência</button>
                <PlaceButton place={target} places={{ [placeKey(target)]: at }} label="Abrir trecho" name="Abrir trecho: Torre" />
                <TimelineView campaign={campaign} navigation={navigation} active={now.area === "linha-do-tempo"} />
            </PreparationNavigationProvider>
        )
    }

    it("“Abrir trecho” de um item do plano fecha a revisão que estava aberta e mostra o item", async () => {
        setRun(detail.run)
        renderWithQueryClient(<Both />)
        await screen.findByRole("heading", { name: "Cripta" })
        fireEvent.click(screen.getByRole("button", { name: "Ir à coerência" }))
        fireEvent.click(screen.getByRole("button", { name: /^Abrir trecho/ }))
        await waitFor(() => expect(row("Torre")).toBeTruthy())
        expect(row("Torre").getAttribute("aria-pressed") ?? row("Torre").getAttribute("aria-expanded")).toBe("true")
        expect(screen.queryByRole("article", { name: "Porta selada" })).toBeNull()
    })
})

describe("Preparar capítulos — andamento", () => {
    it("mostra por quem espera, para e tenta de novo só aquele capítulo", async () => {
        setRun(run({ state: "running", waiting: [P("Torre")], finishedAt: null }))
        await open()
        const runs = await screen.findByTestId("chapter-runs")
        expect(within(runs).getByText("Esperando “Torre”")).toBeTruthy()
        expect(within(row("Cripta")).getByText("Esperando a vez")).toBeTruthy()
        fireEvent.click(within(runs).getByRole("button", { name: "Parar: Cripta" }))
        await waitFor(() => expect(calls(`${P("Cripta")}/cancel`)).toHaveLength(1))
    })

    it("a falha aparece com o motivo, e tentar de novo leva a revisão vista", async () => {
        setRun(run({ state: "failed", failure: "O modelo não respondeu.", alone: [P("Torre")] }))
        await open()
        const runs = await screen.findByTestId("chapter-runs")
        expect(within(runs).getByText("O modelo não respondeu.")).toBeTruthy()
        fireEvent.click(within(runs).getByRole("button", { name: "Tentar de novo: Cripta" }))
        await waitFor(() => expect(calls(`${P("Cripta")}/retry`)[0]?.seen).toBe("3"))
    })

    it("pronto: abre a revisão no lugar da linha do tempo", async () => {
        setRun(run())
        await open()
        fireEvent.click(within(await screen.findByTestId("chapter-runs")).getByRole("button", { name: "Revisar" }))
        await screen.findByRole("heading", { name: "Cripta" })
        expect(location.prep).toBe(P("Cripta"))
        expect(screen.queryByTestId("chapter-runs")).toBeNull()
    })
})

describe("Preparar capítulos — revisão", () => {
    it("mostra a situação com as abordagens e o marco dela, e avisa a descoberta de um caminho só", async () => {
        await review()
        const door = screen.getByRole("article", { name: "Porta selada" })
        expect(within(door).getByText("Decifrar as runas.")).toBeTruthy()
        expect(within(door).getByRole("article", { name: "Marco: Selo rompido" })).toBeTruthy()
        expect(within(screen.getByRole("article", { name: "O morto sabe" })).getByText(/Só um caminho leva a esta descoberta/)).toBeTruthy()
    })

    it("o texto não salvo continua ao trocar de aba, e salvar envia só o que mudou", async () => {
        await review()
        fireEvent.click(screen.getByRole("button", { name: "Altar" }))
        fireEvent.click(within(await screen.findByTestId("part-panel")).getByRole("button", { name: "Editar" }))
        fireEvent.change(await screen.findByLabelText("Título"), { target: { value: "Altar negro" } })
        fireEvent.click(screen.getByRole("radio", { name: /^Impactos/ }))
        expect(await screen.findByText("Torre")).toBeTruthy()
        fireEvent.click(screen.getByRole("radio", { name: /^Situações/ }))
        fireEvent.click(screen.getByRole("button", { name: "Altar" }))
        expect((await screen.findByLabelText<HTMLInputElement>("Título")).value).toBe("Altar negro")
        fireEvent.click(screen.getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(commands()).toEqual([{ type: "edit", id: P("Altar"), changes: { title: "Altar negro" } }]))
        await waitFor(() => expect(screen.queryByText("Alterações não salvas")).toBeNull())
    })

    it("o conflito ao salvar mantém o texto do mestre", async () => {
        await review()
        fireEvent.click(screen.getByRole("button", { name: "Altar" }))
        fireEvent.click(within(await screen.findByTestId("part-panel")).getByRole("button", { name: "Editar" }))
        fireEvent.change(await screen.findByLabelText("Título"), { target: { value: "Altar negro" } })
        rejects = [conflict()]
        fireEvent.click(screen.getByRole("button", { name: "Salvar" }))
        await screen.findByText(/Isto mudou enquanto você escrevia/)
        expect(screen.getByLabelText<HTMLInputElement>("Título").value).toBe("Altar negro")
    })

    it("bloquear e recusar valem para uma parte só", async () => {
        await review("elenco")
        fireEvent.click(screen.getByRole("button", { name: "Irmã Vela" }))
        fireEvent.click(await screen.findByRole("button", { name: /^Bloquear/ }))
        await waitFor(() => expect(commands()).toEqual([{ type: "lock", id: E(50), locked: true }]))
        fireEvent.click(screen.getByRole("button", { name: "Recusar" }))
        await waitFor(() => expect(commands().at(-1)).toEqual({ type: "reject", ids: [E(50)] }))
    })
})

describe("Preparar capítulos — sessões", () => {
    it("compara as divisões, une, divide e move sem arrastar", async () => {
        await review("sessoes")
        const board = screen.getByRole("list", { name: "Sessões" })
        expect(within(board).getAllByRole("heading").map((title) => title.textContent)).toEqual(["Descida", "Ritual"])
        expect(within(board).getAllByText(/Cerca de/).map((text) => text.textContent)).toEqual(["Cerca de 2h para 3h", "Cerca de 1h para 3h"])
        fireEvent.click(within(board).getByRole("button", { name: "Unir “Descida” com “Ritual”" }))
        await waitFor(() => expect(commands()).toHaveLength(1))
        await screen.findByText("“Descida” agora inclui “Ritual”.")
        fireEvent.click(within(board).getByRole("button", { name: "Dividir aqui, antes de “Selo rompido”" }))
        await screen.findByText("“Descida” foi dividida em duas.")
        fireEvent.click(within(board).getByRole("button", { name: "Mover “Ritual” para antes" }))
        await waitFor(() => expect(commands()).toHaveLength(3))
        expect(commands()).toEqual([
            { type: "session-merge", id: P("Descida") },
            { type: "session-split", id: P("Descida"), at: 1 },
            { type: "session-move", id: P("Ritual"), index: 0 },
        ])
        await screen.findByText("“Ritual” agora é a sessão 1 de 2.")
        fireEvent.click(screen.getByRole("radio", { name: "1 sessão" }))
        await waitFor(() => expect(commands().at(-1)).toEqual({ type: "choose", option: P("op4") }))
    })

    it("sem a duração do grupo não há horas, só o tamanho", async () => {
        detail = { ...detail, config: { ...detail.config, minutes: null }, estimates: Object.fromEntries(Object.entries(detail.estimates).map(([id, row]) => [id, { ...row, minutes: null, covers: row.covers.map((cover) => ({ ...cover, minutes: null })) }])) }
        list = { ...list, recent: null }
        await review("sessoes")
        const board = screen.getByRole("list", { name: "Sessões" })
        expect(within(board).getAllByText("Sessão média")).toHaveLength(2)
        expect(board.textContent).not.toMatch(/\d\s?(h|min)/)
    })
})

describe("Preparar capítulos — aplicar", () => {
    const confirm = async () => {
        fireEvent.click(screen.getByRole("button", { name: "Aplicar ao capítulo" }))
        return screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"))
    }

    it("lista o que muda, envia essa lista e volta com o capítulo crescendo na linha do tempo", async () => {
        await review()
        const dialog = await confirm()
        expect(within(within(dialog).getByRole("region", { name: "Fichas novas no Mundo" })).getByText(/Irmã Vela/)).toBeTruthy()
        expect(within(within(dialog).getByRole("region", { name: "Sessões" })).getByText("Descida")).toBeTruthy()
        const { changes } = detail.preview
        fireEvent.click(within(dialog).getByRole("button", { name: "Aplicar" }))
        await waitFor(() => expect(row("Descida")).toBeTruthy())
        expect(calls("/apply")).toEqual([{ body: { planRevision: 4, expected: changes }, seen: "3" }])
        expect([...document.querySelectorAll("[data-grown]")].map((item) => item.querySelector("[data-plan-row]")?.getAttribute("data-plan-row"))).toEqual([P("Descida"), P("Selo rompido"), P("Ritual")])
        expect(location).toMatchObject({ prep: null, item: P("Cripta") })
        expect(within(row("Cripta")).getByText("Aprofundado")).toBeTruthy()
    })

    it("no conflito nada fecha: a lista nova fica para conferir", async () => {
        await review()
        const dialog = await confirm()
        rejects = [conflict()]
        fireEvent.click(within(dialog).getByRole("button", { name: "Aplicar" }))
        await waitFor(() => expect(toast.error).toHaveBeenCalled())
        expect(location.prep).toBe(P("Cripta"))
        expect(within(dialog).getByRole("button", { name: "Aplicar" })).toBeTruthy()
    })

    it("com um nome repetido, pede a escolha antes de aplicar", async () => {
        detail = { ...detail, preview: { ...detail.preview, blocked: [E(50)] } }
        await review()
        const dialog = await confirm()
        fireEvent.click(within(dialog).getByRole("button", { name: "Escolher agora" }))
        await waitFor(() => expect(location.proposal).toBe(E(50)))
        expect(calls("/apply")).toEqual([])
    })

    it("sessão ligada a outro capítulo: diz qual é a ligação e leva às sessões, sem aplicar", async () => {
        detail = { ...detail, preview: { ...detail.preview, tied: [{ session: "Ritual", by: "Torre" }] } }
        await review()
        const dialog = await confirm()
        expect(within(dialog).getByText(/“Ritual” com “Torre”/)).toBeTruthy()
        fireEvent.click(within(dialog).getByRole("button", { name: "Ver as sessões" }))
        await waitFor(() => expect(location.tab).toBe("sessoes"))
        expect(calls("/apply")).toEqual([])
    })

    it("sessão com roteiro que sairia do plano: diz qual é e não aplica", async () => {
        detail = { ...detail, preview: { ...detail.preview, scripted: ["Ritual"] } }
        await review()
        const dialog = await confirm()
        expect(within(dialog).getByText(/Ritual/)).toBeTruthy()
        fireEvent.click(within(dialog).getByRole("button", { name: "Ver as sessões" }))
        await waitFor(() => expect(location.tab).toBe("sessoes"))
        expect(calls("/apply")).toEqual([])
    })
})

describe("Capítulo preparado no painel", () => {
    beforeEach(() => {
        serve(grown())
    })

    it("mostra as situações e edita uma sem tocar nas outras", async () => {
        await open(`area=linha-do-tempo&visao=lista&item=${P("Cripta")}`)
        const panel = await screen.findByTestId("plan-item-panel")
        expect(within(panel).getByText("Runas brilham.")).toBeTruthy()
        fireEvent.click(within(panel).getByRole("button", { name: "Editar “Altar”" }))
        const item = document.getElementById(`plan-block-${P("Altar")}`)!
        fireEvent.change(within(item).getByLabelText("Título"), { target: { value: "Altar negro" } })
        fireEvent.click(within(panel).getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(node(server, "Cripta").brief.map((row) => row.title)).toEqual(["Porta selada", "Altar negro"]))
    })

    it("a sessão diz o que prevê", async () => {
        await open(`area=linha-do-tempo&visao=lista&item=${P("Descida")}`)
        const panel = await screen.findByTestId("plan-item-panel")
        const planned = within(panel).getByRole("heading", { name: "O que a sessão prevê" }).parentElement!
        expect(planned.textContent).toContain("Cerca de 2h")
        fireEvent.click(within(planned).getByRole("button", { name: /Selo rompido/ }))
        expect(location.item).toBe(P("Selo rompido"))
    })

    it("une as sessões do plano, e o marco continua com a que ficou", async () => {
        await open(`area=linha-do-tempo&visao=lista&item=${P("Cripta")}`)
        fireEvent.click(await screen.findByRole("button", { name: "Organizar sessões" }))
        const dialog = await screen.findByTestId("chapter-sessions")
        fireEvent.click(within(dialog).getByRole("button", { name: "Unir “Descida” com “Ritual”" }))
        await waitFor(() => expect(childrenOf(server, "Cripta")).toEqual(["Descida"]))
        expect(childrenOf(server, "Descida")).toEqual(["Selo rompido"])
        expect(node(server, "Descida").session?.covers).toHaveLength(3)
    })
})

describe("Capítulo da one-shot — duração", () => {
    const planned = { sessions: 1, minutes: 180, players: 4, level: null, experience: null }
    const shot = (sessions = 1) => {
        const defaults = { ...planned, sessions }
        list = { ...list, planned: 180, planning: { format: "one_shot", defaults } }
        detail = {
            ...detail,
            planning: { format: "one_shot", defaults },
            // 3h menos 20 min de folga.
            oneShot: { defaults, sessions, session: 160, total: 160 * sessions },
            ends: { first: true, last: true },
            parts: detail.parts.map((row) => (row.kind === "block" && row.section === "situation") || row.kind === "milestone" ? { ...row, content: { ...row.content, minutes: 60, required: true, beat: row.content.title === "Altar" ? "climax" : null } } : row),
        }
    }
    const budget = async () => within(await screen.findByTestId("budget-panel"))

    it("a soma, o que falta e as saídas aparecem na aba Sessões; aceitar uma manda só o tempo", async () => {
        shot()
        await review("sessoes")
        const box = await budget()
        expect(box.getByRole("status").textContent).toBe("Passa 20 min")
        expect(box.getByText(/Falta na proposta: .*abertura.*desfecho de vitória/)).toBeTruthy()
        fireEvent.click(box.getByRole("button", { name: "2 sessões de 3h" }))
        await waitFor(() => expect(commands()).toEqual([{ type: "pacing", pace: "normal", sessions: 2, minutes: 180 }]))
    })

    it("o clímax não sai; o que não é essencial sai do capítulo ou fica para se der tempo", async () => {
        shot()
        await review("sessoes")
        const box = await budget()
        fireEvent.click(box.getByRole("button", { name: "Escolher o que reservar" }))
        expect(box.queryByRole("button", { name: "Tirar do capítulo: “Altar”" })).toBeNull()
        // O marco precisa da situação que ele encerra: só ele pode sair primeiro.
        expect(box.queryByRole("button", { name: "Tirar do capítulo: “Porta selada”" })).toBeNull()
        fireEvent.click(box.getByRole("button", { name: "Deixar “Selo rompido” para se der tempo" }))
        await waitFor(() => expect(commands()).toEqual([{ type: "edit", id: P("Selo rompido"), changes: { required: false } }]))
    })

    it("a divisão prevista vem marcada, e com menos partes do que sessões isso é dito", async () => {
        shot(2)
        const first = renderWithQueryClient(<Screen start={`area=linha-do-tempo&visao=lista&preparo=${P("Cripta")}&aba=sessoes`} />)
        expect(await screen.findByRole("radio", { name: "2 sessões · o previsto" })).toBeTruthy()
        expect(screen.getByRole("radio", { name: "1 sessão · pelo tempo estimado" })).toBeTruthy()
        first.unmount()
        shot(4)
        await review("sessoes")
        expect(await screen.findByText(/O previsto são 4 sessões, e só há 3 partes para dividir/)).toBeTruthy()
    })

    it("com o clímax cedo demais, diz por que não chega à quantidade prevista e até onde dá", async () => {
        shot(3)
        detail = { ...detail, units: detail.units.map((unit, i) => ({ ...unit, beat: i === 1 ? "climax" : null })) }
        await review("sessoes")
        expect(await screen.findByText(/O previsto são 3 sessões, mas o fim da aventura começa cedo demais.* em até 2\./)).toBeTruthy()
    })

    it("trocar o ritmo manda só o ritmo", async () => {
        shot()
        await review("sessoes")
        fireEvent.click(await screen.findByRole("radio", { name: "Calmo" }))
        await waitFor(() => expect(commands()).toEqual([{ type: "pacing", pace: "calm" }]))
    })

    it("a convencional não tem painel de duração nem número de sessões previsto", async () => {
        await review("sessoes")
        expect(screen.queryByTestId("budget-panel")).toBeNull()
        expect(screen.queryByText("o previsto", { exact: false })).toBeNull()
    })

    it("ao preparar, o número de sessões vai junto, com a folga à vista", async () => {
        shot()
        list = { ...list, pacing: { minutes: 180, pace: "normal" } }
        await open()
        await fromMenu("Cripta", /Preparar capítulo/)
        const dialog = within(await screen.findByTestId("chapter-setup"))
        expect(dialog.getByText("1 sessão de 3h · 20 min de folga")).toBeTruthy()
        await dialog.findByText(/Cerca de 6 pedidos à IA/)
        fireEvent.click(dialog.getByRole("button", { name: "Preparar" }))
        await waitFor(() => expect(calls("/chapters/start")[0]?.body).toMatchObject({ sessions: 1, minutes: 180 }))
    })
})
