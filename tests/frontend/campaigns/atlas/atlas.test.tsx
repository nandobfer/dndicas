/** @vitest-environment happy-dom */
import { useEffect, useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { PreparationVisitContext } from "@/features/campaigns/hooks/usePreparationTelemetry"
import { visiting } from "../../telemetry/visit"
import type { AssemblyDto, AssemblyEstimateDto, AssemblyReviewDto, AtlasCardDto, AtlasDto, AtlasMapDto, AtlasMarkDto, AtlasPlaceDto } from "@/features/campaigns/atlas/types"
import { campaignAtlasKey } from "@/features/campaigns/hooks/useCampaignAtlas"
import type { Campaign } from "@/features/campaigns/types"
import { parsePreparation, preparationQuery, PREPARATION_START, type PreparationLocation } from "@/features/campaigns/world/links"
import { centerCamera, fitToViewport, screenToWorld, worldToScreen, zoomAtPoint, type Camera, type Point } from "@/features/campaigns/maps/geometry"

const VIEW = { width: 800, height: 600 }
type Tool = { start: (at: Point, event: object) => boolean; finish: (at: Point, event: object) => void; key?: (event: object) => boolean }
/** O canvas do mapa aberto, com a câmera de verdade e sem desenho. */
const canvas = vi.hoisted(() => ({ current: null as null | { camera: () => Camera; zoom: (factor: number) => void; centerOn: (at: Point) => boolean; tools: Set<Tool>; strokes: number[][] } }))
const http = vi.hoisted(() => ({ get: vi.fn(), request: vi.fn() }))

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/campanhas/c1", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), api: http }))
vi.mock("@/features/campaigns/components/preparation/scene-prep/place-editors", () => ({ SceneEditorHost: ({ id }: { id: string }) => <p>Editor da cena {id}</p> }))
vi.mock("@/features/campaigns/maps/interaction", () => ({
    attachMap: (element: HTMLCanvasElement, map: { width: number; height: number }) => {
        let camera = fitToViewport(VIEW, map)
        const layers = new Set<(ctx: CanvasRenderingContext2D, frame: object) => void>()
        const tools = new Set<Tool>()
        const strokes: number[][] = []
        const ctx = new Proxy({} as Record<string, unknown>, {
            get: (target, name: string) => target[name] ?? (name === "measureText" ? () => ({ width: 8 }) : name === "setLineDash" ? (dash: number[]) => void strokes.push(dash) : () => undefined),
        }) as unknown as CanvasRenderingContext2D
        const paint = () => layers.forEach((draw) => draw(ctx, { camera, view: VIEW }))
        const move = (next: Camera) => {
            camera = next
            paint()
        }
        const control = {
            register: (_slot: string, draw: (ctx: CanvasRenderingContext2D, frame: object) => void) => {
                layers.add(draw)
                paint()
                return () => void layers.delete(draw)
            },
            invalidate: paint,
            onDraw: () => () => {},
            addTool: (tool: Tool) => {
                tools.add(tool)
                return () => void tools.delete(tool)
            },
            element: () => element,
            camera: () => camera,
            toWorld: (at: Point) => screenToWorld(camera, at),
            toWorldClient: (x: number, y: number) => screenToWorld(camera, { x, y }),
            toScreen: (at: Point) => worldToScreen(camera, at),
            zoom: (factor: number) => move(zoomAtPoint(camera, { x: VIEW.width / 2, y: VIEW.height / 2 }, camera.zoom * factor)),
            centerOn: (at: Point) => {
                move(centerCamera(camera, at, VIEW))
                return true
            },
            fit: () => move(fitToViewport(VIEW, map)),
            update: () => undefined,
            destroy: () => undefined,
            tools,
            strokes,
        }
        canvas.current = control
        return control
    },
}))

const ID = (n: number) => n.toString(16).padStart(24, "0")
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const failure = (status: number, error: string, code?: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error, code } } })
const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign
const secret = { mode: "master" as const, memberIds: [] }

const NAMES = ["Baróvia", "Vallaki", "Estalagem", "Porão"]
/** Região 1 → cidade 2 → taverna 3 → porão 4. O registro do diário de cada um é 11, 12, 13 e 14. */
const place = (n: number, over: Partial<AtlasPlaceDto> = {}): AtlasPlaceDto => ({ id: ID(n), entryId: ID(10 + n), parentId: n > 1 ? ID(n - 1) : null, level: null, title: NAMES[n - 1]!, hasMap: true, ...over })
const mastered = (n: number, over: Partial<NonNullable<AtlasPlaceDto["master"]>> = {}) => place(n, { master: { revision: 7, visibility: secret, missing: false, entryHidden: false, map: { id: ID(30 + n), versionId: ID(40 + n), name: `Mapa ${n}`, archived: false }, playerVersionId: null, playerImage: "none", marks: 1, traces: 0, scenes: 0, ...over } })
const pin = (n: number, x: number, y: number, over: Partial<AtlasMarkDto> = {}): AtlasMarkDto => ({ id: ID(20 + n), shape: "point", points: [{ x, y }], color: "#fbbf24", title: NAMES[n - 1]!, entryId: ID(10 + n), kind: "location", ...over })

let atlas: AtlasDto
let maps: Record<string, AtlasMapDto>
let cards: Record<string, Partial<AtlasCardDto>>
let fail: Record<string, Error>
let suggestions: object[]
let assembly: AssemblyDto
let estimate: AssemblyEstimateDto
const writes = () => http.request.mock.calls.map(([config]) => config as { method: string; url: string; data: Record<string, unknown>; headers: Record<string, string> })

beforeEach(() => {
    vi.clearAllMocks()
    window.sessionStorage.clear()
    canvas.current = null
    vi.spyOn(HTMLImageElement.prototype, "decode").mockResolvedValue(undefined)
    vi.spyOn(HTMLCanvasElement.prototype, "clientWidth", "get").mockReturnValue(VIEW.width)
    vi.spyOn(HTMLCanvasElement.prototype, "clientHeight", "get").mockReturnValue(VIEW.height)
    atlas = { canEdit: false, places: [1, 2, 3, 4].map((n) => place(n)), journeys: [] }
    maps = Object.fromEntries([1, 2, 3, 4].map((n) => [ID(n), { placeId: ID(n), image: { width: 1000, height: 800, key: `k${n}` }, marks: n < 4 ? [pin(n + 1, 300, 200)] : [], routes: [] }]))
    cards = {}
    fail = {}
    suggestions = []
    assembly = { canEdit: true, state: null, revision: 0, progress: { stage: "places", done: 0, total: 0 }, failure: null, ai: { text: true, vision: true }, left: { places: 0, maps: 0, texts: 0 }, review: [], cost: { usd: 0, calls: 0 }, finishedAt: null }
    estimate = { places: 40, scenes: 0, pages: 7, maps: 7, calls: 10, usd: 0.42, reference: "e1" }
    http.get.mockImplementation(async (url: string) => {
        if (fail[url]) throw fail[url]
        const [, , , area, kind, id] = url.split("/")
        if (area === "journal") return kind === "summary" ? ok({ campaignId: "c1", name: "Brumas", color: "#8b5cf6", status: "active", canEdit: true, myMemberId: "m1", counts: {}, state: {}, activeQuests: [], members: [{ memberId: "m2", name: "Bia" }] }) : ok({ items: [], next: null })
        if (area === "scenes") return ok({ items: [], version: 1, published: [], active: null })
        if (area === "maps") return ok({ items: [{ id: ID(90), name: "Vallaki maior", revision: 1, versionId: ID(91), version: 1, image: "/m", thumbnail: "/t", grid: {}, calibrated: true, width: 2000, height: 800, updatedAt: "", status: "active" }], total: 1, page: 1 })
        if (area !== "atlas") throw failure(500, `rota inesperada ${url}`)
        if (!kind) return ok(atlas)
        if (kind === "nodes") return ok(maps[id!])
        if (kind === "suggestions") return ok(suggestions)
        if (kind === "assembly") return ok(id ? estimate : assembly)
        const title = NAMES[parseInt(id!, 16) - 11] ?? "Registro"
        return ok({ entry: { id, kind: "location", status: null, title, body: `Sobre ${title}.`, tags: [], aliases: [], relations: [], attachments: [], subject: null, portraitUrl: null, sources: [], timeline: null, publishedAt: null, mentions: [], images: [], details: null }, imageUrl: null, lastSeen: null, sheet: null, placeId: null, npcs: [], quests: [], events: [], ...cards[id!] })
    })
    http.request.mockResolvedValue(ok({ id: ID(99), revision: 1 }))
})
afterEach(() => vi.restoreAllMocks())

const { JournalAtlas } = await import("@/features/campaigns/components/atlas/JournalAtlas")
const { AtlasPreparation } = await import("@/features/campaigns/components/atlas/AtlasPreparation")

function Preparation({ start }: { start?: Partial<PreparationLocation> }) {
    const [location, show] = useState({ ...PREPARATION_START, area: "atlas" as const, ...start } as PreparationLocation)
    return <AtlasPreparation campaign={campaign} active navigation={{ location, go: (next: Partial<PreparationLocation>) => show((before) => ({ ...before, ...next })) } as never} />
}
const asMaster = () => {
    atlas = { ...atlas, canEdit: true, places: [1, 2, 3, 4].map((n) => mastered(n)) }
    for (const map of Object.values(maps)) map.marks = map.marks.map((mark) => ({ ...mark, master: { revision: 3, visibility: secret, label: "", missing: false, entryHidden: false, placeHidden: false } }))
}
const items = () => screen.findByRole("list", { name: "Itens do mapa" })
const pinOf = async (name: string | RegExp) => within(await items()).findByRole("button", { name })
const trail = () => within(screen.getByRole("navigation", { name: "Trilha do atlas" }))
const ready = () => waitFor(() => expect(canvas.current?.tools.size).toBeGreaterThan(0))
const tap = (x: number, y: number) =>
    act(() => {
        const tool = [...canvas.current!.tools].find((other) => other.start({ x, y }, { type: "pointerdown" }))!
        tool.finish({ x, y }, { type: "pointerup" })
    })

describe("navegar pelo atlas", () => {
    it("desce da região ao porão, e a trilha devolve o centro e o zoom de antes", async () => {
        renderWithQueryClient(<JournalAtlas campaignId="c1" />)
        await pinOf("Vallaki")
        await ready()
        act(() => {
            canvas.current!.zoom(1.5)
            canvas.current!.centerOn({ x: 420, y: 310 })
        })
        const before = canvas.current!.camera()
        fireEvent.click(await pinOf("Vallaki"))
        const card = await screen.findByRole("complementary", { name: "Cartão do lugar" })
        expect(await within(card).findByText("Sobre Vallaki.")).toBeTruthy()
        fireEvent.click(within(card).getByRole("button", { name: "Entrar em Vallaki" }))
        fireEvent.click(await pinOf("Estalagem"))
        fireEvent.click(await screen.findByRole("button", { name: "Entrar em Estalagem" }))
        fireEvent.click(await pinOf("Porão"))
        fireEvent.click(await screen.findByRole("button", { name: "Entrar em Porão" }))
        await waitFor(() => expect(trail().getByText("Porão").getAttribute("aria-current")).toBe("page"))
        fireEvent.click(trail().getByRole("button", { name: "Baróvia" }))
        await pinOf("Vallaki")
        await waitFor(() => {
            const camera = canvas.current!.camera()
            expect([camera.x, camera.y, camera.zoom].map(Math.round)).toEqual([before.x, before.y, before.zoom].map(Math.round))
            expect(camera.zoom).toBeCloseTo(before.zoom)
        })
    })

    it("o zoom só oferece entrar e voltar: nunca troca de mapa sozinho", async () => {
        renderWithQueryClient(<JournalAtlas campaignId="c1" />)
        await pinOf("Vallaki")
        await ready()
        act(() => {
            canvas.current!.centerOn({ x: 300, y: 200 })
            canvas.current!.zoom(6)
        })
        const enter = await screen.findByRole("button", { name: "Entrar em Vallaki" })
        expect(trail().getByText("Baróvia").getAttribute("aria-current")).toBe("page")
        fireEvent.click(enter)
        await pinOf("Estalagem")
        await ready()
        act(() => canvas.current!.zoom(0.4))
        fireEvent.click(await screen.findByRole("button", { name: "Voltar a Baróvia" }))
        expect(await pinOf("Vallaki")).toBeTruthy()
    })

    it("no celular, trocar para a lista fecha o cartão que a cobriria", async () => {
        renderWithQueryClient(<JournalAtlas campaignId="c1" />)
        fireEvent.click(await pinOf("Vallaki"))
        await screen.findByRole("complementary", { name: "Cartão do lugar" })
        fireEvent.click(screen.getByRole("radio", { name: "Lista" }))
        await waitFor(() => expect(screen.queryByRole("complementary", { name: "Cartão do lugar" })).toBeNull())
    })

    it("com o mapa indisponível, a lista e os cartões continuam", async () => {
        fail[`/campaigns/c1/atlas/nodes/${ID(1)}`] = failure(500, "falhou")
        renderWithQueryClient(<JournalAtlas campaignId="c1" />)
        expect(await screen.findByText("Não foi possível carregar este mapa.")).toBeTruthy()
        fireEvent.click(within(screen.getByRole("navigation", { name: "Lugares do atlas" })).getByRole("button", { name: "Vallaki" }))
        expect(await screen.findByText("Sobre Vallaki.")).toBeTruthy()
    })

    it("o registro que deixou de ser liberado sai da tela", async () => {
        fail[`/campaigns/c1/atlas/places/${ID(12)}`] = failure(404, "não encontrado")
        renderWithQueryClient(<JournalAtlas campaignId="c1" />)
        fireEvent.click(await pinOf("Vallaki"))
        expect(await screen.findByText("Este registro não está mais disponível.")).toBeTruthy()
    })

    it("sem nada revelado, o jogador vê um atlas em branco sem ações de mestre", async () => {
        atlas = { canEdit: false, places: [], journeys: [] }
        renderWithQueryClient(<JournalAtlas campaignId="c1" />)
        expect(await screen.findByText("Os lugares aparecem aqui quando o mestre os revelar.")).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Criar o primeiro lugar" })).toBeNull()
    })

    it("o jogador não recebe ferramentas de edição", async () => {
        renderWithQueryClient(<JournalAtlas campaignId="c1" />)
        fireEvent.click(await pinOf("Vallaki"))
        await screen.findByText("Sobre Vallaki.")
        for (const name of ["Marcar", "Novo lugar"]) expect(screen.queryByRole("button", { name })).toBeNull()
        expect(screen.queryByRole("region", { name: "Editar lugar" })).toBeNull()
    })
})

describe("rotas", () => {
    const stops = [{ id: "a", entryId: ID(12), title: "Vallaki" }]
    const route = (id: string) => ({ journeyId: id, stops: [{ point: { x: 1, y: 1 }, numbers: [1], titles: ["Vallaki"] }], lines: [[{ x: 1, y: 1 }, { x: 9, y: 9 }]] })
    it("aberta por outra tela, mostra a rota pedida já com as paradas", async () => {
        atlas.journeys = [
            { id: "j1", kind: "traveled", name: "A chegada", color: "#fbbf24", stops },
            { id: "j2", kind: "planned", name: "O plano", color: "#60a5fa", stops },
        ]
        renderWithQueryClient(<Preparation start={{ mark: "journey:j2" }} />)
        const panel = within(await screen.findByRole("complementary", { name: "Rotas" }))
        expect(panel.getByRole("button", { name: /O plano.*Itinerário/ }).getAttribute("aria-expanded")).toBe("true")
        expect(panel.getByRole("button", { name: /A chegada.*percorrida/ }).getAttribute("aria-expanded")).toBe("false")
        expect(document.querySelector('[data-mark="journey:j2"]')?.textContent).toContain("O plano")
    })
    it("percorrida e planejada têm nome e traço próprios, e cada uma pode ser escondida", async () => {
        atlas.journeys = [
            { id: "j1", kind: "traveled", name: "A chegada", color: "#fbbf24", stops },
            { id: "j2", kind: "planned", name: "O plano", color: "#60a5fa", stops },
        ]
        maps[ID(1)]!.routes = [route("j1"), route("j2")]
        renderWithQueryClient(<JournalAtlas campaignId="c1" />)
        fireEvent.click(await screen.findByRole("button", { name: "Rotas" }))
        const panel = within(screen.getByRole("complementary", { name: "Rotas" }))
        expect(panel.getByText(/Rota percorrida · 1 parada/)).toBeTruthy()
        expect(panel.getByText(/Itinerário planejado · 1 parada/)).toBeTruthy()
        await waitFor(() => expect(canvas.current?.strokes).toContainEqual([10, 8]))
        fireEvent.click(panel.getByRole("button", { name: "Mostrar O plano no mapa" }))
        await act(async () => void canvas.current!.strokes.splice(0))
        act(() => canvas.current!.zoom(1.1))
        expect(canvas.current!.strokes.length).toBeGreaterThan(0)
        expect(canvas.current!.strokes).not.toContainEqual([10, 8])
    })

    it("tocar numa parada abre o cartão dela no lugar do painel", async () => {
        atlas.journeys = [{ id: "j1", kind: "traveled", name: "A chegada", color: "#fbbf24", stops: [{ id: "b", entryId: ID(13), title: "Estalagem" }] }]
        renderWithQueryClient(<JournalAtlas campaignId="c1" />)
        fireEvent.click(await screen.findByRole("button", { name: "Rotas" }))
        fireEvent.click(within(screen.getByRole("complementary", { name: "Rotas" })).getByRole("button", { name: /Estalagem/ }))
        const card = within(await screen.findByRole("complementary", { name: "Cartão do lugar" }))
        expect(await card.findByText("Sobre Estalagem.")).toBeTruthy()
        expect(card.getByRole("button", { name: "Entrar em Estalagem" })).toBeTruthy()
        expect(screen.queryByRole("complementary", { name: "Rotas" })).toBeNull()
    })

    it("a sugestão só vira parada quando o mestre aceita", async () => {
        asMaster()
        atlas.journeys = [{ id: "j1", kind: "traveled", name: "A chegada", color: "#fbbf24", stops: [], master: { revision: 4, visibility: secret, stops: [], traces: [], dismissed: [] } }]
        suggestions = [
            { key: "entry:1", source: "entry", entryId: ID(12), title: "Vallaki", reason: "A festa", when: "" },
            { key: "play:1", source: "play", entryId: ID(13), title: "Estalagem", reason: "Emboscada", when: "" },
        ]
        renderWithQueryClient(<Preparation />)
        fireEvent.click(await screen.findByRole("button", { name: "Rotas" }))
        fireEvent.click(await screen.findByRole("checkbox", { name: "Vallaki, A festa" }))
        expect(writes()).toHaveLength(0)
        fireEvent.click(screen.getByRole("button", { name: "Adicionar marcadas" }))
        await waitFor(() => expect(writes()).toHaveLength(1))
        expect(writes()[0]).toMatchObject({ method: "patch", url: "/campaigns/c1/atlas/journeys/j1", headers: { "If-Match": "4" }, data: { stops: [{ entryId: ID(12), source: { kind: "entry", key: "entry:1" } }] } })
    })
})

describe("edição do mestre", () => {
    it("marca um ponto; a falha mantém o desenho, e tentar de novo grava", async () => {
        asMaster()
        renderWithQueryClient(<Preparation />)
        await pinOf(/Vallaki/)
        fireEvent.keyDown(screen.getByRole("button", { name: "Marcar" }), { key: "Enter" })
        fireEvent.click(await screen.findByRole("menuitem", { name: "Ponto" }))
        const bar = within(await screen.findByRole("region", { name: "Desenho em andamento" }))
        await ready()
        tap(640, 120)
        fireEvent.change(bar.getByRole("textbox", { name: "Nome no mapa" }), { target: { value: "Moinho" } })
        http.request.mockRejectedValueOnce(failure(500, "falhou"))
        fireEvent.click(bar.getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(writes()).toHaveLength(1))
        await waitFor(() => expect((bar.getByRole("button", { name: "Salvar" }) as HTMLButtonElement).disabled).toBe(false))
        fireEvent.click(bar.getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(screen.queryByRole("region", { name: "Desenho em andamento" })).toBeNull())
        expect(writes()[1]).toMatchObject({ method: "post", url: `/campaigns/c1/atlas/nodes/${ID(1)}/marks`, data: { shape: "point", points: [{ x: 640, y: 120 }], label: "Moinho", entryId: null } })
    })

    it("a área pede três pontos, com o centro da tela como alternativa ao toque", async () => {
        asMaster()
        renderWithQueryClient(<Preparation />)
        await pinOf(/Vallaki/)
        await ready()
        fireEvent.keyDown(screen.getByRole("button", { name: "Marcar" }), { key: "Enter" })
        fireEvent.click(await screen.findByRole("menuitem", { name: "Área" }))
        const bar = within(await screen.findByRole("region", { name: "Desenho em andamento" }))
        const save = bar.getByRole("button", { name: "Salvar" }) as HTMLButtonElement
        await waitFor(() => expect(canvas.current!.tools.size).toBe(2))
        tap(10, 10)
        tap(200, 10)
        expect(save.disabled).toBe(true)
        fireEvent.click(bar.getByRole("button", { name: "Marcar o centro" }))
        expect(save.disabled).toBe(false)
        fireEvent.click(save)
        await waitFor(() => expect(writes()).toHaveLength(1))
        expect(writes()[0]!.data.points).toEqual([{ x: 10, y: 10 }, { x: 200, y: 10 }, { x: 500, y: 400 }])
    })

    it("abre a cena do lugar para preparar sem nenhum pedido de publicação", async () => {
        asMaster()
        cards[ID(12)] = { placeId: ID(2), master: { scenes: [{ id: ID(70), name: "Briga", revision: 1, thumbnailUrl: "/t", from: "atlas" }], planned: [], brief: "", suggestedMap: null } }
        renderWithQueryClient(<Preparation />)
        fireEvent.click(await pinOf(/Vallaki/))
        fireEvent.click(await screen.findByRole("button", { name: "Preparar Briga" }))
        expect(await screen.findByText(`Editor da cena ${ID(70)}`)).toBeTruthy()
        expect(writes()).toHaveLength(0)
    })

    it("a resposta perdida duas vezes não cria outra cena: reenviar abre a primeira", async () => {
        asMaster()
        const scenes = new Map<string, string>()
        let down = true
        http.request.mockImplementation(async ({ headers }: { headers: Record<string, string> }) => {
            const operation = headers["X-Operation"]!
            if (!scenes.has(operation)) {
                scenes.set(operation, ID(70 + scenes.size))
                atlas.places[1] = mastered(2, { revision: 8, scenes: 1 })
            }
            if (down) throw Object.assign(new Error("Network Error"), { isAxiosError: true })
            return ok({ id: ID(2), revision: 8, sceneId: scenes.get(operation) })
        })
        renderWithQueryClient(<Preparation start={{ atlas: ID(1), spot: ID(12) }} />)
        fireEvent.click(await screen.findByRole("button", { name: "Nova cena" }))
        const dialog = within(await screen.findByRole("dialog", { name: "Nova cena em Vallaki" }))
        fireEvent.click(await dialog.findByRole("button", { name: "Vallaki maior" }))
        const submit = dialog.getByRole("button", { name: "Criar e preparar" }) as HTMLButtonElement
        fireEvent.click(submit)
        await waitFor(() => expect(writes()).toHaveLength(2))
        await waitFor(() => expect(submit.disabled).toBe(false))
        down = false
        fireEvent.click(submit)
        expect(await screen.findByText(`Editor da cena ${ID(70)}`)).toBeTruthy()
        expect(scenes.size).toBe(1)
        expect(writes().map(({ headers }) => headers["If-Match"])).toEqual(["7", "7", "8"])
        // Confirmada, outra igual é um pedido novo.
        fireEvent.click(screen.getByRole("button", { name: "Nova cena" }))
        const again = within(await screen.findByRole("dialog", { name: "Nova cena em Vallaki" }))
        fireEvent.click(await again.findByRole("button", { name: "Vallaki maior" }))
        fireEvent.click(again.getByRole("button", { name: "Criar e preparar" }))
        await waitFor(() => expect(scenes.size).toBe(2))
    })

    it("se surgir um traçado com a confirmação aberta, ela mostra a contagem nova antes de apagar", async () => {
        asMaster()
        renderWithQueryClient(<Preparation start={{ atlas: ID(1), spot: ID(12) }} />)
        fireEvent.click(await screen.findByRole("button", { name: "Tirar do atlas" }))
        const dialog = within(await screen.findByRole("alertdialog", { name: "Tirar Vallaki do atlas?" }))
        expect(dialog.queryByText(/traçado/)).toBeNull()
        http.request.mockImplementationOnce(async () => {
            atlas.places[1] = mastered(2, { traces: 1 })
            throw failure(409, "Confira de novo", "PLACE_LOSS_CHANGED")
        })
        fireEvent.click(dialog.getByRole("button", { name: "Tirar do atlas" }))
        expect(await dialog.findByText("1 traçado de viagem desenhado neste mapa será apagado; as viagens e as paradas continuam")).toBeTruthy()
        await waitFor(() => expect((dialog.getByRole("button", { name: "Tirar do atlas" }) as HTMLButtonElement).disabled).toBe(false))
        fireEvent.click(dialog.getByRole("button", { name: "Tirar do atlas" }))
        await waitFor(() => expect(writes()).toHaveLength(2))
        expect(writes().map(({ data }) => data)).toEqual([{ marks: 1, traces: 0 }, { marks: 1, traces: 1 }])
    })

    it.each([
        ["Tirar imagem", "Tirar a imagem deste lugar?"],
        ["Tirar do atlas", "Tirar Vallaki do atlas?"],
    ])("“%s” diz antes quantos traçados se perdem", async (action, title) => {
        asMaster()
        atlas.places[1] = mastered(2, { marks: 0, traces: 2 })
        renderWithQueryClient(<Preparation start={{ atlas: ID(1), spot: ID(12) }} />)
        fireEvent.click(await screen.findByRole("button", { name: action }))
        const dialog = within(await screen.findByRole("alertdialog", { name: title }))
        expect(dialog.getByText("2 traçados de viagem desenhados neste mapa serão apagados; as viagens e as paradas continuam")).toBeTruthy()
        expect(writes()).toHaveLength(0)
    })

    it("a imagem de outras medidas só é salva depois da conferência", async () => {
        asMaster()
        renderWithQueryClient(<Preparation start={{ atlas: ID(1), spot: ID(12) }} />)
        fireEvent.click(await screen.findByRole("button", { name: "Trocar imagem" }))
        const dialog = within(await screen.findByRole("dialog"))
        fireEvent.click(await dialog.findByRole("button", { name: "Vallaki maior" }))
        http.request.mockRejectedValueOnce(failure(409, "Confira", "MAP_RESIZED"))
        fireEvent.click(dialog.getByRole("button", { name: "Usar este mapa" }))
        expect(await dialog.findByRole("img", { name: "1 itens sobre a imagem nova" })).toBeTruthy()
        expect(writes()[0]!.data).toEqual({ map: { mapId: ID(90), versionId: ID(91), adjust: false } })
        fireEvent.click(dialog.getByRole("button", { name: "Salvar com os itens assim" }))
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
        expect(writes()[1]!.data).toEqual({ map: { mapId: ID(90), versionId: ID(91), adjust: true } })
    })

    it("“Alguns” só é gravado com ao menos um destinatário", async () => {
        asMaster()
        renderWithQueryClient(<Preparation start={{ atlas: ID(1), spot: ID(13) }} />)
        const group = within(await screen.findByRole("group", { name: "Quem vê este lugar" }))
        fireEvent.click(group.getByText("Destinatários"))
        expect(writes()).toHaveLength(0)
        fireEvent.click(group.getByRole("checkbox", { name: "Bia" }))
        await waitFor(() => expect(writes()).toHaveLength(1))
        expect(writes()[0]).toMatchObject({ url: `/campaigns/c1/atlas/nodes/${ID(3)}`, headers: { "If-Match": "7" }, data: { visibility: { mode: "members", memberIds: ["m2"] } } })
    })

    it("“Ver como” pede a leitura daquele jogador e desliga a edição", async () => {
        asMaster()
        renderWithQueryClient(<Preparation />)
        await pinOf(/Vallaki/)
        fireEvent.click(screen.getByRole("combobox", { name: "Ver como" }))
        fireEvent.click(await screen.findByText("Ver como Bia"))
        expect(await screen.findByText(/exatamente o que Bia recebe/)).toBeTruthy()
        await waitFor(() => expect(http.get).toHaveBeenCalledWith("/campaigns/c1/atlas", expect.objectContaining({ params: { as: "m2" } })))
        await pinOf(/Vallaki/)
        expect(screen.queryByRole("button", { name: "Novo lugar" })).toBeNull()
    })
})

it("a posição do atlas vai e volta pela URL", () => {
    const query = preparationQuery({ ...PREPARATION_START, area: "atlas", atlas: ID(1), spot: ID(12) })
    expect(parsePreparation(new URLSearchParams(query))).toMatchObject({ area: "atlas", atlas: ID(1), spot: ID(12) })
    expect(parsePreparation(new URLSearchParams("area=atlas&lugar=x&ponto=1"))).toMatchObject({ atlas: null, spot: null })
})

describe("montagem pela IA", () => {
    const button = (name: string | RegExp) => screen.findByRole("button", { name })
    const doubt = (over: Partial<AssemblyReviewDto> & { kind: string }) => ({ id: `r-${over.kind}`, title: "Porão", entryId: ID(14), ...over }) as AssemblyReviewDto
    const review = async (...items: AssemblyReviewDto[]) => {
        asMaster()
        assembly = { ...assembly, state: "ready", revision: 4, review: items }
        renderWithQueryClient(<Preparation />)
        fireEvent.click(await button(`${items.length} para revisar`))
        return screen.findAllByTestId("atlas-review-item")
    }

    it("no atlas vazio, montar é o caminho principal e mostra a estimativa antes de cobrar", async () => {
        atlas = { canEdit: true, places: [], journeys: [] }
        renderWithQueryClient(<Preparation />)
        await screen.findByText("O atlas ainda está em branco")
        await button("Criar à mão")
        fireEvent.click((await screen.findAllByRole("button", { name: "Montar atlas com IA" })).at(-1)!)
        const dialog = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"))
        expect(await within(dialog).findByText(/Custo estimado: .*em 10 chamadas de IA/)).toBeTruthy()
        expect(dialog.textContent).toContain("40 locais do diário para situar")
        expect(writes()).toEqual([])
        fireEvent.click(within(dialog).getByRole("button", { name: "Montar atlas" }))
        await waitFor(() => expect(writes()).toEqual([expect.objectContaining({ method: "post", url: "/campaigns/c1/atlas/assembly", data: { estimate: "e1" } })]))
        expect(writes()[0]!.headers).not.toHaveProperty("If-Match")
    })

    it("se o trabalho mudou desde a estimativa, mostra o custo de agora e pede para confirmar de novo", async () => {
        atlas = { canEdit: true, places: [], journeys: [] }
        renderWithQueryClient(<Preparation />)
        fireEvent.click((await screen.findAllByRole("button", { name: "Montar atlas com IA" })).at(-1)!)
        await screen.findByText(/em 10 chamadas de IA/)
        http.request.mockImplementationOnce(async () => {
            estimate = { ...estimate, places: 55, calls: 14, reference: "e2" }
            throw failure(409, "O que a IA vai ler mudou.", "ESTIMATE_CHANGED")
        })
        fireEvent.click(await button("Montar atlas"))
        expect(await screen.findByText(/em 14 chamadas de IA/)).toBeTruthy()
        expect(writes()).toHaveLength(1)
        fireEvent.click(await button("Montar atlas"))
        await waitFor(() => expect(writes().at(-1)!.data).toEqual({ estimate: "e2" }))
    })

    it("um lugar que nenhum texto situa explica isso e aceita ficar no nível principal", async () => {
        const [item] = await review(doubt({ kind: "parent", title: "Baróvia", entryId: ID(11), reason: "unplaced", options: [] }))
        expect(item!.textContent).toContain("Os textos não dizem onde ele fica")
        fireEvent.click(within(item!).getByRole("button", { name: "Baróvia fica no nível principal" }))
        await waitFor(() => expect(writes()).toEqual([expect.objectContaining({ url: "/campaigns/c1/atlas/assembly/review", data: { id: "r-parent", action: "accept", target: null } })]))
    })

    it("sem a IA, o atlas vazio continua sendo criado à mão", async () => {
        atlas = { canEdit: true, places: [], journeys: [] }
        assembly.ai = { text: false, vision: false }
        renderWithQueryClient(<Preparation />)
        await button("Criar o primeiro lugar")
        expect(screen.queryByRole("button", { name: /Montar atlas/ })).toBeNull()
    })

    it("em andamento, diz a etapa e deixa parar", async () => {
        asMaster()
        assembly = { ...assembly, state: "running", revision: 2, progress: { stage: "reading", done: 2, total: 7 } }
        renderWithQueryClient(<Preparation />)
        expect(await screen.findByText(/Lendo os mapas \(3 de 7\)…/)).toBeTruthy()
        expect(screen.queryByRole("button", { name: /com IA/ })).toBeNull()
        fireEvent.click(await button("Parar"))
        await waitFor(() => expect(writes()).toEqual([expect.objectContaining({ method: "delete", url: "/campaigns/c1/atlas/assembly" })]))
    })

    it("uma falha explica o motivo e oferece tentar de novo", async () => {
        asMaster()
        assembly = { ...assembly, state: "failed", revision: 3, failure: "A IA não respondeu." }
        renderWithQueryClient(<Preparation />)
        expect(await screen.findByText("A IA não respondeu.")).toBeTruthy()
        fireEvent.click(await button("Tentar de novo"))
        // O pedido só é liberado depois da estimativa.
        await screen.findByText(/Custo estimado/)
        fireEvent.click(await button("Montar atlas"))
        await waitFor(() => expect(writes()[0]?.headers).toMatchObject({ "If-Match": "3" }))
    })

    it("cada dúvida mostra o motivo e se resolve com um toque", async () => {
        const items = await review(
            doubt({ kind: "parent", reason: "ambiguous", options: [{ entryId: ID(12), title: "Vallaki" }] }),
            doubt({ kind: "map", id: "page|x", title: "Livro, Página 10", source: { materialId: "m", version: 1, page: 10 }, options: [], name: "", failure: "A leitura foi interrompida.", charged: true } as never),
        )
        expect(items[0]!.textContent).toContain("mais de um lugar")
        fireEvent.click(within(items[0]!).getByRole("button", { name: "Porão fica em Vallaki" }))
        await waitFor(() => expect(writes()).toEqual([expect.objectContaining({ url: "/campaigns/c1/atlas/assembly/review", data: { id: "r-parent", action: "accept", target: ID(12) } })]))
        // Ler de novo pode ser cobrado: só depois de confirmar.
        fireEvent.click(await button("Ler de novo Livro, Página 10"))
        expect(await screen.findByText(/pode gerar outra cobrança/)).toBeTruthy()
        expect(writes()).toHaveLength(1)
        fireEvent.click(await button("Ler de novo"))
        await waitFor(() => expect(writes().at(-1)!.data).toEqual({ id: "page|x", action: "retry" }))
    })

    it("um ponto incerto abre no mapa dele e só é salvo onde o mestre marcar", async () => {
        const [item] = await review(doubt({ kind: "point", placeId: ID(1), placeTitle: "Baróvia", read: "", point: null }))
        fireEvent.click(within(item!).getByRole("button", { name: "Posicionar Porão" }))
        await ready()
        tap(400, 300)
        fireEvent.click(await button(/^Salvar/))
        await waitFor(() => expect(writes()).toEqual([expect.objectContaining({ method: "post", url: `/campaigns/c1/atlas/nodes/${ID(1)}/marks`, data: expect.objectContaining({ entryId: ID(14), shape: "point" }) })]))
    })

    it("o que mudou depois da confirmação espera outra, com o custo de agora", async () => {
        asMaster()
        assembly = { ...assembly, state: "ready", revision: 2, left: { places: 0, maps: 0, texts: 2 } }
        estimate = { ...estimate, places: 2, pages: 0, maps: 0, calls: 1 }
        renderWithQueryClient(<Preparation />)
        await screen.findByText("2 textos novos ou alterados esperam sua confirmação do custo.")
        fireEvent.click(screen.getByRole("button", { name: "Continuar" }))
        await screen.findByText(/Custo estimado: .*em 1 chamada de IA/)
        expect(writes()).toEqual([])
    })

    it("“Ver como jogador” não mostra nada da montagem", async () => {
        asMaster()
        assembly = { ...assembly, state: "failed", revision: 3, failure: "A IA não respondeu.", review: [doubt({ kind: "new" })] }
        renderWithQueryClient(<JournalAtlas campaignId="c1" />)
        await items()
        expect(screen.queryByText(/para revisar/)).toBeNull()
        expect(http.get.mock.calls.some(([url]) => String(url).includes("assembly"))).toBe(false)
    })
})

describe("coleta da abertura", () => {
    const opened = () => {
        const { visit, measured } = visiting({ area: "atlas", view: "atlas" })
        renderWithQueryClient(
            <PreparationVisitContext.Provider value={visit}>
                <Preparation />
            </PreparationVisitContext.Provider>,
        )
        return measured
    }

    it("o atlas só está aberto quando a imagem do mapa aparece", async () => {
        asMaster()
        let appear = () => {}
        vi.spyOn(HTMLImageElement.prototype, "decode").mockReturnValue(new Promise<void>((resolve) => (appear = resolve)))
        const measured = opened()
        await items()
        expect(measured()).toEqual([])
        await act(async () => appear())
        await waitFor(() => expect(measured()).toEqual(["preparation.atlas.open/ok"]))
    })

    it("num mapa grande, a miniatura da mesma imagem já libera a câmera e as marcas", async () => {
        asMaster()
        maps[ID(1)]!.image = { width: 8000, height: 4000, key: "k1" }
        const reads = new Map<string, () => void>()
        vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(function (this: HTMLImageElement) {
            return new Promise((resolve) => reads.set(this.getAttribute("src")!, resolve))
        })
        const measured = opened()
        await items()
        await waitFor(() => expect(reads.size).toBe(2))
        const [mini, original] = [true, false].map((small) => [...reads.keys()].find((url) => url.includes("thumbnail=1") === small)!)
        const at = new URL(mini, "http://x")
        at.searchParams.delete("thumbnail")
        expect(at.pathname + at.search).toBe(original)
        expect(canvas.current).toBeNull()

        await act(async () => reads.get(mini)!())
        const before = canvas.current!.camera().zoom
        fireEvent.click(screen.getByRole("button", { name: "Aproximar" }))
        expect(canvas.current!.camera().zoom).toBeGreaterThan(before)
        fireEvent.keyDown(screen.getByRole("button", { name: "Marcar" }), { key: "Enter" })
        fireEvent.click(await screen.findByRole("menuitem", { name: "Ponto" }))
        const bar = within(await screen.findByRole("region", { name: "Desenho em andamento" }))
        await ready()
        tap(640, 120)
        fireEvent.change(bar.getByRole("textbox", { name: "Nome no mapa" }), { target: { value: "Moinho" } })
        fireEvent.click(bar.getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(writes()[0]).toMatchObject({ data: { shape: "point", points: [{ x: 640, y: 120 }] } }))
        await waitFor(() => expect(measured()).toEqual(["preparation.atlas.open/ok"]))
    })

    describe("nova tentativa", () => {
        const url = (key: string, small: boolean) => `/${ID(1)}/image?v=${key}${small ? "&thumbnail=1" : ""}`
        let reads: string[]
        let broken: Set<string>
        const count = (key: string, small = false) => reads.filter((src) => src.endsWith(url(key, small))).length
        beforeEach(() => {
            reads = []
            broken = new Set()
            maps[ID(1)]!.image = { width: 8000, height: 4000, key: "k1" }
            vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(async function (this: HTMLImageElement) {
                const src = this.getAttribute("src")!
                reads.push(src)
                if ([...broken].some((end) => src.endsWith(end))) throw new Error("404")
            })
        })

        it.each([
            ["com a miniatura antiga na tela", [false], "O mapa está em qualidade reduzida."],
            ["sem nenhuma imagem", [false, true], "Não foi possível abrir o mapa."],
        ])("%s, abre a imagem trocada sem aviso em tempo real", async (_, lost, notice) => {
            for (const small of lost) broken.add(url("k1", small))
            renderWithQueryClient(<JournalAtlas campaignId="c1" />)
            await screen.findByText(notice)
            maps[ID(1)] = { ...maps[ID(1)]!, image: { width: 6000, height: 3000, key: "k2" } }
            fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }))
            await waitFor(() => expect([count("k2"), count("k2", true)]).toEqual([1, 1]))
            await waitFor(() => expect(canvas.current?.camera()).toEqual(fitToViewport(VIEW, { width: 6000, height: 3000 })))
            expect(screen.queryByText(notice)).toBeNull()
            expect([count("k1"), count("k1", true)]).toEqual([1, 1])
        })

        it.each([
            ["a mesma imagem", false],
            ["a consulta também em falha", true],
        ])("com %s, relê o original sem trocar o mapa aberto", async (_, offline) => {
            broken.add(url("k1", false))
            renderWithQueryClient(<JournalAtlas campaignId="c1" />)
            await screen.findByText("O mapa está em qualidade reduzida.")
            const opened = canvas.current
            broken.clear()
            if (offline) fail[`/campaigns/c1/atlas/nodes/${ID(1)}`] = failure(500, "falhou")
            fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }))
            await waitFor(() => expect(count("k1")).toBe(2))
            await waitFor(() => expect(screen.queryByText("O mapa está em qualidade reduzida.")).toBeNull())
            expect(count("k1", true)).toBe(1)
            expect(canvas.current).toBe(opened)
        })
    })

    it.each(["botão", "volta da rede"])("a consulta sem resposta expira, e a nova tentativa pelo %s abre a imagem atual", async (way) => {
        maps[ID(1)]!.image = { width: 8000, height: 4000, key: "k1" }
        const reads: string[] = []
        vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(async function (this: HTMLImageElement) {
            const src = this.getAttribute("src")!
            reads.push(src)
            if (src.endsWith("v=k1")) throw new Error("404")
        })
        const originals = (key: string) => reads.filter((src) => src.endsWith(`v=${key}`)).length
        renderWithQueryClient(<JournalAtlas campaignId="c1" />)
        await screen.findByText("O mapa está em qualidade reduzida.")
        const button = () => screen.getByRole("button", { name: "Tentar novamente" }) as HTMLButtonElement
        const answer = http.get.getMockImplementation()!
        let signal: AbortSignal | undefined
        http.get.mockImplementation((url: string, config: { signal: AbortSignal }) => {
            if (!url.endsWith(`/nodes/${ID(1)}`)) return answer(url, config)
            signal = config.signal
            return new Promise(() => {})
        })
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
        try {
            fireEvent.click(button())
            await act(() => vi.advanceTimersByTimeAsync(9_000))
            expect([button().disabled, signal?.aborted, originals("k1")]).toEqual([true, false, 1])
            await act(() => vi.advanceTimersByTimeAsync(2_000))
        } finally {
            vi.useRealTimers()
        }
        expect(originals("k1")).toBe(2)
        await waitFor(() => expect(button().disabled).toBe(false))
        const stuck = signal

        http.get.mockImplementation(answer)
        maps[ID(1)] = { ...maps[ID(1)]!, image: { width: 6000, height: 3000, key: "k2" } }
        if (way === "botão") fireEvent.click(button())
        else fireEvent(window, new Event("online"))
        await waitFor(() => expect(originals("k2")).toBe(1))
        await waitFor(() => expect(screen.queryByText("O mapa está em qualidade reduzida.")).toBeNull())
        expect(originals("k1")).toBe(2)
        expect(stuck?.aborted).toBe(true)
    })

    it("o prazo da tentativa não derruba a consulta mais nova, pedida por um aviso em tempo real", async () => {
        maps[ID(1)]!.image = { width: 8000, height: 4000, key: "k1" }
        const reads: string[] = []
        vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(async function (this: HTMLImageElement) {
            const src = this.getAttribute("src")!
            reads.push(src)
            if (src.endsWith("v=k1")) throw new Error("404")
        })
        const originals = (key: string) => reads.filter((src) => src.endsWith(`v=${key}`)).length
        let client!: QueryClient
        const Client = () => {
            const current = useQueryClient()
            useEffect(() => void (client = current), [current])
            return null
        }
        renderWithQueryClient(<><Client /><JournalAtlas campaignId="c1" /></>)
        await screen.findByText("O mapa está em qualidade reduzida.")
        const answer = http.get.getMockImplementation()!
        const pending: { signal: AbortSignal; resolve: (value: unknown) => void }[] = []
        http.get.mockImplementation((url: string, config: { signal: AbortSignal }) =>
            url.endsWith(`/nodes/${ID(1)}`) ? new Promise((resolve) => pending.push({ signal: config.signal, resolve })) : answer(url, config),
        )
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
        try {
            fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }))
            await act(() => vi.advanceTimersByTimeAsync(9_000))
            await act(async () => void client.invalidateQueries({ queryKey: campaignAtlasKey("u-ana", "c1") }))
            expect(pending.map(({ signal }) => signal.aborted)).toEqual([true, false])
            await act(() => vi.advanceTimersByTimeAsync(2_000))
        } finally {
            vi.useRealTimers()
        }
        expect(originals("k1")).toBe(2)
        expect(pending[1]!.signal.aborted).toBe(false)

        await act(async () => pending[1]!.resolve(ok({ ...maps[ID(1)]!, image: { width: 6000, height: 3000, key: "k2" } })))
        await waitFor(() => expect(originals("k2")).toBe(1))
        await waitFor(() => expect(screen.queryByText("O mapa está em qualidade reduzida.")).toBeNull())
        expect(pending).toHaveLength(2)
    })

    it("a imagem que não abre é uma abertura que falhou", async () => {
        asMaster()
        vi.spyOn(HTMLImageElement.prototype, "decode").mockRejectedValue(new Error("quebrada"))
        const measured = opened()
        await waitFor(() => expect(measured()).toEqual(["preparation.atlas.open/error"]))
    })

    it("sem mapa nenhum, a lista já é o atlas aberto", async () => {
        asMaster()
        atlas = { ...atlas, places: [] }
        const measured = opened()
        await waitFor(() => expect(measured()).toEqual(["preparation.atlas.open/ok"]))
    })
})
