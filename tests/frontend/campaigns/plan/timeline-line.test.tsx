/** @vitest-environment happy-dom */
import { useLayoutEffect, useMemo, useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { flowState, setViewport } from "../../../helpers/xyflow"
import { add, connect, nameOf, P, plan } from "../../../backend/campaigns/plan/build"
import { row as change } from "../../../backend/campaigns/session-routes/build"
import { emptyRoute } from "@/features/campaigns/session-routes/types"
import { noRoutes, routesDto } from "../routes/build"
import { noDivergences } from "./divergences"
import type { Campaign } from "@/features/campaigns/types"
import type { CampaignPlanDto, PlanContent } from "@/features/campaigns/plan/types"
import type { PlanCommand } from "@/features/campaigns/plan/schema"
import { applyPlan } from "@/features/campaigns/plan/commands"
import { planIssues } from "@/features/campaigns/plan/reachability"
import { parsePreparation, preparationQuery, type PreparationLocation } from "@/features/campaigns/world/links"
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
const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign

let server: CampaignPlanDto
let location: PreparationLocation
let width: number
let height: number
/** Avisa que o tamanho mudou: o happy-dom não mede nada. */
const watchers = new Set<() => void>()
class Observer {
    constructor(private readonly run: () => void) {}
    observe = () => void watchers.add(this.run)
    unobserve = () => {}
    disconnect = () => void watchers.delete(this.run)
}
const resizeTo = (next: number) => {
    height = next
    for (const run of [...watchers]) run()
}
/** Os quadros da animação passam a andar só quando o teste manda. */
const holdFrames = () => {
    const queue = new Map<number, FrameRequestCallback>()
    let [last, clock] = [0, 0]
    vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => (queue.set(++last, run), last))
    vi.stubGlobal("cancelAnimationFrame", (id: number) => void queue.delete(id))
    const tick = (ms: number) => {
        clock += ms
        const due = [...queue.values()]
        queue.clear()
        act(() => due.forEach((run) => run(clock)))
    }
    return {
        tick,
        pending: () => queue.size > 0,
        /** Anda até não sobrar quadro pedido. */
        finish: () => {
            for (let n = 0; queue.size && n < 20; n++) tick(1000)
            expect(queue.size, "a animação termina").toBe(0)
        },
    }
}
const serve = (content: PlanContent) => (server = { ...server, ...content, issues: planIssues(content) })

/** Uma sessão com cinco cenas; depois dela, ponte ou floresta até o castelo, e uma caverna sem volta. */
const story = () =>
    plan(
        add("Partida", "chapter"),
        add("Encontro", "session", "Partida", { status: "prepared", summary: "O grupo se conhece." }),
        ...[1, 2, 3, 4, 5].map((n) => add(`Cena ${n}`, "scene", "Encontro", n === 4 ? { involved: [E(1)] } : {})),
        add("Vila", "session", "Partida"),
        add("Travessia", "chapter"),
        add("Ponte", "session", "Travessia"),
        add("Floresta", "session", "Travessia"),
        add("Caverna", "session", "Travessia"),
        add("Chegada", "chapter"),
        add("Castelo", "session", "Chegada"),
        connect("Vila", "Ponte", "Pela ponte"),
        connect("Vila", "Floresta", "Pela floresta"),
        connect("Vila", "Caverna", "Pela caverna"),
        connect("Ponte", "Castelo"),
        connect("Floresta", "Castelo"),
    )

afterEach(() => void vi.unstubAllGlobals())
beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    setViewport.calls = []
    flowState.transform = [0, 0, 1]
    width = 1200
    height = 600
    watchers.clear()
    vi.stubGlobal("ResizeObserver", Observer)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width)
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => height)
    server = { ...plan(), campaignId: "c1", revision: 4, canEdit: true, originalVersion: 1, facts: [], entries: [{ id: E(1), kind: "npc", title: "Bartolomeu", portraitUrl: null } as CampaignPlanDto["entries"][number]], scenes: [], images: [], issues: [] }
    serve(story())
    http.get.mockImplementation(async (url: string) => {
        if (url === "/campaigns/c1/plan") return ok(server)
        if (url === "/campaigns/c1/divergences") return ok(noDivergences())
        if (url.includes("/session-routes/")) return ok(routesDto({ script: { scenes: [], blocks: [] } }))
        if (url === "/campaigns/c1/chapters") return ok({ campaignId: "c1", canEdit: true, ai: { available: true, reason: null }, pacing: null, recent: null, party: null, runs: [] })
        if (url.endsWith("/plan/versions")) return ok([{ version: 1, kind: "original", name: "", createdAt: "2026-12-01T12:00:00Z", counts: { chapter: 1 } }])
        if (url.endsWith("/plan/versions/1")) return ok({ version: 1, kind: "original", name: "", createdAt: "2026-12-01T12:00:00Z", counts: { chapter: 1 }, ...plan(add("Rascunho", "chapter")), entries: [], facts: [], scenes: [], images: [] })
        return ok({ items: [], more: false })
    })
    http.post.mockImplementation(async (_url: string, body: { commands: PlanCommand[] }) => {
        serve(applyPlan(server, body.commands))
        server = { ...server, revision: server.revision + 1 }
        return ok({ ...server, savedRevision: server.revision })
    })
})

function Screen({ start, as }: { start: string; as: Campaign }) {
    const [now, setNow] = useState(() => parsePreparation(new URLSearchParams(start)))
    useLayoutEffect(() => {
        location = now
    }, [now])
    const navigation = useMemo(() => ({ location: now, go: (next: Partial<PreparationLocation>) => setNow((before) => ({ ...before, ...next })), windowed: false }), [now])
    return <TimelineView campaign={as} navigation={navigation} active />
}
async function open(start = "visao=linha", as = campaign) {
    renderWithQueryClient(<Screen start={start} as={as} />)
    await screen.findByRole("group", { name: "Como ver o plano" })
}
/** Uma decisão com dez rotas que se reencontram. */
const tenRoutes = () => {
    const names = Array.from({ length: 10 }, (_, n) => `r${n}`)
    return plan(add("cap", "chapter"), ...["início", ...names, "fim"].map((name) => add(name, "session", "cap")), ...names.flatMap((name) => [connect("início", name), connect(name, "fim")]))
}
/** Onde o ponto está na tela, na vertical. */
const heightOf = (name: string) => {
    const [, y] = /translate\(.+px, (.+)px\)/.exec(point(name).parentElement!.style.transform)!
    return Number(y) + Number.parseFloat(point(name).style.top)
}
const surface = () => screen.getByTestId("timeline-line")
const point = (name: string) => document.querySelector<HTMLElement>(`[data-line-mark="${P(name)}"]`)!
const points = () => [...document.querySelectorAll<HTMLElement>("[data-line-mark]")].map((item) => nameOf(item.dataset.lineMark!))
const preview = () => screen.queryByTestId("line-preview")
const inside = () => within(screen.getByTestId("line-preview"))
const camera = () => [surface().dataset.x, surface().dataset.scale, surface().dataset.y]
const mode = (name: string) => fireEvent.click(within(screen.getByRole("group", { name: "Como ver o plano" })).getByRole("button", { name }))
const tap = (name: string) => fireEvent.click(point(name), { detail: 1 })
const mouse = { pointerType: "mouse" }
/** O WheelEvent do happy-dom não tem coordenadas. */
const wheel = (deltaY: number, clientX = 60, clientY = 300) => act(() => void screen.getByRole("application").dispatchEvent(Object.assign(new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true }), { clientX, clientY })))
/** Arrasta o fundo; o clique que o navegador manda no fim não conta. */
const slide = (dx: number, dy: number) => {
    const target = screen.getByRole("application")
    const pointer = { button: 0, isPrimary: true, pointerId: 1, pointerType: "mouse" }
    fireEvent.pointerDown(target, { ...pointer, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(target, { ...pointer, clientX: dx, clientY: dy })
    fireEvent.pointerUp(target, { ...pointer, clientX: dx, clientY: dy })
    fireEvent.click(target, { detail: 1 })
}

describe("Linha — desenho", () => {
    it("mostra a campanha inteira ao abrir, com capítulos, rotas e a terceira rota encerrada", async () => {
        await open()
        expect(points()).toEqual(expect.arrayContaining(["Encontro", "Vila", "Ponte", "Floresta", "Caverna", "Castelo"]))
        expect(points().filter((name) => name === "Castelo")).toHaveLength(1)
        for (const title of ["Partida", "Travessia", "Chegada"]) expect(screen.getByRole("button", { name: `Capítulo ${title}` })).toBeTruthy()
        const links = [...document.querySelectorAll<SVGElement>("[data-link]")].map((item) => item.dataset.link)
        expect(links).toContain(`${P("Floresta")}>${P("Castelo")}`)
        expect(links.some((id) => id?.startsWith(P("Caverna")))).toBe(false)
        expect(within(screen.getByRole("list", { name: "Legenda" })).getByText("Caminho percorrido")).toBeTruthy()
        expect(point("Vila").getAttribute("aria-label")).toBe("Sessão Vila, em Partida, Sugerido, 3 rotas: Pela ponte; Pela floresta; Pela caverna")
    })

    it("o zoom só muda a densidade: as cenas aparecem ao aproximar e o traçado continua completo", async () => {
        width = 390
        await open()
        const links = () => document.querySelectorAll("[data-link]").length
        const all = links()
        expect(points()).not.toContain("Cena 1")
        wheel(-600)
        expect(points()).toContain("Cena 1")
        wheel(5000)
        expect(points()).not.toContain("Cena 1")
        expect(links()).toBe(all)
    })

    it("dez rotas cabem na altura ao abrir e ao ajustar, e o que não cabe ao dedo vira “10 rotas”", async () => {
        serve(tenRoutes())
        await open()
        const all = ["início", ...Array.from({ length: 10 }, (_, n) => `r${n}`), "fim"]
        const fits = () => all.every((name) => heightOf(name) > 14 && heightOf(name) < height - 14)
        expect(fits()).toBe(true)
        const opening = camera()
        for (let i = 0; i < 4; i++) {
            const before = Number(surface().dataset.scale)
            fireEvent.click(screen.getByRole("button", { name: "Aproximar" }))
            await waitFor(() => expect(Number(surface().dataset.scale)).toBeGreaterThan(before))
            await waitFor(() => expect(Number(surface().dataset.scale)).toBeCloseTo(Math.min(96, before * 1.5), 5))
            if (Number(surface().dataset.scale) === 96) break
        }
        expect(Number(surface().dataset.lane)).toBeCloseTo(88)
        fireEvent.click(screen.getByRole("button", { name: "Ajustar à tela" }))
        await waitFor(() => expect(camera()).toEqual(opening))
        expect(fits()).toBe(true)
    })

    it("sem altura para tocar em cada rota, elas viram um ponto com a conta", async () => {
        height = 320
        serve(tenRoutes())
        await open()
        expect(points()).not.toContain("r5")
        expect(point("início").textContent).toContain("10 rotas")
    })

    it("marca as cenas do caminho de duração à vista, sem mover a câmera (DND-175)", async () => {
        const answer = http.get.getMockImplementation()!
        const essential = { ...emptyRoute(120), scenes: [change("Cena 2", "skip", { transition: "x" })] }
        const scenes = [1, 2, 3, 4, 5].map((n) => ({ id: P(`Cena ${n}`), title: `Cena ${n}`, summary: "", involved: [] }))
        http.get.mockImplementation(async (url: string) => (url === `/campaigns/c1/session-routes/${P("Encontro")}` ? ok(routesDto({ script: { scenes, blocks: [] } }, { ...noRoutes(), routes: { essential, extended: emptyRoute(300) }, applied: { key: "essential", plan: essential } })) : answer(url)))
        await open(`visao=linha&item=${P("Cena 2")}`)
        await waitFor(() => expect(point("Cena 2").getAttribute("aria-label")).toContain(", pulada neste caminho"))
        expect(point("Cena 2").querySelector("[data-route-mode=skip]")).toBeTruthy()
        expect(point("Cena 1").querySelector("[data-route-mode]")).toBeNull()
        const before = camera()
        fireEvent.click(within(screen.getByRole("group", { name: "Caminho de duração" })).getByRole("button", { name: /Planejado/ }))
        await waitFor(() => expect(point("Cena 2").getAttribute("aria-label")).not.toContain("neste caminho"))
        expect(camera()).toEqual(before)
    })

    it("o filtro apaga sem tirar da linha", async () => {
        await open(`visao=linha&entidade=${E(1)}&item=${P("Cena 4")}`)
        expect(point("Cena 4").dataset.dimmed).toBeUndefined()
        expect(point("Castelo").dataset.dimmed).toBe("true")
        expect(document.querySelectorAll("[data-link]").length).toBeGreaterThan(8)
    })

    it("plano vazio, versão antiga e campanha arquivada", async () => {
        await open("visao=linha", { ...campaign, status: "archived" })
        expect(screen.getByText(/Campanha arquivada/)).toBeTruthy()
        fireEvent.contextMenu(point("Vila"))
        expect(await screen.findByRole("menuitem", { name: "Abrir detalhes" })).toBeTruthy()
        expect(screen.queryByRole("menuitem", { name: "Excluir…" })).toBeNull()
        fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" })
        fireEvent.click(screen.getByRole("button", { name: "Versões" }))
        fireEvent.click(await screen.findByRole("button", { name: /^Ver Plano original/ }))
        await waitFor(() => expect(points()).toEqual(["Rascunho"]))
        fireEvent.click(screen.getByRole("button", { name: "Voltar ao plano atual" }))
        await waitFor(() => expect(points()).toContain("Vila"))
    })

    it("sem nada no plano, convida a começar", async () => {
        serve(plan())
        await open()
        expect(screen.getByRole("button", { name: "Criar primeiro capítulo" })).toBeTruthy()
        expect(screen.queryByTestId("timeline-line")).toBeNull()
    })
})

describe("Linha — prévia", () => {
    it("sessão com cinco cenas: três, “Ver mais 2”, abrir uma e voltar ao mesmo trecho e foco", async () => {
        await open()
        const before = camera()
        tap("Encontro")
        const rows = () => [...screen.getByTestId("line-preview").querySelectorAll("li")].map((row) => row.textContent!.replace("Sugerido", ""))
        expect(rows()).toEqual(["Cena 1", "Cena 2", "Cena 3"])
        const connectors = () => [...screen.getByTestId("line-preview").querySelectorAll("li")].map((row) => row.querySelector("[data-connector]") !== null)
        expect(connectors(), "cada cena se liga à anterior").toEqual([false, true, true])
        fireEvent.click(inside().getByRole("button", { name: "Ver mais 2" }))
        expect(rows()).toEqual(["Cena 1", "Cena 2", "Cena 3", "Cena 4", "Cena 5"])
        expect(connectors()).toEqual([false, true, true, true, true])
        expect(document.activeElement?.textContent).toContain("Cena 4")
        fireEvent.click(inside().getByRole("button", { name: /Cena 5/ }))
        expect(location.item).toBe(P("Cena 5"))
        const panel = screen.getByTestId("plan-item-panel")
        fireEvent.click(within(panel).getByLabelText("Resumo"))
        expect(preview()).toBeTruthy()
        fireEvent.keyDown(panel, { key: "Escape" })
        await waitFor(() => expect(document.activeElement?.textContent).toContain("Cena 5"))
        expect(document.activeElement?.closest("[data-testid=line-preview]")).toBeTruthy()
        expect(location.item).toBeNull()
        await waitFor(() => expect(camera()).toEqual(before))
        expect(http.post).not.toHaveBeenCalled()
    })

    it("a decisão lista opções, destinos e o passo seguinte, e realça a rota apontada", async () => {
        await open()
        tap("Vila")
        expect(preview()!.querySelector("[data-connector]"), "alternativas não são uma sequência").toBeNull()
        const option = inside().getByRole("button", { name: /Pela ponte/ })
        expect(option.textContent).toBe("Pela pontePonteDepois: Castelo")
        fireEvent.focus(option)
        expect([...document.querySelectorAll<SVGElement>("[data-lit]")].map((item) => item.dataset.link)).toEqual([`${P("Vila")}>${P("Ponte")}`, `${P("Ponte")}>${P("Castelo")}`])
        fireEvent.click(option)
        expect(location.item).toBe(P("Ponte"))
    })

    it("alternativa sem destino e item sem conteúdo", async () => {
        serve(plan(add("cap", "chapter"), add("Marco", "milestone", "cap", { milestone: { conditions: [], choices: [{ id: P("fugir"), text: "Fugir", entryIds: [], targetId: null }], consequences: [] } }), add("Festa", "session", "cap", { summary: "Todos dançam." })))
        await open()
        tap("Marco")
        expect(inside().getByText("Destino não definido")).toBeTruthy()
        tap("Festa")
        expect(inside().getByText("Todos dançam.")).toBeTruthy()
        fireEvent.click(inside().getByRole("button", { name: "Abrir detalhes" }))
        expect(location.item).toBe(P("Festa"))
    })

    it("o mouse abre com um respiro, chega à prévia sem fechá-la e a fecha ao sair, sem mover a linha", async () => {
        await open()
        const before = camera()
        fireEvent.pointerEnter(point("Encontro"), mouse)
        expect(preview()).toBeNull()
        await waitFor(() => expect(preview()).toBeTruthy())
        fireEvent.pointerLeave(point("Encontro"), mouse)
        fireEvent.pointerEnter(preview()!, mouse)
        await act(() => new Promise((done) => setTimeout(done, 300)))
        expect(preview()).toBeTruthy()
        fireEvent.pointerLeave(preview()!, mouse)
        await waitFor(() => expect(preview()).toBeNull())
        expect(camera()).toEqual(before)
    })

    it("no toque, um toque fixa, outro fora fecha", async () => {
        await open()
        fireEvent.pointerEnter(point("Encontro"), { pointerType: "touch" })
        tap("Encontro")
        expect(preview()?.dataset.pinned).toBe("true")
        fireEvent.click(screen.getByRole("application"), { detail: 1 })
        expect(preview()).toBeNull()
    })

    it("um grupo lista o que reúne e aproxima até separar", async () => {
        serve(plan(add("cap", "chapter"), ...Array.from({ length: 90 }, (_, n) => add(`S${n}`, "session", "cap"))))
        await open()
        const group = [...document.querySelectorAll<HTMLElement>("[data-line-mark]")].find((item) => /grupo de/.test(item.getAttribute("aria-label")!))!
        const before = Number(surface().dataset.scale)
        fireEvent.click(group, { detail: 1 })
        fireEvent.click(inside().getByRole("button", { name: "Aproximar" }))
        await waitFor(() => expect(Number(surface().dataset.scale)).toBeGreaterThan(before * 3))
        expect(preview()).toBeNull()
    })
})

describe("Linha — teclado", () => {
    it("anda pela rota e entre rotas, com um ponto só na ordem do Tab", async () => {
        await open()
        const tabs = () => [...document.querySelectorAll<HTMLElement>("[data-line-mark][tabindex='0']")].map((item) => nameOf(item.dataset.lineMark!))
        expect(tabs()).toHaveLength(1)
        act(() => point("Vila").focus())
        expect(preview()?.getAttribute("aria-label")).toBe("Prévia de Vila")
        const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key })
        const at = () => nameOf((document.activeElement as HTMLElement).dataset.lineMark!)
        press("ArrowRight")
        const first = at()
        expect(["Ponte", "Floresta", "Caverna"]).toContain(first)
        press("ArrowDown")
        expect(at()).not.toBe(first)
        press("ArrowLeft")
        expect(at()).toBe("Vila")
        expect(tabs()).toEqual(["Vila"])
    })

    it("depois de arrastar, o Tab entra por um ponto do trecho na tela, e não pelo que ficou para trás", async () => {
        serve(applyPlan(plan(add("cap", "chapter"), ...Array.from({ length: 60 }, (_, n) => add(`S${n}`, "session", "cap"))), [{ type: "set-current", id: P("S0") }]))
        await open()
        const tab = () => document.querySelector<HTMLElement>("[data-line-mark][tabindex='0']")!
        const left = (item: HTMLElement) => Number(surface().dataset.x) + Number.parseFloat(item.style.left)
        act(() => point("S0").focus())
        act(() => point("S0").blur())
        wheel(-300)
        expect(tab()).toBe(point("S0"))
        slide(-2000, 0)
        expect(document.querySelectorAll("[data-line-mark][tabindex='0']")).toHaveLength(1)
        expect(nameOf(tab().dataset.lineMark!)).not.toBe("S0")
        expect(left(tab())).toBeGreaterThan(0)
        expect(left(tab())).toBeLessThan(1200)
        const before = camera()
        act(() => tab().focus())
        expect(preview()).toBeTruthy()
        expect(camera(), "entrar pelo Tab não tira o mestre do trecho").toEqual(before)
    })

    it("sem nenhum ponto na tela, o foco traz o mais próximo", async () => {
        width = 300
        serve(plan(add("a", "chapter"), add("A", "session", "a"), add("b", "chapter"), add("B", "session", "b"), add("C", "session", "b")))
        await open()
        wheel(-2000, 56)
        slide(-400, 0)
        const tab = document.querySelector<HTMLElement>("[data-line-mark][tabindex='0']")!
        const left = () => Number(surface().dataset.x) + Number.parseFloat(tab.style.left)
        expect(left() < 0 || left() > 300).toBe(true)
        act(() => tab.focus())
        await waitFor(() => expect(left() > 0 && left() < 300).toBe(true))
        expect(preview()).toBeTruthy()
    })

    it("Enter fixa e entra; Esc fecha, devolve o foco sem reabrir e depois fecha o detalhe", async () => {
        await open(`visao=linha&item=${P("Vila")}`)
        act(() => point("Vila").focus())
        fireEvent.keyDown(point("Vila"), { key: "Enter" })
        expect(preview()?.dataset.pinned).toBe("true")
        expect(preview()!.contains(document.activeElement)).toBe(true)
        fireEvent.keyDown(document.activeElement!, { key: "Escape" })
        expect(document.activeElement).toBe(point("Vila"))
        expect(preview()).toBeNull()
        expect(location.item).toBe(P("Vila"))
        fireEvent.keyDown(point("Vila"), { key: "Escape" })
        expect(location.item).toBeNull()
    })

    it("M abre as ações, e o Esc do menu não fecha a prévia fixada", async () => {
        await open()
        act(() => point("Vila").focus())
        fireEvent.keyDown(point("Vila"), { key: "Enter" })
        fireEvent.keyDown(point("Vila"), { key: "m" })
        fireEvent.keyDown(await screen.findByRole("menu"), { key: "Escape" })
        await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
        expect(preview()).toBeTruthy()
    })
})

describe("Linha — câmera e continuidade", () => {
    const drag = (dx: number, target = screen.getByRole("application")) => {
        fireEvent.pointerDown(target, { button: 0, isPrimary: true, pointerId: 1, pointerType: "mouse", clientX: 300, clientY: 300 })
        fireEvent.pointerMove(target, { pointerId: 1, pointerType: "mouse", clientX: 300 + dx, clientY: 300 })
        fireEvent.pointerUp(target, { pointerId: 1, pointerType: "mouse", clientX: 300 + dx, clientY: 300 })
    }
    const zoomIn = async () => {
        const before = Number(surface().dataset.scale)
        fireEvent.click(screen.getByRole("button", { name: "Aproximar" }))
        await waitFor(() => expect(Number(surface().dataset.scale)).toBe(before * 1.5))
    }

    it("Mapa → Linha → Lista e de volta: filtro, item e trecho mantidos, e nada é gravado", async () => {
        await open(`visao=linha&entidade=${E(1)}&item=${P("Cena 4")}`)
        await zoomIn()
        drag(-160)
        const before = camera()
        mode("Mapa")
        expect(screen.getByTestId("timeline-map")).toBeTruthy()
        mode("Lista")
        expect(screen.getByTestId("timeline-list")).toBeTruthy()
        expect([location.item, location.entity]).toEqual([P("Cena 4"), E(1)])
        mode("Linha")
        expect(camera()).toEqual(before)
        expect(preparationQuery(location)).toContain("visao=linha")
        expect(http.post).not.toHaveBeenCalled()
    })

    it("arrastar sobre um ponto move a linha e não abre a prévia", async () => {
        await open()
        await zoomIn()
        const before = camera()
        drag(-80, point("Vila"))
        fireEvent.click(point("Vila"), { detail: 1 })
        expect(preview()).toBeNull()
        expect(camera()).not.toEqual(before)
        fireEvent.pointerDown(point("Vila"), { button: 0, isPrimary: true, pointerId: 1, clientX: 5, clientY: 5 })
        fireEvent.pointerUp(point("Vila"), { pointerId: 1, clientX: 5, clientY: 5 })
        tap("Vila")
        expect(preview()).toBeTruthy()
    })

    it("o painel só desloca a linha se cobrir o item, e fechar desfaz, salvo se o mestre navegou", async () => {
        await open()
        const before = camera()
        tap("Encontro")
        fireEvent.click(inside().getByRole("button", { name: "Encontro" }))
        expect(camera()).toEqual(before)
        fireEvent.click(screen.getByRole("button", { name: "Fechar detalhes" }))
        fireEvent.click(inside().getByRole("button", { name: "Fechar prévia" }))
        const showCastle = () => {
            if (!preview()) tap("Castelo")
            fireEvent.click(inside().getByRole("button", { name: "Castelo" }))
        }
        showCastle()
        /** À esquerda do painel, com folga: é onde o deslocamento termina. */
        const uncovered = () => waitFor(() => expect(Number(surface().dataset.x) + Number.parseFloat(point("Castelo").style.left)).toBeCloseTo(1200 - 392 - 24, 5))
        await uncovered()
        fireEvent.click(screen.getByRole("button", { name: "Fechar detalhes" }))
        await waitFor(() => expect(camera()).toEqual(before))
        showCastle()
        await uncovered()
        await zoomIn()
        const mine = camera()
        const frames = holdFrames()
        fireEvent.click(screen.getByRole("button", { name: "Fechar detalhes" }))
        frames.finish()
        expect(camera()[1]).toBe(mine[1])
    })

    it("um deslocamento só na vertical também é desfeito ao fechar o detalhe", async () => {
        serve(tenRoutes())
        await open()
        // Perto o bastante para as faixas passarem da altura, com as rotas à esquerda do painel.
        wheel(-2000, 500)
        slide(400 - (Number(surface().dataset.x) + Number.parseFloat(point("r5").style.left)), 0)
        // A borda de baixo passa por cima do ponto: falta só altura para ele aparecer com folga.
        const low = [...Array.from({ length: 10 }, (_, n) => `r${n}`)].sort((a, b) => heightOf(a) - heightOf(b)).at(-1)!
        slide(0, height - 8 - heightOf(low))
        const before = camera()
        tap(low)
        fireEvent.click(inside().getByRole("button", { name: low }))
        await waitFor(() => expect(heightOf(low)).toBeCloseTo(height - 24, 3))
        expect(camera().slice(0, 2)).toEqual(before.slice(0, 2))
        fireEvent.click(screen.getByRole("button", { name: "Fechar detalhes" }))
        await waitFor(() => expect(camera()).toEqual(before))
    })

    describe("em tela estreita, com o painel tirando altura da linha", () => {
        const [TALL, SHORT] = [600, 300]
        const rows = Array.from({ length: 10 }, (_, n) => `r${n}`)
        const lowest = () => [...rows].sort((a, b) => heightOf(a) - heightOf(b)).at(-1)!
        /** Perto o bastante para as faixas passarem da altura, com a última rota passando da borda de baixo. */
        const approach = async () => {
            width = 700
            serve(tenRoutes())
            await open()
            wheel(-2000, 350)
            slide(350 - (Number(surface().dataset.x) + Number.parseFloat(point("r5").style.left)), 0)
            slide(0, TALL - 8 - heightOf(lowest()))
            return { low: lowest(), before: camera(), frames: holdFrames() }
        }
        const show = (name: string) => {
            tap(name)
            return inside().getByRole("button", { name })
        }

        it.each(["junto com o clique", "antes do primeiro quadro", "no meio da animação", "depois da animação"])("fechar o detalhe devolve o mesmo trecho: a medida chega %s", async (when) => {
            const { low, before, frames } = await approach()
            const item = show(low)
            /** Clica e muda a altura na fase pedida; a posição do ponto na tela diz em que fase a câmera está. */
            const change = (button: HTMLElement, next: number, target: number) => {
                const start = heightOf(low)
                expect(Math.abs(target - start), "há o que animar").toBeGreaterThan(10)
                if (when === "junto com o clique")
                    return act(() => {
                        fireEvent.click(button)
                        resizeTo(next)
                    })
                fireEvent.click(button)
                expect(frames.pending()).toBe(true)
                expect(heightOf(low)).toBe(start)
                if (when === "no meio da animação") {
                    frames.tick(0)
                    frames.tick(60)
                    const share = (heightOf(low) - start) / (target - start)
                    expect(share).toBeGreaterThan(0.1)
                    expect(share).toBeLessThan(0.9)
                    expect(frames.pending()).toBe(true)
                } else if (when === "depois da animação") {
                    frames.finish()
                    expect(heightOf(low)).toBeCloseTo(target, 3)
                }
                act(() => resizeTo(next))
            }
            change(item, SHORT, TALL - 24)
            frames.finish()
            expect(heightOf(low), "o item aberto aparece na linha mais baixa").toBeCloseTo(SHORT - 24, 3)
            // Enquanto a linha não cresce, o meio do trecho de antes fica no meio da tela.
            change(screen.getByRole("button", { name: "Fechar detalhes" }), TALL, TALL - 8 - (TALL - SHORT) / 2)
            frames.finish()
            expect(camera()).toEqual(before)
        })

        it("um arraste lento, de menos de um pixel por vez, também é navegar", async () => {
            const { low, before, frames } = await approach()
            fireEvent.click(show(low))
            frames.finish()
            const start = camera()
            const target = screen.getByRole("application")
            const pointer = { button: 0, isPrimary: true, pointerId: 1, pointerType: "touch" }
            fireEvent.pointerDown(target, { ...pointer, clientX: 0, clientY: 0 })
            for (let y = 6; y <= 40; y += 0.5) fireEvent.pointerMove(target, { ...pointer, clientX: 0, clientY: y })
            fireEvent.pointerUp(target, { ...pointer, clientX: 0, clientY: 40 })
            const mine = camera()
            expect(Number(mine[2])).toBeCloseTo(Number(start[2]) + 40, 3)
            fireEvent.click(screen.getByRole("button", { name: "Fechar detalhes" }))
            frames.finish()
            expect(camera()).toEqual(mine)
            expect(mine).not.toEqual(before)
        })

        it("quem navegou com o detalhe aberto continua onde está, mesmo que a altura mude de novo", async () => {
            const { low, before, frames } = await approach()
            const item = show(low)
            fireEvent.click(item)
            act(() => resizeTo(SHORT))
            frames.finish()
            expect(heightOf(low)).toBeCloseTo(SHORT - 24, 3)
            slide(0, 200)
            const mine = heightOf(low) - SHORT / 2
            act(() => resizeTo(SHORT + 20))
            frames.finish()
            expect(heightOf(low) - (SHORT + 20) / 2, "a altura não puxa a linha de volta ao item").toBeCloseTo(mine, 3)
            fireEvent.click(screen.getByRole("button", { name: "Fechar detalhes" }))
            act(() => resizeTo(TALL))
            frames.finish()
            expect(heightOf(low) - TALL / 2).toBeCloseTo(mine, 3)
            expect(camera()).not.toEqual(before)
        })
    })

    it("editar não reenquadra: o item aberto fica no mesmo lugar da tela", async () => {
        await open(`visao=linha&item=${P("Vila")}`)
        await zoomIn()
        const place = () => Number(surface().dataset.x) + Number.parseFloat(point("Vila").style.left)
        const [before, scale] = [place(), surface().dataset.scale]
        await act(async () => {
            fireEvent.contextMenu(point("Encontro"))
        })
        fireEvent.click(await screen.findByRole("menuitem", { name: "Adicionar cena" }))
        await waitFor(() => expect(http.post).toHaveBeenCalledOnce())
        expect(await screen.findByLabelText("Título")).toHaveProperty("value", "Nova cena")
        expect(surface().dataset.scale).toBe(scale)
        expect(place()).toBeCloseTo(before, 0)
    })

    it("o padrão por espaço não mudou: Mapa no largo, Lista no estreito", async () => {
        await open("")
        expect(screen.getByTestId("timeline-map")).toBeTruthy()
        width = 600
        renderWithQueryClient(<Screen start="" as={campaign} />)
        expect(await screen.findByTestId("timeline-list")).toBeTruthy()
    })
})
