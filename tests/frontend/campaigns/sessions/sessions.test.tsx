/** @vitest-environment happy-dom */
import { useEffect, useMemo, useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { P } from "../../../backend/campaigns/plan/build"
import type { PrepBlockDto, PrepRunDto, PrepSceneDto, PrepSessionDto, SessionPrepDto, SessionPrepsDto } from "@/features/campaigns/session-prep/dto"
import type { PrepContent } from "@/features/campaigns/session-prep/schema"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import type { Campaign } from "@/features/campaigns/types"
import { useMarkedPlace } from "@/features/campaigns/hooks/useMarkedPlace"
import { parsePreparation, preparationQuery, type PreparationLocation } from "@/features/campaigns/world/links"
import { SessionsView } from "@/features/campaigns/components/preparation/sessions/SessionsView"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
// O editor visual tem os testes dele; aqui interessa o texto que chega.
vi.mock("@/features/campaigns/components/journal/editor/JournalMarkdownEditor", () => ({
    JournalMarkdownEditor: ({ label, value, onChange }: { label: string; value: string; onChange: (text: string) => void }) => <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />,
}))

const ok = <T,>(data: T) => ({ data: { success: true, data } })
const conflict = () => Object.assign(new Error("Mudou"), { isAxiosError: true, response: { status: 409, data: { success: false, error: "O roteiro mudou.", code: "REVISION_CONFLICT" } } })
const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign
const S = P("Descida")
const path = `/campaigns/c1/session-prep/${S}`
const places = `/campaigns/c1/scene-prep/sessions/${S}`

const block = (name: string, scene: string | null, order: number, content: PrepContent, over: Partial<PrepBlockDto> = {}): PrepBlockDto => ({ id: P(name), sceneId: scene && P(scene), order, content, trace: [], alerts: [], edited: false, locked: false, suggestion: null, revision: 2, ...over })
const text = (kind: "aloud" | "development" | "notes" | "recap" | "ending", value: string): PrepContent => ({ kind, title: "", text: value })
const scene = (name: string, over: Partial<PrepSceneDto> = {}): PrepSceneDto => ({ id: P(name), title: name, summary: "", involved: [], played: false, resources: [], ...over })
const run = (over: Partial<PrepRunDto> = {}): PrepRunDto => ({
    sessionId: S,
    revision: 3,
    state: "ready",
    failure: null,
    progress: { stage: "check", done: 1, total: 1 },
    manual: false,
    waiting: [],
    alone: [],
    rewriting: null,
    cost: { calls: 0, usd: null } as PrepRunDto["cost"],
    round: { calls: 0, usd: null, stages: {} } as unknown as PrepRunDto["round"],
    startedAt: "2026-12-20T10:00:00Z",
    finishedAt: "2026-12-20T10:05:00Z",
    ...over,
})
const timing = { required: 120, optional: 30, target: 180, missing: 0, fit: "ok" as const }
const session = (name: string, over: Partial<PrepSessionDto> = {}): PrepSessionDto => ({ id: P(name), title: name, summary: "", chapter: { id: P("Cripta"), title: "Cripta" }, lived: false, scenes: 0, blocks: 0, timing: { ...timing, required: 0, optional: 0 }, route: null, scopes: null, lost: [], run: null, ...over })

let list: SessionPrepsDto
let detail: SessionPrepDto
let location: PreparationLocation
let rejects: Error[]
const sent = (end: string) => http.post.mock.calls.filter(([url]) => url === `${path}/${end}`).map(([, body, config]) => ({ body, seen: (config as { headers?: Record<string, string> } | undefined)?.headers?.["If-Match"] }))
const setBlock = (name: string, change: Partial<PrepBlockDto>) => (detail = { ...detail, blocks: detail.blocks.map((row) => (row.id === P(name) ? { ...row, ...change } : row)) })

beforeEach(() => {
    vi.clearAllMocks()
    rejects = []
    list = {
        campaignId: "c1",
        canEdit: true,
        ai: { available: true, reason: null },
        pacing: { minutes: 180, pace: "normal" },
        planned: null,
        recent: null,
        party: null,
        houseRules: "Poção como ação bônus.",
        sessions: [session("Chegada", { lived: true }), session("Descida", { scenes: 2, blocks: 4, run: run() }), session("Ritual"), session("Fuga")],
    }
    detail = {
        campaignId: "c1",
        canEdit: true,
        planRevision: 7,
        session: { id: S, title: "Descida", summary: "O grupo desce.", chapter: { id: P("Cripta"), title: "Cripta" }, lived: false, happened: false },
        run: run(),
        config: { minutes: 180, pace: "normal", freedom: "balanced", scopes: [], guidance: "" },
        gaps: [],
        trimmed: 0,
        scenes: [scene("Portão", { resources: [{ key: "scene", kind: "scene", label: "Cena da mesa", state: "available", note: "", options: [{ id: "cena1", name: "Portão da cripta" }] }] }), scene("Altar")],
        blocks: [
            block("lembra", null, 0, text("recap", "Vocês chegaram à vila.")),
            block("fecha", null, 1, text("ending", "O sino toca.")),
            block("runas", "Portão", 0, text("aloud", "Runas brilham.")),
            block("vela", "Portão", 1, { ...emptyBlock("npc", "Irmã Vela"), objective: "Proteger o selo." }),
        ],
        timing,
        route: null,
        place: null,
        entries: [],
        catalog: {},
        images: [],
        catalogImages: {},
        sources: { titles: {}, labels: {} },
    }
    http.get.mockImplementation(async (url: string) => {
        if (url === "/campaigns/c1/session-prep") return ok(list)
        if (url === path) return ok(detail)
        if (url === places) return ok({ campaignId: "c1", canEdit: true, ai: { available: true, reason: null }, places: [] })
        if (url === `${path}/versions`) return ok([{ version: 4, kind: "auto", name: "", createdAt: "2026-12-20T09:00:00Z", scenes: 2, blocks: 3 }])
        if (url === `${path}/versions/4`) return ok({ version: 4, kind: "auto", name: "", createdAt: "2026-12-20T09:00:00Z", scenes: 2, blocks: 3, entries: [], catalog: {}, images: [], catalogImages: {}, script: { scenes: detail.scenes, blocks: [block("runas", "Portão", 0, text("aloud", "Runas apagadas."))] } })
        return ok({ items: [], more: false })
    })
    http.post.mockImplementation(async (url: string, body: unknown) => {
        if (url.endsWith("/estimate")) return ok({ sessions: (body as { sessions: { id: string }[] }).sessions.map(({ id }) => ({ id, scopes: [], calls: 8, usd: 0.2 })), calls: 8, usd: 0.2 })
        const error = rejects.shift()
        if (error) throw error
        if (url.endsWith("/start")) return ok(list)
        const command = body as { type?: string; content?: PrepContent; locked?: boolean }
        const target = detail.blocks.find((row) => url === `${path}/blocks/${row.id}`)
        if (target && command.type === "edit") detail = { ...detail, blocks: detail.blocks.map((row) => (row === target ? { ...row, content: command.content!, edited: true, revision: row.revision + 1 } : row)) }
        if (target && command.type === "lock") detail = { ...detail, blocks: detail.blocks.map((row) => (row === target ? { ...row, locked: command.locked!, revision: row.revision + 1 } : row)) }
        return ok(detail)
    })
})

function Screen({ start }: { start: string }) {
    const [now, setNow] = useState(() => parsePreparation(new URLSearchParams(start)))
    useEffect(() => void (location = now), [now])
    useMarkedPlace(now.mark)
    const navigation = useMemo(() => ({ location: now, go: (next: Partial<PreparationLocation>) => setNow((before) => ({ ...before, ...next })), windowed: false }), [now])
    return <SessionsView campaign={campaign} navigation={navigation} active />
}
const openList = async () => {
    renderWithQueryClient(<Screen start="area=sessoes" />)
    await screen.findByRole("heading", { name: /^Sessões/ })
}
const openScript = async () => {
    const view = renderWithQueryClient(<Screen start={`area=sessoes&roteiro=${S}`} />)
    await screen.findByRole("heading", { name: "Descida" })
    return view
}
const card = (name: string) => screen.getAllByTestId("session-card").find((row) => within(row).queryByRole("button", { name }))!
const piece = (name: string | RegExp) => screen.getByRole("article", { name })
const menu = async (name: string, action: RegExp | string) => {
    fireEvent.pointerDown(screen.getByRole("button", { name }), { button: 0, pointerType: "mouse" })
    fireEvent.click(await screen.findByRole("menuitem", { name: action }))
}

describe("Sessões — aberta por outra tela num trecho", () => {
    it("destaca e foca o trecho pedido entre os outros, depois que o roteiro carrega", async () => {
        renderWithQueryClient(<Screen start={`area=sessoes&roteiro=${S}&marca=target:${P("vela")}`} />)
        const vela = await screen.findByRole("article", { name: /Irmã Vela/ })
        await waitFor(() => expect(document.activeElement).toBe(vela))
        expect([...document.querySelectorAll("[data-marked]")]).toEqual([vela])
    })
})

describe("Sessões — escolher o que preparar", () => {
    it("prepara duas de três em lote, sem oferecer a que já aconteceu", async () => {
        await openList()
        expect(within(card("Chegada")).queryByRole("button", { name: /Preparar/ })).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: "Preparar várias" }))
        const bar = await screen.findByRole("region", { name: "Escolher sessões para preparar" })
        expect(within(card("Chegada")).queryByRole("checkbox")).toBeNull()
        fireEvent.click(screen.getByRole("checkbox", { name: "Preparar “Ritual”" }))
        fireEvent.click(screen.getByRole("checkbox", { name: "Preparar “Descida”" }))
        expect(within(bar).getByText("2 sessões escolhidas de até 10.")).toBeTruthy()
        fireEvent.click(within(bar).getByRole("button", { name: "Continuar" }))
        const dialog = await screen.findByRole("dialog", { name: "Preparar 2 sessões" })
        await within(dialog).findByText(/Cerca de 8 pedidos à IA/)
        fireEvent.change(within(dialog).getByLabelText(/Orientação/), { target: { value: "Mais tensão" } })
        fireEvent.click(within(dialog).getByRole("button", { name: "Preparar" }))
        await waitFor(() => expect(http.post.mock.calls.filter(([url]) => url === "/campaigns/c1/session-prep/start")).toHaveLength(1))
        // Na ordem do plano, não na dos cliques.
        expect(http.post.mock.calls.find(([url]) => (url as string).endsWith("/start"))![1]).toEqual({
            sessions: [{ id: S, revision: 3, scopes: null }, { id: P("Ritual"), revision: 0, scopes: null }],
            minutes: 180,
            pace: "normal",
            freedom: "balanced",
            guidance: "Mais tensão",
            houseRules: "Poção como ação bônus.",
        })
        await waitFor(() => expect(screen.queryByTestId("session-setup")).toBeNull())
        expect(location.script).toBeNull()
    })

    it("preparar de novo parte dos trechos da última vez, inclusive nenhum, até o mestre voltar aos citados", async () => {
        const last = [{ materialId: P("Livro"), version: 1, from: 12, to: 13 }]
        list = { ...list, sessions: [session("Descida", { run: run(), scopes: last }), session("Ritual", { run: run({ sessionId: P("Ritual") }), scopes: [] })] }
        await openList()
        fireEvent.click(screen.getByRole("button", { name: "Preparar várias" }))
        const bar = await screen.findByRole("region", { name: "Escolher sessões para preparar" })
        for (const name of ["Descida", "Ritual"]) fireEvent.click(screen.getByRole("checkbox", { name: `Preparar “${name}”` }))
        fireEvent.click(within(bar).getByRole("button", { name: "Continuar" }))
        const dialog = await screen.findByRole("dialog", { name: "Preparar 2 sessões" })
        expect(within(dialog).getByLabelText<HTMLInputElement>("Primeira página").value).toBe("12")
        expect(within(dialog).getByText(/Nenhum trecho escolhido/)).toBeTruthy()
        const chosen = () => (http.post.mock.calls.filter(([url]) => (url as string).endsWith("/estimate")).at(-1)![1] as { sessions: { scopes: unknown }[] }).sessions.map((row) => row.scopes)
        await waitFor(() => expect(chosen()).toEqual([last, []]))
        fireEvent.click(within(dialog).getAllByRole("button", { name: "Usar o que a sessão cita" })[0]!)
        await waitFor(() => expect(chosen()).toEqual([null, []]))
        await within(dialog).findByText(/Cerca de 8 pedidos à IA/)
        fireEvent.click(within(dialog).getByRole("button", { name: "Preparar" }))
        await waitFor(() => expect(http.post.mock.calls.find(([url]) => (url as string).endsWith("/start"))?.[1]).toMatchObject({ sessions: [{ scopes: null }, { scopes: [] }] }))
    })

    it("diz qual versão do material vai ler, e a que saiu da campanha pede nova escolha antes de começar", async () => {
        const book = { id: P("Livro"), title: "Livro", current: { version: 2, counts: { total: 40, done: 40 } } }
        const answer = http.get.getMockImplementation()!
        http.get.mockImplementation(async (url: string) => (url === "/campaigns/c1/materials" ? ok({ items: [book] }) : answer(url)))
        const last = { materialId: P("Livro"), version: 1, from: 12, to: 13 }
        list = { ...list, sessions: [session("Descida", { run: run(), scopes: [last] }), session("Ritual", { run: run({ sessionId: P("Ritual") }), scopes: [last], lost: [{ materialId: P("Livro"), version: 1 }] })] }
        await openList()
        fireEvent.click(screen.getByRole("button", { name: "Preparar várias" }))
        const bar = await screen.findByRole("region", { name: "Escolher sessões para preparar" })
        for (const name of ["Descida", "Ritual"]) fireEvent.click(screen.getByRole("checkbox", { name: `Preparar “${name}”` }))
        fireEvent.click(within(bar).getByRole("button", { name: "Continuar" }))
        const dialog = await screen.findByRole("dialog", { name: "Preparar 2 sessões" })
        expect(await within(dialog).findByText("Lê a versão 1, a da última preparação. A atual é a 2.")).toBeTruthy()
        expect(within(dialog).getByRole("alert").textContent).toContain("não está mais na campanha")
        const go = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Preparar" })
        expect(go.disabled).toBe(true)
        expect(http.post).not.toHaveBeenCalled()
        fireEvent.click(within(within(dialog).getByRole("group", { name: "Trecho 1 de “Ritual”" })).getByRole("button", { name: "Usar a versão atual" }))
        await waitFor(() => expect(go.disabled).toBe(false))
        fireEvent.click(go)
        await waitFor(() => expect(http.post.mock.calls.find(([url]) => (url as string).endsWith("/start"))?.[1]).toMatchObject({ sessions: [{ scopes: [last] }, { scopes: [{ ...last, version: 2 }] }] }))
    })

    it("mostra por quem cada uma espera, e a que falhou recomeça sozinha", async () => {
        list = { ...list, sessions: [session("Descida", { run: run({ state: "failed", failure: "O modelo não respondeu." }) }), session("Ritual", { run: run({ sessionId: P("Ritual"), state: "running", waiting: [P("Fuga")], finishedAt: null }) }), session("Fuga", { run: run({ sessionId: P("Fuga"), state: "running", progress: { stage: "scene", done: 2, total: 6 }, finishedAt: null }) })] }
        await openList()
        expect(within(card("Ritual")).getByText("Esperando “Fuga”")).toBeTruthy()
        expect(within(card("Fuga")).getByText("Cena 3 de 6")).toBeTruthy()
        fireEvent.click(within(card("Descida")).getByRole("button", { name: "Tentar de novo: Descida" }))
        await waitFor(() => expect(sent("retry")[0]?.seen).toBe("3"))
        fireEvent.click(within(card("Fuga")).getByRole("button", { name: "Parar: Fuga" }))
        await waitFor(() => expect(http.post).toHaveBeenCalledWith(`/campaigns/c1/session-prep/${P("Fuga")}/cancel`, {}, { headers: { "If-Match": "3" } }))
    })

    it("abre o roteiro num endereço próprio e volta à lista", async () => {
        await openList()
        fireEvent.click(within(card("Descida")).getByRole("button", { name: "Descida" }))
        await screen.findByRole("heading", { name: "Descida" })
        expect(preparationQuery(location)).toBe(`area=sessoes&roteiro=${S}`)
        fireEvent.click(screen.getByRole("button", { name: "Todas as sessões" }))
        await screen.findByRole("heading", { name: /^Sessões/ })
    })

    it("sem sessões no plano, leva à linha do tempo", async () => {
        list = { ...list, sessions: [] }
        renderWithQueryClient(<Screen start="area=sessoes" />)
        fireEvent.click(await screen.findByRole("button", { name: "Ir para a linha do tempo" }))
        expect(location.area).toBe("linha-do-tempo")
    })
})

describe("Sessões — o roteiro", () => {
    it("vai do começo ao fim, com as cenas no meio e quem ainda não tem ficha", async () => {
        await openScript()
        expect(within(screen.getByRole("region", { name: "Começo" })).getByText("Vocês chegaram à vila.")).toBeTruthy()
        expect(within(screen.getByRole("region", { name: "Fim" })).getByText("O sino toca.")).toBeTruthy()
        const scenes = screen.getAllByTestId("script-scene")
        expect(scenes.map((row) => row.getAttribute("aria-labelledby"))).toEqual([`scene-title-${P("Portão")}`, `scene-title-${P("Altar")}`])
        expect(within(scenes[0]!).getByText("Proteger o selo.")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Apoio" }))
        fireEvent.click(await screen.findByRole("button", { name: "Criar ficha de Irmã Vela" }))
        await waitFor(() => expect(sent("records")[0]?.body).toEqual({ items: [{ blockId: P("vela"), rowId: null }] }))
    })

    it("se os lugares não carregam, o roteiro continua e oferece tentar de novo", async () => {
        const answer = http.get.getMockImplementation()!
        let down = true
        http.get.mockImplementation(async (url: string) => {
            if (url === places && down) throw new Error("fora do ar")
            return answer(url)
        })
        await openScript()
        const retry = await screen.findByRole("button", { name: /Lugares não carregaram/ })
        expect(screen.getAllByTestId("script-scene")).toHaveLength(2)
        down = false
        fireEvent.click(retry)
        expect(await screen.findByRole("button", { name: "Lugares" })).toBeTruthy()
        expect(screen.queryByRole("button", { name: /Lugares não carregaram/ })).toBeNull()
    })

    it("o texto não salvo continua ao ir à lista e voltar, e salvar manda a revisão vista", async () => {
        await openScript()
        fireEvent.click(screen.getByRole("button", { name: "Editar Irmã Vela" }))
        fireEvent.change(screen.getByLabelText("O que quer"), { target: { value: "Fugir." } })
        fireEvent.click(screen.getByRole("button", { name: "Todas as sessões" }))
        await screen.findByRole("heading", { name: /^Sessões/ })
        expect(within(card("Descida")).getByText("Texto não salvo")).toBeTruthy()
        fireEvent.click(within(card("Descida")).getByRole("button", { name: "Descida" }))
        expect((await screen.findByLabelText<HTMLTextAreaElement>("O que quer")).value).toBe("Fugir.")
        fireEvent.click(screen.getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(screen.queryByRole("button", { name: "Salvar" })).toBeNull())
        expect(sent(`blocks/${P("vela")}`)).toEqual([{ body: { type: "edit", content: expect.objectContaining({ kind: "npc", objective: "Fugir." }) }, seen: "2" }])
        expect(within(piece(/Irmã Vela/)).getByText("Editado por você")).toBeTruthy()
    })

    it("se o trecho mudou por outra janela, o texto do mestre fica e ele vê o que está salvo", async () => {
        await openScript()
        fireEvent.click(screen.getByRole("button", { name: "Editar Leitura em voz alta" }))
        fireEvent.change(screen.getByLabelText("Texto"), { target: { value: "Minhas runas." } })
        rejects = [conflict()]
        setBlock("runas", { content: text("aloud", "Runas de outra janela."), revision: 3 })
        fireEvent.click(screen.getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(sent(`blocks/${P("runas")}`).at(-1)?.seen).toBe("2"))
        await screen.findByText(/Este trecho mudou enquanto você escrevia/)
        expect(screen.getByLabelText<HTMLTextAreaElement>("Texto").value).toBe("Minhas runas.")
        expect(screen.getByText("Runas de outra janela.")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Salvar por cima" }))
        await waitFor(() => expect(sent(`blocks/${P("runas")}`).at(-1)?.seen).toBe("3"))
        await waitFor(() => expect(screen.queryByRole("button", { name: /^Salvar/ })).toBeNull())
    })

    it("se a tela se atualizar com o editor aberto, só troca o texto da outra janela se o mestre mandar", async () => {
        await openScript()
        fireEvent.click(screen.getByRole("button", { name: "Editar Leitura em voz alta" }))
        fireEvent.change(screen.getByLabelText("Texto"), { target: { value: "Minhas runas." } })
        setBlock("runas", { content: text("aloud", "Runas de outra janela."), revision: 3 })
        // Qualquer ação traz o roteiro de agora.
        await menu("Ações de Irmã Vela", "Bloquear para a IA")
        await screen.findByText(/Este trecho mudou enquanto você escrevia/)
        expect(screen.queryByRole("button", { name: "Salvar" })).toBeNull()
        fireEvent.submit(screen.getByLabelText("Texto").closest("form")!)
        expect(sent(`blocks/${P("runas")}`)).toEqual([])
        expect(screen.getByLabelText<HTMLTextAreaElement>("Texto").value).toBe("Minhas runas.")
        fireEvent.click(screen.getByRole("button", { name: "Salvar por cima" }))
        await waitFor(() => expect(sent(`blocks/${P("runas")}`)).toEqual([{ body: { type: "edit", content: text("aloud", "Minhas runas.") }, seen: "3" }]))
    })

    it("mostra a versão da IA ao lado do texto editado, e o mestre escolhe", async () => {
        setBlock("runas", { edited: true, suggestion: { content: text("aloud", "Runas sussurram."), trace: [], alerts: [], reason: "update" } })
        await openScript()
        const own = piece("Leitura em voz alta")
        expect(within(own).getByText("Runas brilham.")).toBeTruthy()
        const suggestion = within(own).getByTestId("script-suggestion")
        expect(within(suggestion).getByText("Runas sussurram.")).toBeTruthy()
        fireEvent.click(within(suggestion).getByRole("button", { name: "Manter a minha" }))
        await waitFor(() => expect(sent(`blocks/${P("runas")}`)).toEqual([{ body: { type: "suggestion", use: false }, seen: "2" }]))
    })

    it("bloqueado para a IA, o trecho não oferece reescrever", async () => {
        await openScript()
        await menu("Ações de Irmã Vela", "Bloquear para a IA")
        await waitFor(() => expect(within(piece(/Irmã Vela/)).getByText("Bloqueado")).toBeTruthy())
        fireEvent.pointerDown(screen.getByRole("button", { name: "Ações de Irmã Vela" }), { button: 0, pointerType: "mouse" })
        for (const name of ["Aprofundar…", "Pedir alternativa…", "Refazer…"]) expect((await screen.findByRole("menuitem", { name })).getAttribute("aria-disabled")).toBe("true")
    })

    it("pede para refazer só uma cena, com a orientação", async () => {
        await openScript()
        await menu("Ações da cena Portão", "Refazer a cena…")
        const dialog = await screen.findByRole("dialog", { name: "Refazer: Portão" })
        fireEvent.change(within(dialog).getByLabelText(/O que você quer/), { target: { value: "Sem combate" } })
        fireEvent.click(within(dialog).getByRole("button", { name: "Refazer" }))
        await waitFor(() => expect(sent("rewrite")).toEqual([{ body: { mode: "redo", target: { type: "scene", id: P("Portão") }, guidance: "Sem combate" }, seen: "3" }]))
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    })

    it("move trechos e cenas sem arrastar", async () => {
        await openScript()
        await menu("Ações de Irmã Vela", "Mover para cima")
        await waitFor(() => expect(sent(`blocks/${P("vela")}`)).toEqual([{ body: { type: "move", sceneId: P("Portão"), index: 0 }, seen: "2" }]))
        await menu("Ações da cena Portão", "Mover para baixo")
        await waitFor(() => expect(sent("scenes")).toEqual([{ body: { type: "move", id: P("Portão"), index: 1 }, seen: "7" }]))
    })

    it("a alça reordena pelo teclado", async () => {
        const rect = (top: number) => ({ top, bottom: top + 40, left: 0, right: 200, width: 200, height: 40, x: 0, y: top, toJSON: () => ({}) }) as DOMRect
        vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
            const item = this.closest("li")
            return rect(item ? [...item.parentElement!.children].indexOf(item) * 50 : 0)
        })
        await openScript()
        const handle = within(screen.getByRole("navigation", { name: "Cenas da sessão" })).getByRole("button", { name: "Reordenar “Portão”" })
        handle.focus()
        fireEvent.keyDown(handle, { code: "Space" })
        await screen.findByText(/^“Portão” .*posição 1 de 2\.$/)
        fireEvent.keyDown(document, { code: "ArrowDown" })
        await screen.findByText("“Portão” sobre a posição 2 de 2.")
        fireEvent.keyDown(document, { code: "Space" })
        await waitFor(() => expect(sent("scenes")).toEqual([{ body: { type: "move", id: P("Portão"), index: 1 }, seen: "7" }]))
        vi.restoreAllMocks()
    })

    it("cria um trecho no lugar e recusa salvar em branco", async () => {
        await openScript()
        await menu("Adicionar trecho: Altar", "Notas privadas")
        const fresh = await screen.findByRole("region", { name: "Novo trecho: Notas privadas" })
        fireEvent.click(within(fresh).getByRole("button", { name: "Salvar" }))
        expect(within(fresh).getByRole("alert").textContent).toBe("Escreva algo ou descarte o trecho.")
        fireEvent.change(within(fresh).getByLabelText("Texto"), { target: { value: "O altar é falso." } })
        fireEvent.click(within(fresh).getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(sent("blocks")).toHaveLength(1))
        expect(sent("blocks")[0]!.body).toEqual({ id: expect.any(String), sceneId: P("Altar"), index: null, content: { kind: "notes", title: "", text: "O altar é falso." } })
    })

    it("liga a cena da mesa sugerida pelo nome", async () => {
        await openScript()
        expect(screen.getByText("Mesa: 0 de 1 recurso")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Ligar “Portão da cripta”" }))
        await waitFor(() => expect(sent(`scenes/${P("Portão")}/resource`)).toEqual([{ body: { kind: "scene", id: "cena1" }, seen: "7" }]))
    })

    it("restaura um trecho só, vendo antes como ele era", async () => {
        await openScript()
        await menu("Ações de Leitura em voz alta", "Histórico")
        const dialog = await screen.findByTestId("script-versions")
        fireEvent.click(await within(dialog).findByRole("button", { name: /^Ver Cópia automática/ }))
        await within(dialog).findByText("Runas apagadas.")
        fireEvent.click(within(dialog).getByRole("button", { name: "Restaurar este trecho" }))
        fireEvent.click(await screen.findByRole("button", { name: "Restaurar" }))
        await waitFor(() => expect(sent("versions/4/restore")[0]?.body).toEqual({ blockId: P("runas") }))
        await waitFor(() => expect(screen.queryByTestId("script-versions")).toBeNull())
    })

    it("a cena já jogada não muda, e a sessão que aconteceu é só leitura", async () => {
        detail = { ...detail, scenes: [scene("Portão", { played: true }), scene("Altar")] }
        const view = await openScript()
        expect(within(piece("Leitura em voz alta")).queryByRole("button", { name: /Editar/ })).toBeNull()
        expect(screen.queryByRole("button", { name: "Ações da cena Portão" })).toBeNull()
        expect(screen.getByRole("button", { name: "Ações da cena Altar" })).toBeTruthy()
        view.unmount()
        detail = { ...detail, session: { ...detail.session, lived: true, happened: true } }
        await openScript()
        expect(screen.getByText(/Esta sessão já aconteceu/)).toBeTruthy()
        expect(screen.queryByRole("button", { name: /Adicionar trecho|Preparar|Nova cena|Editar/ })).toBeNull()
    })

    it("o texto de um trecho removido por outra janela aparece para copiar", async () => {
        await openScript()
        fireEvent.click(screen.getByRole("button", { name: "Editar Leitura em voz alta" }))
        fireEvent.change(screen.getByLabelText("Texto"), { target: { value: "Só meu." } })
        detail = { ...detail, blocks: detail.blocks.filter((row) => row.id !== P("runas")) }
        await menu("Ações de Irmã Vela", "Bloquear para a IA")
        const lost = await screen.findByRole("alert", { name: "Textos não salvos" })
        expect(within(lost).getByText("Só meu.")).toBeTruthy()
        fireEvent.click(within(lost).getByRole("button", { name: "Descartar" }))
        await waitFor(() => expect(screen.queryByRole("alert", { name: "Textos não salvos" })).toBeNull())
    })
})

describe("Sessões — one-shot", () => {
    it("sem a duração, a soma aparece e a lateral diz que não dá para comparar", async () => {
        detail = { ...detail, place: { at: 1, of: 1, last: true }, timing: { required: 220, optional: 0, target: null, missing: 0, fit: "unknown" } }
        await openScript()
        fireEvent.click(screen.getByRole("button", { name: "Apoio" }))
        expect(await screen.findByText("Não dá para saber se cabe: diga quanto dura cada sessão.")).toBeTruthy()
    })

    const shot = (at: number) => (detail = { ...detail, place: { at, of: 2, last: at === 2 }, timing: { ...timing, required: 175, slack: 20, fit: "over" } })

    it("na última, a duração mostra a folga e o fim fala dos três desfechos", async () => {
        shot(2)
        await openScript()
        fireEvent.click(screen.getByRole("button", { name: "Apoio" }))
        expect(await screen.findByText(/Sessão 2 de 2 da one-shot: a aventura termina nela/)).toBeTruthy()
        expect(screen.getByText(/O grupo joga 3 h, com 20 min de folga/)).toBeTruthy()
        expect(screen.getByText(/vitória, sucesso parcial e derrota\. Um gancho para depois é opcional/)).toBeTruthy()
    })

    it("na primeira, o fim é uma pausa", async () => {
        shot(1)
        await openScript()
        expect(screen.getByText(/Onde a história pausa/)).toBeTruthy()
        expect(screen.queryByText(/sucesso parcial/)).toBeNull()
    })

    it("na convencional, nada disso aparece", async () => {
        await openScript()
        expect(screen.queryByText(/de folga|da one-shot|sucesso parcial/)).toBeNull()
    })
})
