/** @vitest-environment happy-dom */
import { useLayoutEffect, useMemo, useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { CampaignPreparation } from "@/features/campaigns/components/preparation/CampaignPreparation"
import { OneShotOverview } from "@/features/campaigns/components/preparation/oneshot/OneShotOverview"
import { movePreparation } from "@/features/campaigns/components/preparation/preparation-navigation"
import { SessionsView } from "@/features/campaigns/components/preparation/sessions/SessionsView"
import type { ChapterDto, ChapterPartDto } from "@/features/campaigns/chapters/dto"
import { emptyPart } from "@/features/campaigns/chapters/types"
import { ONE_SHOT_STEPS, type OneShotStage, type OneShotStep } from "@/features/campaigns/oneshot/constants"
import type { OneShotDto, OneShotEstimateDto, OneShotRunDto, OneShotSessionDto } from "@/features/campaigns/oneshot/dto"
import type { ReadyDto, ReadyItemDto } from "@/features/campaigns/ready/dto"
import type { StructureDto, StructureItemDto } from "@/features/campaigns/structure/dto"
import { emptyContent } from "@/features/campaigns/structure/types"
import type { Campaign } from "@/features/campaigns/types"
import { parsePreparation, type PreparationLocation } from "@/features/campaigns/world/links"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
vi.mock("@/features/campaigns/components/preparation/cast/CastPage", () => ({ CastPage: ({ sessionId }: { sessionId: string }) => <p>Elenco de {sessionId}</p> }))
vi.mock("@/features/campaigns/components/preparation/sessions/ScriptPage", () => ({ ScriptPage: ({ sessionId, unnamed }: { sessionId: string; unnamed?: boolean }) => <p>{`Roteiro de ${sessionId}${unnamed ? " sem capítulo" : ""}`}</p> }))

const ok = <T,>(data: T) => ({ data: { success: true, data } })
const refused = (error: string, code: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status: 409, data: { success: false, error, code } } })
const U = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`
const E = (n: number) => n.toString(16).padStart(24, "0")
const [S1, S2, CHAPTER, RUN] = [U(1), U(2), U(10), U(99)]
const path = "/campaigns/c1/oneshot"

const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null, format: "one_shot" } as Campaign
const library: Campaign = { ...campaign, kind: "adventure", adventure: { levels: null, chapters: 1, sessions: 1, created: [], played: false } }

const stages = (over: Partial<Record<OneShotStep, OneShotStage>> = {}): OneShotDto["stages"] => ONE_SHOT_STEPS.map((step) => ({ step, stage: over[step] ?? "todo", detail: "", parts: step === "chapters" ? [{ id: CHAPTER, title: "O cerco", stage: over[step] ?? "todo", detail: "" }] : [] }))
const run = (over: Partial<OneShotRunDto> = {}): OneShotRunDto => ({ id: RUN, state: "running", level: "reuse", limitUsd: null, step: "story", pause: null, failure: null, estimated: { usd: 0.4, partial: false }, spent: { usd: 0.1, unknown: 0 }, results: [], startedAt: "2026-12-26T12:00:00Z", ...over })
const session = (id: string, title: string, over: Partial<OneShotSessionDto> = {}): OneShotSessionDto => ({ id, title, chapterId: CHAPTER, chapter: "O cerco", lived: false, scriptReady: false, tableReady: false, pending: [], ...over })
const item = (id: string, kind: StructureItemDto["kind"], title: string, over: Partial<StructureItemDto> = {}): StructureItemDto => ({ id, kind, section: null, content: emptyContent(title), original: null, update: null, news: false, alerts: [], status: "pending", locked: false, target: "new", options: [], entryId: null, ...over })

let dto: OneShotDto
let estimate: OneShotEstimateDto
let structure: StructureDto
let chapter: ChapterDto
let ready: ReadyDto
let sessions: { id: string; title: string; lived: boolean; chapter: { id: string; title: string } }[]
let rejects: Error[]
let location: PreparationLocation
const sent = (url: string) => http.post.mock.calls.filter(([to]) => to === url).map(([, body, config]) => ({ body, headers: (config as { headers?: Record<string, string> } | undefined)?.headers }))

beforeEach(() => {
    vi.clearAllMocks()
    rejects = []
    dto = { campaignId: "c1", canEdit: true, ai: { available: true, reason: null }, needsStory: true, stages: stages(), sessions: [], chapters: 0, scriptReady: false, tableReady: false, next: "start", run: null }
    estimate = { step: "story", usd: 0.3, partial: false, later: ["chapters", "scripts", "resources"] }
    sessions = [{ id: S1, title: "A chegada", lived: false, chapter: { id: CHAPTER, title: "O cerco" } }]
    structure = {
        campaignId: "c1",
        canEdit: true,
        ai: { available: true, reason: null },
        planning: { format: "one_shot", defaults: { sessions: 1, minutes: 240, players: 4, level: 3, experience: null } },
        run: null,
        items: [],
        records: [],
        sources: { titles: {}, labels: {} },
    }
    ready = { campaignId: "c1", sessionId: S1, title: "A chegada", canEdit: true, lived: false, scenes: [], items: [], route: null, run: null }
    http.get.mockImplementation(async (url: string) => {
        if (url === path) return ok(dto)
        if (url === "/campaigns/c1/structure") return ok(structure)
        if (url === "/campaigns/c1/world/overview") return ok({ status: "active", next: null, session: null, chapter: null, scene: null, nextSession: null, counts: null, recent: [], failed: [] })
        // Os blocos em volta não importam aqui: cada um avisa sozinho quando não carrega.
        if (url.startsWith("/campaigns/c1/journal")) throw new Error("fora do ar")
        if (url === "/campaigns/c1/materials") return ok({ campaignId: "c1", canEdit: true, items: [], conflicts: 0, usage: { bytes: 0, limit: 1 }, ai: { available: true, reason: null, speech: { available: true, reason: null }, automaticPages: 1, automaticMinutes: 1 } })
        if (url === `/campaigns/c1/chapters/${CHAPTER}`) return ok(chapter)
        if (url.startsWith("/campaigns/c1/ready/")) return ok(ready)
        if (url === "/campaigns/c1/session-prep") return ok({ campaignId: "c1", canEdit: true, ai: { available: true, reason: null }, sessions, runs: [] })
        return ok([])
    })
    http.post.mockImplementation(async (url: string) => {
        if (url === `${path}/estimate`) return ok(estimate)
        const error = rejects.shift()
        if (error) throw error
        if (url.startsWith(path)) return ok((dto = { ...dto, next: null, run: run() }))
        if (url.includes("/chapters/")) return ok(chapter)
        return ok(structure)
    })
})

function useNavigation(start: string) {
    const [now, setNow] = useState(() => parsePreparation(new URLSearchParams(start)))
    useLayoutEffect(() => {
        location = now
    })
    return useMemo(() => ({ location: now, go: (next: Partial<PreparationLocation>) => setNow((before) => movePreparation(before, next)), windowed: false }), [now])
}
function Overview({ as }: { as: Campaign }) {
    return <OneShotOverview campaign={as} navigation={useNavigation("")} active />
}
const overview = async (as = campaign) => {
    renderWithQueryClient(<Overview as={as} />)
    return within(await screen.findByTestId("one-shot-next"))
}
function Sessions({ start }: { start: string }) {
    return <SessionsView campaign={campaign} navigation={useNavigation(start)} active />
}
function Central({ as, start }: { as: Campaign; start: string }) {
    return <CampaignPreparation campaign={as} navigation={useNavigation(start)} />
}
const click = (scope: Pick<typeof screen, "getByRole">, name: string | RegExp) => fireEvent.click(scope.getByRole("button", { name }))

describe("começar", () => {
    it("vai da ideia ao custo e só começa com um clique, com o nível e o teto escolhidos", async () => {
        click(await overview(), "Preparar one-shot")
        const dialog = within(await screen.findByTestId("one-shot-start"))
        fireEvent.change(await dialog.findByLabelText(/ideia/i), { target: { value: "Um farol que chama os mortos." } })
        await waitFor(() => expect(dialog.getByRole("button", { name: "Continuar" })).toHaveProperty("disabled", false))
        click(dialog, "Continuar")
        expect(await dialog.findByText(/^História: cerca de/)).toBeTruthy()
        // O que vem depois nunca aparece como zero.
        expect(dialog.getByText(/Só dá para estimar depois/)).toBeTruthy()
        expect(sent(`${path}/start`)).toHaveLength(0)
        fireEvent.click(dialog.getByRole("radio", { name: "Completo" }))
        fireEvent.click(dialog.getByRole("switch", { name: /Limitar o gasto/ }))
        fireEvent.change(dialog.getByLabelText("Teto de gasto (US$)"), { target: { value: "2,5" } })
        await waitFor(() => expect(dialog.getByRole("button", { name: "Começar" })).toHaveProperty("disabled", false))
        click(dialog, "Começar")
        await waitFor(() => expect(screen.queryByTestId("one-shot-start")).toBeNull())
        const [start] = sent(`${path}/start`)
        expect(start!.body).toMatchObject({ level: "full", limitUsd: 2.5, story: { idea: "Um farol que chama os mortos.", materials: [] } })
        expect(start!.headers?.["X-Operation"]).toBeTruthy()
    })
    it("repete a mesma operação quando o pedido ficou sem resposta", async () => {
        dto = { ...dto, needsStory: false }
        rejects = [new Error("Network Error")]
        click(await overview(), "Preparar one-shot")
        const dialog = within(await screen.findByTestId("one-shot-start"))
        const start = async () => {
            await waitFor(() => expect(dialog.getByRole("button", { name: "Começar" })).toHaveProperty("disabled", false))
            click(dialog, "Começar")
        }
        await start()
        await waitFor(() => expect(sent(`${path}/start`)).toHaveLength(1))
        await start()
        await waitFor(() => expect(sent(`${path}/start`)).toHaveLength(2))
        const [first, second] = sent(`${path}/start`)
        expect(second!.headers).toEqual(first!.headers)
    })
    it("sem IA, diz por quê e não deixa começar", async () => {
        dto = { ...dto, ai: { available: false, reason: "Nenhum modelo de IA configurado." } }
        const next = await overview()
        expect(next.getByText("Nenhum modelo de IA configurado.")).toBeTruthy()
        expect(next.getByRole("button", { name: "Preparar one-shot" })).toHaveProperty("disabled", true)
    })
})

describe("andamento", () => {
    it("mostra etapas, custo previsto e pago e os dois selos separados", async () => {
        dto = { ...dto, next: "check", scriptReady: true, chapters: 1, stages: stages({ story: "done", chapters: "done" }), sessions: [session(S1, "A chegada", { scriptReady: true, pending: [{ kind: "place", state: "missing", count: 2 }] })], run: run({ state: "done", spent: { usd: 0.2, unknown: 1 } }) }
        const next = await overview()
        expect(next.getByText("Roteiro pronto").textContent).toContain(": sim")
        expect(next.getByText("Mesa pronta").textContent).toContain(": ainda não")
        const cost = screen.getByRole("region", { name: "Custo da preparação" })
        expect(cost.textContent).toContain("Previsto")
        expect(cost.textContent).toContain("1 resposta sem preço informado")
        expect(screen.getByText("2 mapas ou cenas para resolver.")).toBeTruthy()
        // Um capítulo só: o nome dele não aparece.
        expect(screen.queryByText("O cerco")).toBeNull()
        click(next, "Abrir a Conferência")
        await waitFor(() => expect(location).toMatchObject({ area: "sessoes", script: S1, ready: true }))
    })
    it("diz o que as buscas de imagem deixaram, sem anunciar a mesa pronta nem misturar com o que falta (DND-181)", async () => {
        dto = { ...dto, next: "check", scriptReady: true, sessions: [session(S1, "A chegada", { scriptReady: true, pending: [{ kind: "place", state: "missing", count: 9 }] })], run: run({ state: "done", results: [{ kind: "cast", result: "made", count: 14 }, { kind: "place", result: "none", count: 9 }] }) }
        const next = await overview()
        const results = within(screen.getByRole("region", { name: "Resultado da preparação" }))
        expect(results.getByText(/14 feitos · 9 sem resultado/)).toBeTruthy()
        expect(results.getByText(/^9 buscas de imagem terminaram sem encontrar/)).toBeTruthy()
        expect(screen.getByText("9 mapas ou cenas para resolver.")).toBeTruthy()
        expect(next.getByText("Mesa pronta").textContent).toContain(": ainda não")
    })
    it("com dois capítulos, o nome volta a aparecer", async () => {
        dto = { ...dto, chapters: 2, sessions: [session(S1, "A chegada")] }
        await overview()
        expect(screen.getAllByText("O cerco").length).toBeGreaterThan(0)
    })
    it("depois de uma falha, diz o motivo e continua a mesma rodada", async () => {
        dto = { ...dto, next: "continue", run: run({ state: "failed", failure: "A IA não respondeu." }) }
        const next = await overview()
        expect(next.getByText("A IA não respondeu.")).toBeTruthy()
        click(next, "Continuar")
        await waitFor(() => expect(sent(`${path}/continue`)[0]?.headers?.["X-Operation"]).toBe(RUN))
    })
    it("para a rodada em curso", async () => {
        dto = { ...dto, next: null, run: run(), stages: stages({ story: "running" }) }
        const next = await overview()
        expect(next.getByText("Preparando: História")).toBeTruthy()
        click(screen, "Parar")
        await waitFor(() => expect(sent(`${path}/cancel`)[0]?.headers?.["X-Operation"]).toBe(RUN))
    })
    it("ao passar do teto, pergunta antes de gastar e aceita um teto maior", async () => {
        dto = { ...dto, next: "budget", run: run({ state: "waiting", limitUsd: 1, step: "scripts", pause: { kind: "budget", usd: 2 }, spent: { usd: 0.5, unknown: 0 } }) }
        click(await overview(), "Ver o gasto")
        const dialog = within(await screen.findByTestId("one-shot-budget"))
        fireEvent.change(dialog.getByLabelText("Teto de gasto (US$)"), { target: { value: "8" } })
        click(dialog, "Continuar")
        await waitFor(() => expect(sent(`${path}/budget`)[0]?.body).toEqual({ limitUsd: 8 }))
    })
    it("quem só consulta não recebe botões que mudam a preparação", async () => {
        dto = { ...dto, canEdit: false, next: "story", run: run({ state: "waiting" }) }
        const next = await overview()
        expect(next.queryByRole("button")).toBeNull()
        expect(screen.queryByRole("button", { name: "Parar" })).toBeNull()
    })
})

describe("aprovar sem sair da Visão geral", () => {
    const review = async () => {
        click(await overview(), "Revisar a história")
        const dialog = within(await screen.findByTestId("one-shot-decision"))
        await dialog.findByText("Marcos")
        return dialog
    }
    beforeEach(() => {
        dto = { ...dto, needsStory: false, next: "story", stages: stages({ story: "review" }), run: run({ state: "waiting" }) }
        structure = {
            ...structure,
            run: { revision: 7, state: "ready", failure: null, config: { materials: [], idea: "x", houseRules: "", freedom: "balanced", levels: null, chapters: null }, progress: { stage: "check", done: 1, total: 1 }, redoing: null, gaps: [], trimmed: 0, missing: [], doubts: [], contradictions: [], cuts: [], time: { sessions: 1, minutes: 240 }, oneShot: null, outdated: 0, cost: { usd: 0.4, calls: 6 }, round: { usd: 0.1, calls: 2, stages: {} }, finishedAt: "2026-12-20T12:00:00Z", reviewedAt: null },
            items: [item(U(20), "chapter", "O cerco"), item(E(3), "npc", "Mira", { target: null })],
        }
    })
    it("resolve a ficha com nome repetido e confirma exatamente a lista que está na tela", async () => {
        const dialog = await review()
        expect(dialog.getByText(/1 item entra no plano/)).toBeTruthy()
        expect(dialog.getByText(/1 item fica/)).toBeTruthy()
        fireEvent.click(dialog.getByRole("radio", { name: /Criar um registro novo/ }))
        await waitFor(() => expect(sent("/campaigns/c1/structure/commands")[0]?.body).toEqual({ type: "target", id: E(3), target: "new" }))
        click(dialog, /Aprovar e continuar/)
        await waitFor(() => expect(sent("/campaigns/c1/structure/approve")).toHaveLength(1))
        const { body, headers } = sent("/campaigns/c1/structure/approve")[0]!
        expect(body).toEqual({ ids: [U(20), E(3)], expected: [U(20)] })
        expect(headers?.["If-Match"]).toBe("7")
    })
    it("se a proposta mudou, a janela continua aberta com a versão nova", async () => {
        const dialog = await review()
        structure = { ...structure, items: [...structure.items, item(U(21), "milestone", "A queda", { content: { ...emptyContent("A queda"), parent: U(20) } })] }
        rejects = [refused("A proposta mudou.", "REVISION_CONFLICT")]
        click(dialog, /Aprovar e continuar/)
        expect(await dialog.findByText(/2 itens entram no plano/)).toBeTruthy()
        expect(screen.getByTestId("one-shot-decision")).toBeTruthy()
    })
    it("fecha a janela ao levar à tela completa, e o foco vai para ela", async () => {
        renderWithQueryClient(<Central as={campaign} start="" />)
        click(within(await screen.findByTestId("one-shot-next")), "Revisar a história")
        const dialog = within(await screen.findByTestId("one-shot-decision"))
        await dialog.findByText("Marcos")
        click(dialog, "Revisar detalhes")
        await waitFor(() => expect(screen.queryByTestId("one-shot-decision")).toBeNull())
        expect(location.area).toBe("estruturar")
        const panel = document.querySelector("[data-preparation-panel='structure']")!
        expect(panel).not.toHaveAttribute("hidden")
        await waitFor(() => expect(document.activeElement).toBe(panel))
        // De volta à Visão geral, ela não reaparece sozinha.
        fireEvent.click(screen.getByRole("tab", { name: "Visão geral" }))
        await waitFor(() => expect(location.area).toBe("visao-geral"))
        expect(screen.queryByTestId("one-shot-decision")).toBeNull()
    })
    it("aplica as sessões do capítulo com a revisão do plano que ele viu", async () => {
        const part: ChapterPartDto = { id: U(30), kind: "block", section: "situation", status: "pending", locked: false, news: false, target: "new", options: [], alerts: [], place: "new", content: emptyPart("O portão"), original: null, update: null, takes: false, entryId: null } as ChapterPartDto
        chapter = { campaignId: "c1", canEdit: true, title: "O cerco", planRevision: 4, run: { chapterId: CHAPTER, revision: 3, state: "ready", alone: [], redoing: null }, config: {}, parts: [part], options: [{ id: U(40), origin: "suggested", sessions: [{ id: S1, title: "A chegada", summary: "O grupo chega.", covers: [U(30)] }] }], chosen: U(40), records: [], sources: { titles: {}, labels: {} }, preview: { changes: [U(30)], blocked: [], tied: [], scripted: [], counts: { sheets: 0 } } } as unknown as ChapterDto
        dto = { ...dto, next: "chapters", chapters: 1, stages: stages({ story: "done", chapters: "review" }) }
        click(await overview(), "Revisar as sessões")
        const dialog = within(await screen.findByTestId("one-shot-decision"))
        expect(await dialog.findByText("1. A chegada")).toBeTruthy()
        click(dialog, /Aprovar e continuar/)
        await waitFor(() => expect(sent(`/campaigns/c1/chapters/${CHAPTER}/apply`)[0]).toMatchObject({ body: { planRevision: 4, expected: [U(30)] }, headers: { "If-Match": "3" } }))
        await waitFor(() => expect(screen.queryByTestId("one-shot-decision")).toBeNull())
    })
})

describe("sessões por partes", () => {
    it("com uma sessão só, abre direto nela, sem seletor", async () => {
        renderWithQueryClient(<Sessions start="area=sessoes" />)
        expect(await screen.findByText(`Roteiro de ${S1} sem capítulo`)).toBeTruthy()
        expect(screen.queryByRole("combobox", { name: "Sessão" })).toBeNull()
        await waitFor(() => expect(location.script).toBe(S1))
    })
    it("com várias, abre a primeira por jogar e deixa trocar", async () => {
        sessions = [{ ...sessions[0]!, lived: true }, { ...sessions[0]!, id: S2, title: "O altar" }]
        renderWithQueryClient(<Sessions start="area=sessoes&elenco=mesa" />)
        expect(await screen.findByText(`Elenco de ${S2}`)).toBeTruthy()
        expect(screen.getByRole("combobox", { name: "Sessão" }).textContent).toContain("2. O altar")
    })
    it("uma sessão que saiu do plano cai na que vale agora", async () => {
        renderWithQueryClient(<Sessions start={`area=sessoes&roteiro=${U(77)}`} />)
        expect(await screen.findByText(`Roteiro de ${S1} sem capítulo`)).toBeTruthy()
    })
    it("lugares e encontros mostram só o que é de cada um", async () => {
        const row = (key: string, kind: ReadyItemDto["kind"], name: string): ReadyItemDto => ({ key, kind, name, sceneIds: [], state: "missing", detail: "", causes: [], optional: null, stamp: "v", canCheck: false, canPrepare: false, target: null, draft: null, out: false })
        ready = { ...ready, items: [row("script", "script", "Roteiro"), row("place:1", "place", "Portão")] }
        const view = renderWithQueryClient(<Sessions start="area=sessoes&parte=lugares" />)
        expect(await screen.findByText("Lugares: A chegada")).toBeTruthy()
        expect(screen.getAllByTestId("ready-item")).toHaveLength(1)
        view.unmount()
        renderWithQueryClient(<Sessions start="area=sessoes&parte=encontros" />)
        expect(await screen.findByText("Nada por aqui ainda")).toBeTruthy()
    })
    it("sem sessão no plano, leva a Preparar one-shot", async () => {
        sessions = []
        renderWithQueryClient(<Sessions start="area=sessoes&parte=lugares" />)
        fireEvent.click(await screen.findByRole("button", { name: "Ir para Preparar one-shot" }))
        await waitFor(() => expect(location.area).toBe("visao-geral"))
    })
})

describe("barra de abas", () => {
    const names = () => screen.getAllByRole("tab").map((tab) => tab.textContent)
    const active = () => screen.getByRole("tab", { selected: true })
    it("a one-shot destaca o que leva à mesa e guarda o resto em Mais recursos", async () => {
        renderWithQueryClient(<Central as={campaign} start="area=mais-recursos" />)
        expect(names()).toEqual(["Visão geral", "Roteiro", "Personagens", "Elenco", "Lugares", "Encontros", "Conferência", "Mais recursos"])
        expect(active().textContent).toBe("Mais recursos")
        const more = screen.getByRole("region", { name: "Mais recursos" })
        for (const name of ["Linha do tempo", "Arcos e tempo", "Coerência", "Mundo", "Atlas", "Rede", "Materiais", "Estruturar", "Histórico", "NPCs", "Mapas", "Cenas", "Biblioteca"]) expect(within(more).getByText(name)).toBeTruthy()
    })
    it("cada aba aponta para o painel visível, e trocar mantém a sessão", async () => {
        renderWithQueryClient(<Central as={campaign} start={`area=sessoes&roteiro=${S1}`} />)
        await screen.findByText(`Roteiro de ${S1} sem capítulo`)
        for (const [name, place] of [["Elenco", { cast: true }], ["Lugares", { part: "lugares", cast: false }], ["Conferência", { ready: true, part: null }], ["Roteiro", { ready: false }]] as const) {
            fireEvent.click(screen.getByRole("tab", { name }))
            await waitFor(() => expect(location).toMatchObject({ area: "sessoes", script: S1, ...place }))
            expect(active().textContent).toBe(name)
            const panel = document.getElementById(active().getAttribute("aria-controls")!)!
            expect(panel).not.toHaveAttribute("hidden")
            expect(panel).toHaveAttribute("aria-labelledby", active().id)
        }
    })
    it("um link antigo continua abrindo a ferramenta, com o caminho de volta", async () => {
        renderWithQueryClient(<Central as={campaign} start="area=npcs" />)
        expect(active().textContent).toBe("Mais recursos")
        fireEvent.click(screen.getByRole("button", { name: "Mais recursos" }))
        await waitFor(() => expect(location.area).toBe("mais-recursos"))
    })
    it("a campanha comum e a aventura que não é one-shot continuam com a central de sempre", () => {
        const view = renderWithQueryClient(<Central as={{ ...campaign, format: undefined }} start="area=mais-recursos" />)
        expect(names()).toContain("Linha do tempo")
        expect(names()).not.toContain("Mais recursos")
        expect(active().textContent).toBe("Visão geral")
        view.unmount()
        for (const format of ["campaign", undefined] as const) {
            const other = renderWithQueryClient(<Central as={{ ...library, format }} start="" />)
            expect(names()).toContain("Linha do tempo")
            other.unmount()
        }
    })
})

describe("a one-shot guardada na biblioteca (DND-182)", () => {
    const names = () => screen.getAllByRole("tab").map((tab) => tab.textContent)
    beforeEach(() => {
        dto = { ...dto, next: null, needsStory: false, scriptReady: true, sessions: [session(S1, "A chegada", { scriptReady: true })], chapters: 1 }
    })
    it("tem as abas da one-shot, com Reaproveitar no lugar do próximo passo e sem nada de IA ou de jogo", async () => {
        renderWithQueryClient(<Central as={library} start="" />)
        expect(names()).toEqual(["Visão geral", "Roteiro", "Personagens", "Elenco", "Lugares", "Encontros", "Conferência", "Mais recursos"])
        const ready = within(await screen.findByTestId("one-shot-library"))
        expect(ready.getByText("Recursos prontos")).toBeTruthy()
        expect(ready.getByText("A chegada")).toBeTruthy()
        const reuse = screen.getAllByRole("region", { name: "Reaproveitar a preparação" })
        expect(reuse).toHaveLength(1)
        expect(within(reuse[0]!).getByRole("button", { name: "Criar one-shot com esta aventura" })).toBeTruthy()
        expect(screen.queryByTestId("one-shot-next")).toBeNull()
        for (const gone of [/Preparar one-shot/, /Entrar na mesa/, /Abrir a mesa/, /convite/i]) expect(screen.queryByText(gone)).toBeNull()
        // Abrir só lê.
        expect(http.post).not.toHaveBeenCalled()
        click(ready, "Abrir a Conferência de A chegada")
        await waitFor(() => expect(location).toMatchObject({ area: "sessoes", ready: true, script: S1 }))
        await waitFor(() => expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Conferência"))
    })
    it("não oferece o Histórico, e o link antigo dele abre Mais recursos", async () => {
        renderWithQueryClient(<Central as={library} start="area=historico" />)
        const tab = screen.getByRole("tab", { selected: true })
        expect(tab.textContent).toBe("Mais recursos")
        const more = await screen.findByRole("region", { name: "Mais recursos" })
        expect(document.getElementById(tab.getAttribute("aria-controls")!)).toContainElement(more)
        expect(within(more).queryByText("Histórico")).toBeNull()
        expect(within(more).getByText("Linha do tempo")).toBeTruthy()
    })
    it("sem sessão no plano, leva à linha do tempo", async () => {
        sessions = []
        renderWithQueryClient(<Central as={library} start="area=sessoes" />)
        fireEvent.click(await screen.findByRole("button", { name: "Ir para a linha do tempo" }))
        await waitFor(() => expect(location.area).toBe("linha-do-tempo"))
    })
})
