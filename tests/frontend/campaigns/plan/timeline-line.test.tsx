/** @vitest-environment happy-dom */
import { useLayoutEffect, useMemo, useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { flowState, setViewport } from "../../../helpers/xyflow"
import { add, connect, nameOf, P, plan } from "../../../backend/campaigns/plan/build"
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

beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    setViewport.calls = []
    flowState.transform = [0, 0, 1]
    width = 1200
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width)
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600)
    server = { ...plan(), campaignId: "c1", revision: 4, canEdit: true, originalVersion: 1, facts: [], entries: [{ id: E(1), kind: "npc", title: "Bartolomeu", portraitUrl: null } as CampaignPlanDto["entries"][number]], scenes: [], images: [], issues: [] }
    serve(story())
    http.get.mockImplementation(async (url: string) => {
        if (url === "/campaigns/c1/plan") return ok(server)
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
const surface = () => screen.getByTestId("timeline-line")
const point = (name: string) => document.querySelector<HTMLElement>(`[data-line-mark="${P(name)}"]`)!
const points = () => [...document.querySelectorAll<HTMLElement>("[data-line-mark]")].map((item) => nameOf(item.dataset.lineMark!))
const preview = () => screen.queryByTestId("line-preview")
const inside = () => within(screen.getByTestId("line-preview"))
const camera = () => [surface().dataset.x, surface().dataset.scale]
const mode = (name: string) => fireEvent.click(within(screen.getByRole("group", { name: "Como ver o plano" })).getByRole("button", { name }))
const tap = (name: string) => fireEvent.click(point(name), { detail: 1 })
const mouse = { pointerType: "mouse" }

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
        const wheel = (deltaY: number) => act(() => void screen.getByRole("application").dispatchEvent(new WheelEvent("wheel", { deltaY, clientX: 60, bubbles: true, cancelable: true })))
        expect(points()).not.toContain("Cena 1")
        wheel(-600)
        expect(points()).toContain("Cena 1")
        wheel(5000)
        expect(points()).not.toContain("Cena 1")
        expect(links()).toBe(all)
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
        fireEvent.click(inside().getByRole("button", { name: "Ver mais 2" }))
        expect(rows()).toEqual(["Cena 1", "Cena 2", "Cena 3", "Cena 4", "Cena 5"])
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
        fireEvent.click(screen.getByRole("button", { name: "Fechar detalhes" }))
        await act(() => new Promise((done) => setTimeout(done, 300)))
        expect(camera()[1]).toBe(mine[1])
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
