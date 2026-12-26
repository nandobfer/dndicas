/** @vitest-environment happy-dom */
import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import { createRef, useLayoutEffect, useMemo, useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { toast } from "sonner"
import { renderWithQueryClient } from "../../test-utils"
import { flowItems, flowState, setViewport } from "../../../helpers/xyflow"
import { add, connect, move, node, nameOf, P, plan, update } from "../../../backend/campaigns/plan/build"
import { row as change } from "../../../backend/campaigns/session-routes/build"
import { emptyRoute } from "@/features/campaigns/session-routes/types"
import { noRoutes, routesDto } from "../routes/build"
import { noDivergences } from "./divergences"
import type { Campaign } from "@/features/campaigns/types"
import type { PlanCommand } from "@/features/campaigns/plan/schema"
import type { CampaignPlanDto, PlanFactDto } from "@/features/campaigns/plan/types"
import { applyPlan } from "@/features/campaigns/plan/commands"
import { planIssues } from "@/features/campaigns/plan/reachability"
import { planLayout } from "@/features/campaigns/plan/layout"
import { parsePreparation, type PreparationLocation } from "@/features/campaigns/world/links"
import { PreparationNavigationProvider } from "@/features/campaigns/components/preparation/preparation-navigation"
import { TimelineView } from "@/features/campaigns/components/preparation/timeline/TimelineView"
import { PreparationCloseGuard } from "@/features/campaigns/components/table/PreparationWindow"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
vi.mock("@xyflow/react", async () => (await import("../../../helpers/xyflow")).xyflowMock())

const E = (n: number) => n.toString(16).padStart(24, "0")
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const failure = (status: number, error: string, code?: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error, code } } })

const conflict = () => failure(409, "O plano mudou em outra aba.", "REVISION_CONFLICT")
/** Segura a próxima gravação até ser liberada, para outra coisa acontecer enquanto ela está a caminho. */
const holdPost = (answer: (url: string, body: { commands: PlanCommand[] }) => unknown) => {
    let release!: () => void
    const gate = new Promise<void>((done) => (release = done))
    http.post.mockImplementationOnce(async (url: string, body: { commands: PlanCommand[] }) => {
        await gate
        return answer(url, body)
    })
    return release
}

const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign
const fact = (n: number, title: string): PlanFactDto => ({ entryId: E(n), kind: "chapter", title, excerpt: "", label: "", refs: [], masterOnly: false })

let server: CampaignPlanDto
let location: PreparationLocation
let rejects: Error[]
const posts = () => http.post.mock.calls.map(([url, body, config]) => ({ url: url as string, body: body as { commands: PlanCommand[] }, headers: (config as { headers: Record<string, string> }).headers }))

const story = () =>
    plan(
        add("Taverna", "chapter", null, { status: "prepared" }),
        add("Encontro", "session", "Taverna", { status: "prepared", summary: "O grupo se conhece." }),
        add("Briga", "scene", "Encontro", { involved: [E(1)] }),
        add("Porto", "chapter"),
        add("Navio", "session", "Porto"),
        add("Escolha", "milestone", "Porto"),
    )

beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    rejects = []
    setViewport.calls = []
    flowState.transform = [0, 0, 1]
    const content = story()
    server = { ...content, campaignId: "c1", revision: 4, canEdit: true, originalVersion: 1, facts: [], entries: [{ id: E(1), kind: "npc", title: "Bartolomeu", portraitUrl: null } as CampaignPlanDto["entries"][number]], scenes: [], images: [], issues: planIssues(content) }
    http.get.mockImplementation(async (url: string) => {
        if (url === "/campaigns/c1/plan") return ok(server)
        if (url === "/campaigns/c1/divergences") return ok(noDivergences())
        if (url.includes("/session-routes/")) return ok(routesDto({ script: { scenes: [], blocks: [] } }))
        if (url === "/campaigns/c1/chapters") return ok({ campaignId: "c1", canEdit: true, ai: { available: true, reason: null }, pacing: null, recent: null, party: null, runs: [] })
        if (url.endsWith("/plan/versions")) return ok([{ version: 1, kind: "original", name: "", createdAt: "2026-12-01T12:00:00Z", counts: { chapter: 1 } }])
        if (url.endsWith("/plan/versions/1")) return ok({ version: 1, kind: "original", name: "", createdAt: "2026-12-01T12:00:00Z", counts: { chapter: 1 }, ...plan(add("Rascunho", "chapter")), entries: [], facts: [], scenes: [], images: [] })
        return ok({ items: [], more: false })
    })
    http.post.mockImplementation(async (url: string, body: { commands: PlanCommand[] }, config: { headers: Record<string, string> }) => {
        const error = rejects.shift()
        if (error) throw error
        if (url.endsWith("/commands")) {
            if (config.headers["If-Match"] !== String(server.revision)) throw conflict()
            const content = applyPlan(server, body.commands)
            server = { ...server, ...content, revision: server.revision + 1, issues: planIssues(content) }
        } else if (url.endsWith("/restore")) server = { ...server, ...plan(add("Rascunho", "chapter")), revision: server.revision + 1 }
        return ok({ ...server, savedRevision: server.revision })
    })
})
afterEach(cleanup)

const guard = createRef<((close: () => void) => void) | null>()
let client: QueryClient
function Screen({ start, as }: { start: string; as: Campaign }) {
    const [now, setNow] = useState(() => parsePreparation(new URLSearchParams(start)))
    const queries = useQueryClient()
    useLayoutEffect(() => {
        location = now
        client = queries
    })
    const navigation = useMemo(() => ({ location: now, go: (next: Partial<PreparationLocation>) => setNow((before) => ({ ...before, ...next })), windowed: false }), [now])
    return (
        <PreparationCloseGuard.Provider value={guard}>
            <PreparationNavigationProvider value={navigation}>
                <TimelineView campaign={as} navigation={navigation} active />
            </PreparationNavigationProvider>
        </PreparationCloseGuard.Provider>
    )
}
async function open(start = "", as = campaign) {
    renderWithQueryClient(<Screen start={start} as={as} />)
    await screen.findByRole("group", { name: "Como ver o plano" })
}
const row = (name: string) => document.querySelector<HTMLElement>(`[data-plan-row="${P(name)}"]`)!
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-plan-row]")].map((item) => nameOf(item.dataset.planRow!))
const card = (name: string) => document.querySelector<HTMLElement>(`[data-node-id="${P(name)}"]`)
const cards = () => [...document.querySelectorAll<HTMLElement>("[data-node-id]")].map((item) => nameOf(item.dataset.nodeId!))
const chooseAction = async (name: string, action: RegExp | string) => {
    fireEvent.click(screen.getByRole("button", { name: `Ações de ${name}` }))
    fireEvent.click(await screen.findByRole("menuitem", { name: action }))
}

describe("Linha do tempo — lista", () => {
    it("mostra a hierarquia na ordem da história e recolhe um capítulo", async () => {
        await open()
        expect(rows()).toEqual(["Taverna", "Encontro", "Briga", "Porto", "Navio", "Escolha"])
        fireEvent.click(screen.getByRole("button", { name: "Recolher o que há em Taverna" }))
        expect(rows()).toEqual(["Taverna", "Porto", "Navio", "Escolha"])
        expect(screen.getByText("1 sessão · 1 cena")).toBeTruthy()
    })

    it("anda pelas setas e abre o item com o foco no painel", async () => {
        await open()
        row("Taverna").focus()
        fireEvent.keyDown(row("Taverna"), { key: "ArrowDown" })
        expect(document.activeElement).toBe(row("Encontro"))
        fireEvent.click(row("Encontro"))
        const panel = await screen.findByTestId("plan-item-panel")
        expect(within(panel).getByLabelText<HTMLTextAreaElement>("Resumo").value).toBe("O grupo se conhece.")
        expect(document.activeElement?.textContent).toBe("Encontro")
        expect(location.item).toBe(P("Encontro"))
        fireEvent.keyDown(panel, { key: "Escape" })
        await waitFor(() => expect(document.activeElement).toBe(row("Encontro")))
    })

    it("o filtro por registro mantém só os itens dele e onde eles estão", async () => {
        await open(`entidade=${E(1)}`)
        expect(rows()).toEqual(["Taverna", "Encontro", "Briga"])
        fireEvent.click(screen.getByRole("button", { name: "Limpar filtro" }))
        expect(rows()).toHaveLength(6)
    })

    it("move pelo menu na hora, com a revisão vista", async () => {
        await open()
        await chooseAction("Porto", "Mover antes")
        expect(rows()[0]).toBe("Porto")
        await waitFor(() => expect(posts()).toHaveLength(1))
        expect(posts()[0]).toMatchObject({ url: "/campaigns/c1/plan/commands", body: { commands: [{ type: "move", id: P("Porto"), parentId: null, index: 0 }] }, headers: { "If-Match": "4" } })
    })

    const block = (name: string, ...requires: string[]) => ({ id: P(name), section: "situation" as const, title: name, text: "", entryId: null, ways: [], requires: requires.map(P) })
    const session = (name: string) => ({ minutes: null, size: "medium" as const, covers: [{ id: P(name), minutes: null }] })

    it("mover antes uma sessão que depende da anterior avisa o motivo e não muda nada", async () => {
        const content = plan(add("Cofre", "chapter", null, { brief: [block("Encontrar a chave"), block("Abrir o cofre", "Encontrar a chave")] }), add("Busca", "session", "Cofre", { session: session("Encontrar a chave") }), add("Assalto", "session", "Cofre", { session: session("Abrir o cofre") }))
        server = { ...server, ...content, issues: [] }
        await open()
        await chooseAction("Assalto", "Mover antes")
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith("“Abrir o cofre” depende de “Encontrar a chave”, que ficaria numa sessão depois."))
        expect(rows()).toEqual(["Cofre", "Busca", "Assalto"])
        expect(posts()).toHaveLength(0)
    })

    it("a ordem gravada por outra aba com um movimento a caminho não mostra a situação antes daquilo de que depende", async () => {
        const content = plan(
            add("Capítulo", "chapter", null, { brief: [block("Achar a chave"), block("Abrir o cofre", "Achar a chave")] }),
            add("Chave", "session", "Capítulo", { session: session("Achar a chave") }),
            add("Intervalo", "session", "Capítulo"),
            add("Cofre", "session", "Capítulo", { session: session("Abrir o cofre") }),
        )
        server = { ...server, ...content, issues: [] }
        await open()
        const release = holdPost(() => {
            throw conflict()
        })
        await chooseAction("Cofre", "Mover antes")
        expect(rows()).toEqual(["Capítulo", "Chave", "Cofre", "Intervalo"])
        // A outra aba grava uma ordem válida, que esta lê antes da resposta do próprio movimento.
        server = { ...server, ...applyPlan(server, [move("Chave", "Capítulo", 1)]), revision: 5 }
        await act(() => client.invalidateQueries({ queryKey: ["campaigns"] }))
        await waitFor(() => expect(rows()).toEqual(["Capítulo", "Intervalo", "Chave", "Cofre"]))
        expect(toast.error).not.toHaveBeenCalled()
        release()
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith("O plano mudou em outra aba."))
        expect(rows()).toEqual(["Capítulo", "Intervalo", "Chave", "Cofre"])
    })

    it("cria dentro do item e já deixa o título pronto para escrever", async () => {
        await open()
        await chooseAction("Navio", "Adicionar cena")
        const title = await screen.findByLabelText<HTMLInputElement>("Título")
        expect(title.value).toBe("Nova cena")
        await waitFor(() => expect(document.activeElement).toBe(title))
        expect(node(server, "Navio").id).toBe(server.nodes.at(-1)!.parentId)
    })

    it("move para outro capítulo pela janela", async () => {
        await open()
        await chooseAction("Navio", "Mover para…")
        const dialog = await screen.findByRole("dialog", { name: "Mover “Navio”" })
        expect(within(dialog).getByRole("button", { name: "Mover" })).toHaveProperty("disabled", true)
        fireEvent.click(within(dialog).getByRole("button", { name: /Para dentro de/ }))
        fireEvent.click(await screen.findByRole("option", { name: /Taverna/ }))
        fireEvent.click(within(dialog).getByRole("button", { name: "Mover" }))
        await waitFor(() => expect(node(server, "Navio")).toMatchObject({ parentId: P("Taverna"), order: 1 }))
    })

    it("excluir avisa o que vai junto", async () => {
        await open()
        await chooseAction("Taverna", "Excluir…")
        expect(await screen.findByText("Também será excluído: 1 sessão · 1 cena")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Excluir" }))
        await waitFor(() => expect(rows()).toEqual(["Porto", "Navio", "Escolha"]))
    })

    it("abre outra rota e reúne as duas num marco pelo menu, e tudo está lá ao reabrir", async () => {
        const content = plan(add("Partida", "chapter"), add("Estrada", "session", "Partida"), add("Ponte", "session", "Partida"), add("Cerco", "milestone", "Partida"))
        server = { ...server, ...content, issues: [] }
        await open()
        await chooseAction("Estrada", "Abrir outra rota")
        fireEvent.change(await screen.findByLabelText("Título"), { target: { value: "Pântano" } })
        fireEvent.click(screen.getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(server.nodes.some((item) => item.title === "Pântano")).toBe(true))
        const added = server.nodes.find((item) => item.title === "Pântano")!
        await waitFor(() => expect(screen.queryByRole("button", { name: "Salvar" })).toBeNull())
        fireEvent.click(screen.getByRole("button", { name: "Fechar detalhes" }))

        const joinIn = async (from: string, target: RegExp) => {
            await chooseAction(from, "Reunir em…")
            const dialog = await screen.findByRole("dialog", { name: `Reunir “${from}” em…` })
            fireEvent.click(within(dialog).getByRole("button", { name: /Destino/ }))
            fireEvent.click(await screen.findByRole("option", { name: target }))
            fireEvent.click(within(dialog).getByRole("button", { name: "Criar caminho" }))
            await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
        }
        await joinIn("Pântano", /Cerco/)
        fireEvent.click(document.querySelector(`[data-plan-row="${added.id}"]`)!)
        expect(location.item).toBe(added.id)

        cleanup()
        await open(`item=${location.item}`)
        const list = [...document.querySelectorAll<HTMLElement>("[data-plan-row]")]
        expect(list.map((item) => server.nodes.find((entry) => entry.id === item.dataset.planRow)!.title)).toEqual(["Partida", "Estrada", "Ponte", "Pântano", "Cerco"])
        const between = server.paths.map((path) => [path.from, path.to])
        expect(between).toEqual(
            expect.arrayContaining([
                [P("Estrada"), P("Ponte")],
                [P("Estrada"), added.id],
                [P("Ponte"), P("Cerco")],
                [added.id, P("Cerco")],
            ]),
        )
        expect(between).toHaveLength(4)
        expect(within(row("Ponte")).getByText("Cerco")).toBeTruthy()
        expect(within(list[3]!).getByText("Cerco")).toBeTruthy()
        expect(location.item).toBe(added.id)
        expect(screen.getByRole("heading", { name: "Pântano" })).toBeTruthy()
    })

    it("uma gravação de outra aba no meio da fila vira conflito, nunca é sobrescrita", async () => {
        await open()
        const release = holdPost((_url, body) => {
            const mine = { ...server, ...applyPlan(server, body.commands), revision: 5 }
            // Antes de a resposta sair, a outra aba grava a 6.
            server = { ...mine, ...applyPlan(mine, [update("Navio", { status: "prepared", title: "Galeão" })]), revision: 6 }
            return ok({ ...server, savedRevision: 5 })
        })
        await chooseAction("Porto", "Mover antes")
        await chooseAction("Navio", "Marcar como preparado")
        expect(posts()).toHaveLength(1)
        release()
        await waitFor(() => expect(posts()).toHaveLength(2))
        expect(posts().map((post) => post.headers["If-Match"])).toEqual(["4", "5"])
        await waitFor(() => expect(toast.error).toHaveBeenCalledOnce())
        expect(server.revision).toBe(6)
        expect(node(server, "Navio").title).toBe("Galeão")
        expect(await screen.findByText("Galeão")).toBeTruthy()
    })

    it("duas edições seguidas da mesma aba são gravadas em ordem", async () => {
        await open()
        const release = holdPost((_url, body) => ok((server = { ...server, ...applyPlan(server, body.commands), revision: 5, savedRevision: 5 } as CampaignPlanDto)))
        await chooseAction("Porto", "Mover antes")
        await chooseAction("Navio", "Marcar como preparado")
        release()
        await waitFor(() => expect(server.revision).toBe(6))
        expect(node(server, "Navio").status).toBe("prepared")
        expect(toast.error).not.toHaveBeenCalled()
    })

    it("sem conexão, repete a mesma operação uma vez só", async () => {
        rejects = [Object.assign(new Error("Network Error"), { isAxiosError: true })]
        await open()
        await chooseAction("Porto", "Mover antes")
        await waitFor(() => expect(posts()).toHaveLength(2))
        expect(posts()[0]!.headers["X-Operation"]).toBe(posts()[1]!.headers["X-Operation"])
    })
})

describe("Linha do tempo — painel", () => {
    const write = (text: string) => fireEvent.change(screen.getByLabelText("Resumo"), { target: { value: text } })

    it("salva só o que mudou e não perde o texto ao trocar de item", async () => {
        await open(`item=${P("Encontro")}`)
        write("Chove muito.")
        fireEvent.click(screen.getByRole("button", { name: "Fechar detalhes" }))
        expect(within(row("Encontro")).getByText("não salvo")).toBeTruthy()
        fireEvent.click(row("Encontro"))
        expect(screen.getByLabelText<HTMLTextAreaElement>("Resumo").value).toBe("Chove muito.")
        fireEvent.click(screen.getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(screen.queryByRole("button", { name: "Salvar" })).toBeNull())
        expect(posts()[0]!.body.commands).toEqual([{ type: "update", id: P("Encontro"), changes: { summary: "Chove muito." } }])
    })

    it("num conflito recarrega o plano, guarda o texto e não reenvia sozinho", async () => {
        await open(`item=${P("Encontro")}`)
        write("Chove muito.")
        const changed = applyPlan(server, [update("Encontro", { title: "Reencontro" })])
        server = { ...server, ...changed, revision: 5 }
        rejects = [failure(409, "O plano mudou em outra tela.", "REVISION_CONFLICT")]
        fireEvent.click(screen.getByRole("button", { name: "Salvar" }))
        expect(await screen.findByText(/O plano mudou enquanto você escrevia/)).toBeTruthy()
        expect(screen.getByRole("heading", { name: "Reencontro" })).toBeTruthy()
        expect(screen.getByLabelText<HTMLTextAreaElement>("Resumo").value).toBe("Chove muito.")
        expect(posts()).toHaveLength(1)
        fireEvent.click(screen.getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(node(server, "Encontro")).toMatchObject({ title: "Reencontro", summary: "Chove muito." }))
        expect(posts()[1]!.headers["If-Match"]).toBe("5")
    })

    it("uma exclusão recusada devolve o item com o texto que estava por salvar", async () => {
        await open(`item=${P("Encontro")}`)
        write("Chove muito.")
        fireEvent.click(screen.getByRole("button", { name: "Fechar detalhes" }))
        const release = holdPost(() => {
            server = { ...server, revision: 5 }
            throw conflict()
        })
        await chooseAction("Taverna", "Excluir…")
        fireEvent.click(await screen.findByRole("button", { name: "Excluir" }))
        await waitFor(() => expect(rows()).toEqual(["Porto", "Navio", "Escolha"]))
        release()
        await waitFor(() => expect(rows()).toHaveLength(6))
        expect(within(row("Encontro")).getByText("não salvo")).toBeTruthy()
        fireEvent.click(row("Encontro"))
        const summary = screen.getByLabelText<HTMLTextAreaElement>("Resumo")
        expect(summary.value).toBe("Chove muito.")
        expect(summary.readOnly).toBe(false)
    })

    it("uma exclusão confirmada leva o rascunho junto", async () => {
        await open(`item=${P("Encontro")}`)
        write("Chove muito.")
        fireEvent.click(screen.getByRole("button", { name: "Fechar detalhes" }))
        expect(guard.current).not.toBeNull()
        await chooseAction("Taverna", "Excluir…")
        fireEvent.click(await screen.findByRole("button", { name: "Excluir" }))
        await waitFor(() => expect(guard.current).toBeNull())
        expect(rows()).toEqual(["Porto", "Navio", "Escolha"])
    })

    it("recusa título vazio antes de enviar", async () => {
        await open(`item=${P("Encontro")}`)
        fireEvent.change(screen.getByLabelText("Título"), { target: { value: " " } })
        fireEvent.click(screen.getByRole("button", { name: "Salvar" }))
        expect((await screen.findByRole("alert")).textContent).toContain("Dê um título ao item.")
        expect(posts()).toHaveLength(0)
    })

    it("fechar a janela da mesa com texto por salvar pede confirmação", async () => {
        await open(`item=${P("Encontro")}`)
        expect(guard.current).toBeNull()
        write("Chove muito.")
        const close = vi.fn()
        act(() => guard.current!(close))
        fireEvent.click(await screen.findByRole("button", { name: "Descartar e fechar" }))
        expect(close).toHaveBeenCalledOnce()
        await waitFor(() => expect(guard.current).toBeNull())
    })

    it("marca o momento atual e avisa quando o original foi guardado", async () => {
        server.originalVersion = null
        http.post.mockImplementationOnce(async (_url: string, body: { commands: PlanCommand[] }) => ok((server = { ...server, ...applyPlan(server, body.commands), revision: 5, originalVersion: 1, savedRevision: 5 } as CampaignPlanDto)))
        await open(`item=${P("Encontro")}`)
        fireEvent.click(screen.getByRole("button", { name: "Marcar como momento atual" }))
        await waitFor(() => expect(toast.info).toHaveBeenCalledOnce())
        expect(server.currentNodeId).toBe(P("Encontro"))
        expect(within(screen.getByTestId("plan-item-panel")).getByText("Agora")).toBeTruthy()
    })

    it("campanha arquivada é só leitura", async () => {
        await open(`item=${P("Encontro")}`, { ...campaign, status: "archived" })
        expect(screen.getByText(/Campanha arquivada/)).toBeTruthy()
        expect(screen.getByLabelText<HTMLInputElement>("Título").readOnly).toBe(true)
        expect(screen.queryByRole("button", { name: "Capítulo" })).toBeNull()
        expect(screen.queryByRole("button", { name: "Marcar como momento atual" })).toBeNull()
    })
})

describe("Linha do tempo — vivido e versões", () => {
    it("liga o que já aconteceu a um item, que passa a contar como acontecido", async () => {
        server.facts = [fact(9, "A noite na taverna")]
        await open()
        fireEvent.click(screen.getByRole("button", { name: /Vivido fora do plano/ }))
        fireEvent.click(screen.getByRole("button", { name: "Ligar A noite na taverna a um item" }))
        const dialog = await screen.findByRole("dialog", { name: "Ligar “A noite na taverna”" })
        fireEvent.click(within(dialog).getByRole("button", { name: /Item do plano/ }))
        fireEvent.click((await screen.findAllByRole("option"))[0]!)
        fireEvent.click(within(dialog).getByRole("button", { name: "Ligar" }))
        await waitFor(() => expect(row("Taverna").getAttribute("aria-label")).toContain("Aconteceu"))
        expect(screen.queryByTestId("timeline-loose-facts")).toBeNull()
        expect(node(server, "Taverna").status).toBe("prepared")
    })

    it("item ligado a uma entrada que não aconteceu deixa marcar sem abrir o diário", async () => {
        const content = applyPlan(server, [{ type: "update", id: P("Navio"), changes: { entryId: E(9) } } as PlanCommand])
        server = { ...server, ...content }
        const answer = http.get.getMockImplementation()!
        http.get.mockImplementation(async (url: string) => (url === `/campaigns/c1/journal/entries/${E(9)}` ? ok({ id: E(9), master: { revision: 6 } }) : answer(url)))
        const write = http.post.getMockImplementation()!
        http.post.mockImplementation(async (...args: Parameters<typeof write>) => {
            if (!String(args[0]).endsWith("/happened")) return write(...args)
            server = { ...server, facts: [fact(9, "A travessia")] }
            return ok({})
        })
        await open(`item=${P("Navio")}`)
        expect(row("Navio").getAttribute("aria-label")).not.toContain("Aconteceu")
        fireEvent.click(await screen.findByRole("button", { name: "Marcar como aconteceu" }))
        await waitFor(() => expect(row("Navio").getAttribute("aria-label")).toContain("Aconteceu"))
        expect(posts()[0]).toMatchObject({ url: `/campaigns/c1/journal/entries/${E(9)}/happened`, body: { happened: true }, headers: { "If-Match": "6" } })
    })

    it("abre uma versão só para leitura e restaura com confirmação", async () => {
        await open()
        fireEvent.click(screen.getByRole("button", { name: "Versões" }))
        fireEvent.click(await screen.findByRole("button", { name: /^Ver Plano original/ }))
        await waitFor(() => expect(rows()).toEqual(["Rascunho"]))
        expect(screen.queryByRole("button", { name: "Capítulo" })).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: "Restaurar" }))
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Restaurar" }))
        await waitFor(() => expect(screen.queryByTestId("timeline-version")).toBeNull())
        expect(posts()[0]).toMatchObject({ url: "/campaigns/c1/plan/versions/1/restore", headers: { "If-Match": "4" } })
        expect(rows()).toEqual(["Rascunho"])
    })

    it("na versão antiga, o que aconteceu continua como acontecido mesmo fora dos fatos do plano atual", async () => {
        const answer = http.get.getMockImplementation()!
        http.get.mockImplementation(async (url: string) => (url.endsWith("/plan/versions/1") ? ok({ version: 1, kind: "original", name: "", createdAt: "2026-12-01T12:00:00Z", counts: { chapter: 1 }, ...plan(add("Pacto", "chapter", null, { entryId: E(9) })), facts: [fact(9, "O pacto")], entries: [], scenes: [], images: [] }) : answer(url)))
        await open()
        fireEvent.click(screen.getByRole("button", { name: "Versões" }))
        fireEvent.click(await screen.findByRole("button", { name: /^Ver Plano original/ }))
        await waitFor(() => expect(rows()).toEqual(["Pacto"]))
        expect(row("Pacto").getAttribute("aria-label")).toContain("Aconteceu")
    })

    it("plano vazio convida a começar por um capítulo", async () => {
        server = { ...server, nodes: [], paths: [], arcs: [] }
        await open()
        fireEvent.click(screen.getByRole("button", { name: "Criar primeiro capítulo" }))
        expect(await screen.findByLabelText<HTMLInputElement>("Título")).toHaveProperty("value", "Novo capítulo")
    })

    it("erro ao carregar oferece tentar de novo", async () => {
        http.get.mockRejectedValueOnce(failure(500, "caiu"))
        renderWithQueryClient(<Screen start="" as={campaign} />)
        expect(await screen.findByText("Não foi possível carregar a linha do tempo.")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: /Tentar/ }))
        await waitFor(() => expect(rows()).toHaveLength(6))
    })
})

describe("Linha do tempo — mapa", () => {
    const map = () => screen.getByRole("application")

    it("o zoom decide o que aparece, sem mexer na posição", async () => {
        flowState.transform = [0, 0, 1]
        await open("visao=mapa")
        const away = [...flowItems.nodes]
        expect(screen.getByTestId("timeline-map").dataset.level).toBe("medium")
        expect(cards()).toEqual(["Taverna", "Encontro", "Porto", "Navio", "Escolha"])
        cleanup()
        await open(`visao=mapa&item=${P("Briga")}`)
        expect(screen.getByTestId("timeline-map").dataset.level).toBe("detail")
        expect(cards()).toHaveLength(6)
        const place = (id: string, list: typeof away) => (list.find((item) => item.id === id) as unknown as { position: unknown }).position
        expect(place(P("Porto"), flowItems.nodes)).toEqual(place(P("Porto"), away))
    })

    it("clicar enquadra e abre; salvar não reenquadra e reaproveita os cartões iguais", async () => {
        await open("visao=mapa")
        const before = setViewport.calls.length
        fireEvent.click(card("Taverna")!)
        expect(location.item).toBe(P("Taverna"))
        expect(setViewport.calls).toHaveLength(before + 1)
        const kept = flowItems.nodes.find((item) => item.id === P("Taverna"))
        fireEvent.change(screen.getByLabelText("Resumo"), { target: { value: "Uma noite longa." } })
        fireEvent.click(screen.getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(node(server, "Taverna").summary).toBe("Uma noite longa."))
        await waitFor(() => expect(screen.queryByRole("button", { name: "Salvar" })).toBeNull())
        expect(setViewport.calls).toHaveLength(before + 1)
        expect(flowItems.nodes.find((item) => item.id === P("Taverna"))).toBe(kept)
    })

    it("o teclado anda, anuncia, abre e volta um nível", async () => {
        await open("visao=mapa")
        fireEvent.keyDown(map(), { key: "ArrowRight" })
        fireEvent.keyDown(map(), { key: "ArrowRight" })
        expect(map().getAttribute("aria-activedescendant")).toBe(`plan-item-${P("Porto")}`)
        expect(screen.getByText(/Capítulo Porto, Sugerido/)).toBeTruthy()
        fireEvent.keyDown(map(), { key: "Enter" })
        expect(location.item).toBe(P("Porto"))
        fireEvent.keyDown(map(), { key: "Escape" })
        expect(location.item).toBeNull()
    })

    it("clicar na faixa enquadra o arco, e o botão dela abre o painel dele", async () => {
        server = { ...server, arcs: [{ id: P("barao"), title: "A vingança do barão", color: "#aa3355", summary: "" }], nodes: server.nodes.map((item) => (item.kind === "chapter" ? { ...item, arcIds: [P("barao")] } : item)) }
        await open("visao=mapa")
        const before = setViewport.calls.length
        fireEvent.click(screen.getByTestId(`plan-arc-${P("barao")}`))
        expect(setViewport.calls).toHaveLength(before + 1)
        expect(location.arc).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: "Abrir o arco A vingança do barão" }))
        expect(location).toMatchObject({ area: "arcos-e-tempo", arcs: "arcos", arc: P("barao") })
        expect(setViewport.calls).toHaveLength(before + 1)
    })

    it("numa versão antiga, a faixa do arco não leva ao painel dele", async () => {
        const answer = http.get.getMockImplementation()!
        const past = plan(add("Pacto", "chapter"))
        http.get.mockImplementation(async (url: string) => (url.endsWith("/plan/versions/1") ? ok({ version: 1, kind: "original", name: "", createdAt: "2026-12-01T12:00:00Z", counts: { chapter: 1 }, ...past, arcs: [{ id: P("barao"), title: "A vingança do barão", color: "#aa3355", summary: "" }], nodes: past.nodes.map((item) => ({ ...item, arcIds: [P("barao")] })), entries: [], facts: [], scenes: [], images: [] }) : answer(url)))
        await open("visao=mapa")
        fireEvent.click(screen.getByRole("button", { name: "Versões" }))
        fireEvent.click(await screen.findByRole("button", { name: /^Ver Plano original/ }))
        expect(await screen.findByTestId(`plan-arc-${P("barao")}`)).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Abrir o arco A vingança do barão" })).toBeNull()
    })

    it("ligar dois itens cria o caminho", async () => {
        await open("visao=mapa")
        act(() => flowItems.connect!({ source: P("Porto"), target: P("Taverna") }))
        await waitFor(() => expect(server.paths).toMatchObject([{ from: P("Porto"), to: P("Taverna") }]))
    })

    const drag = (name: string, to: { x: number; y: number }, pointerType = "mouse") => {
        fireEvent.pointerDown(screen.getByTestId(`plan-grip-${P(name)}`), { button: 0, clientX: 0, clientY: 0, pointerType })
        fireEvent.pointerMove(window, { clientX: to.x, clientY: to.y })
    }
    const screenAt = (x: number, y: number) => ({ x: x * flowState.transform[2] + flowState.transform[0], y: y * flowState.transform[2] + flowState.transform[1] })

    it("arrastar pela alça reordena; Esc desiste", async () => {
        await open("visao=mapa")
        const box = planLayout(server).boxes.get(P("Taverna"))!
        const before = screenAt(box.x + 4, box.y + 20)
        drag("Porto", before)
        expect(screen.getByTestId("plan-drop-mark")).toBeTruthy()
        fireEvent.keyDown(window, { key: "Escape" })
        fireEvent.pointerUp(window)
        expect(posts()).toHaveLength(0)
        drag("Porto", before)
        fireEvent.pointerUp(window)
        await waitFor(() => expect(node(server, "Porto").order).toBe(0))
    })

    it("no toque, a alça não arrasta", async () => {
        await open("visao=mapa")
        drag("Porto", { x: 5, y: 5 }, "touch")
        expect(screen.queryByTestId("plan-drop-mark")).toBeNull()
    })

    it("o arraste vale para a revisão do começo do gesto, mesmo que o plano mude no meio dele", async () => {
        await open("visao=mapa")
        const box = planLayout(server).boxes.get(P("Taverna"))!
        drag("Porto", screenAt(box.x + 4, box.y + 20))
        server = { ...server, ...applyPlan(server, [update("Porto", { title: "Cais" })]), revision: 5 }
        await act(() => client.invalidateQueries())
        await screen.findAllByText("Cais")
        fireEvent.pointerUp(window)
        await waitFor(() => expect(posts()).toHaveLength(1))
        expect(posts()[0]!.headers["If-Match"]).toBe("4")
    })

    it("caminho com rótulo e caminho que volta aparecem no mapa", async () => {
        const content = applyPlan(server, [connect("Porto", "Taverna", "Se fugirem")])
        server = { ...server, ...content }
        await open("visao=mapa")
        expect(screen.getByText("Se fugirem")).toBeTruthy()
        expect(screen.getByText("Volta a um ponto anterior")).toBeTruthy()
    })
})

describe("Linha do tempo — história e níveis (DND-128)", () => {
    it("grava os níveis do capítulo pelo painel; a sessão não tem níveis", async () => {
        await open(`area=linha-do-tempo&item=${P("Taverna")}`)
        const panel = await screen.findByTestId("plan-item-panel")
        fireEvent.change(within(panel).getByLabelText("Nível inicial"), { target: { value: "1" } })
        fireEvent.change(within(panel).getByLabelText("Nível final"), { target: { value: "4" } })
        fireEvent.click(within(panel).getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(posts().at(-1)?.body.commands).toEqual([{ type: "update", id: P("Taverna"), changes: { levels: { from: 1, to: 4 } } }]))
        fireEvent.click(row("Encontro"))
        await waitFor(() => expect(screen.getByTestId("plan-item-panel").textContent).toContain("Encontro"))
        expect(screen.queryByLabelText("Nível inicial")).toBeNull()
    })

    it("mostra a história recolhida e abre as partes que têm texto", async () => {
        server = { ...server, story: { synopsis: "Uma ilha some.", premise: "", context: "", tone: "", conflict: "", endings: [{ id: P("fim"), title: "A ilha volta", text: "Todos lembram." }] } }
        await open()
        expect(screen.queryByText("Uma ilha some.")).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: "História" }))
        expect(screen.getByText("Uma ilha some.")).toBeTruthy()
        expect(screen.getByText("A ilha volta")).toBeTruthy()
        expect(screen.queryByText("Premissa")).toBeNull()
    })
})

describe("Linha do tempo — caminhos de duração (DND-175)", () => {
    const essential = { ...emptyRoute(120), scenes: [change("Briga", "skip", { transition: "Alguém conta." })] }
    beforeEach(() => {
        const answer = http.get.getMockImplementation()!
        const script = { scenes: [{ id: P("Briga"), title: "Briga", summary: "", involved: [] }], blocks: [] }
        http.get.mockImplementation(async (url: string) =>
            url === `/campaigns/c1/session-routes/${P("Encontro")}` ? ok(routesDto({ script }, { ...noRoutes(), routes: { essential, extended: emptyRoute(300) }, applied: { key: "essential", plan: essential } }, { session: { id: P("Encontro"), title: "Encontro" } })) : answer(url),
        )
    })
    const routes = () => within(screen.getByRole("group", { name: "Caminho de duração" }))

    it.each(["lista", "mapa"])("marca a cena do caminho em uso na visão %s, sem mexer no plano", async (mode) => {
        await open(`visao=${mode}&item=${P("Encontro")}`)
        await screen.findByRole("group", { name: "Caminho de duração" })
        const place = () => (mode === "lista" ? row("Briga") : card("Briga"))
        const marked = () => /pulada/i.test(place()?.outerHTML ?? "")
        const moves = setViewport.calls.length
        await waitFor(() => expect(marked()).toBe(true))
        fireEvent.click(routes().getByRole("button", { name: /Planejado/ }))
        await waitFor(() => expect(marked()).toBe(false))
        expect(setViewport.calls).toHaveLength(moves)
        expect(http.post).not.toHaveBeenCalled()
    })
    it("diz o que falta preparar no caminho à vista, e a pendência sai com a cena pulada", async () => {
        const answer = http.get.getMockImplementation()!
        const script = { scenes: [{ id: P("Briga"), title: "Briga", summary: "", involved: [] }], blocks: [] }
        const kept = { ...emptyRoute(300), scenes: [change("Briga", "expand", { minutes: 40 })] }
        http.get.mockImplementation(async (url: string) =>
            url === `/campaigns/c1/session-routes/${P("Encontro")}` ? ok(routesDto({ script, pending: new Map([[P("Briga"), ["cena da mesa"]]]) }, { ...noRoutes(), routes: { essential, extended: kept } }, { session: { id: P("Encontro"), title: "Encontro" } })) : answer(url),
        )
        await open(`item=${P("Encontro")}`)
        await screen.findByRole("group", { name: "Caminho de duração" })
        fireEvent.click(routes().getByRole("button", { name: /Essencial/ }))
        expect(screen.queryByText(/Falta preparar em/)).toBeNull()
        fireEvent.click(routes().getByRole("button", { name: /Estendido/ }))
        const missing = within(screen.getByRole("list", { name: "Falta preparar no Estendido" }))
        expect(missing.getByText("Falta preparar em “Briga”: cena da mesa.")).toBeTruthy()
        fireEvent.click(missing.getByRole("button", { name: "Ver cena" }))
        expect(location.item).toBe(P("Briga"))
        fireEvent.click(routes().getByRole("button", { name: /Essencial/ }))
        expect(screen.queryByText(/Falta preparar em/)).toBeNull()
    })
    it("leva à comparação da sessão no caminho à vista, e fora dela não aparece", async () => {
        await open(`item=${P("Briga")}`)
        await screen.findByRole("group", { name: "Caminho de duração" })
        fireEvent.click(routes().getByRole("button", { name: /Estendido/ }))
        expect(screen.getByText("O Estendido ainda não foi montado.")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Comparar caminhos" }))
        expect(location).toMatchObject({ area: "sessoes", script: P("Encontro"), routes: "extended" })
        cleanup()
        await open(`item=${P("Porto")}`)
        await screen.findByTestId("plan-item-panel")
        expect(screen.queryByRole("group", { name: "Caminho de duração" })).toBeNull()
    })
    it("ao comparar com a história, as marcas saem", async () => {
        await open(`item=${P("Briga")}&comparar=sim`)
        await screen.findByTestId("plan-item-panel")
        expect(screen.queryByRole("group", { name: "Caminho de duração" })).toBeNull()
        expect(row("Briga").textContent).not.toContain("Pulada")
    })
})
