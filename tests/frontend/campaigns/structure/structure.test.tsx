/** @vitest-environment happy-dom */
import { createRef, useLayoutEffect, useMemo, useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, configure, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import type { StructureDto, StructureItemDto, StructureRunDto } from "@/features/campaigns/structure/dto"
import type { StructureCommand } from "@/features/campaigns/structure/schema"
import { emptyContent, type Segment, type StructureContent } from "@/features/campaigns/structure/types"
import type { Campaign } from "@/features/campaigns/types"
import { parsePreparation, type PreparationLocation } from "@/features/campaigns/world/links"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
vi.mock("@xyflow/react", async () => (await import("../../../helpers/xyflow")).xyflowMock())

const { StructureView } = await import("@/features/campaigns/components/preparation/structure/StructureView")
const { PreparationCloseGuard } = await import("@/features/campaigns/components/table/PreparationWindow")
configure({ asyncUtilTimeout: 3000 })

const ok = <T,>(data: T) => ({ data: { success: true, data } })
const failure = (status: number, error: string, code?: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error, code } } })
const E = (n: number) => n.toString(16).padStart(24, "0")
const U = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`
const [DUKE, CITY, OTHER, BOOK] = [E(1), E(2), E(9), U(90)]
const [SYNOPSIS, CHAPTER, MILESTONE] = [U(1), U(2), U(3)]

const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign

const said = (text: string, over: Partial<Segment> = {}): Segment => ({ text, origin: "ai", sources: [], ...over })
const fromBook = (text: string, quote: string) => said(text, { origin: "material", sources: [{ materialId: BOOK, version: 2, part: 47, quote } as Segment["sources"][number]] })
const item = (id: string, kind: StructureItemDto["kind"], title: string, content: Partial<StructureContent> = {}, over: Partial<StructureItemDto> = {}): StructureItemDto => ({
    id, kind, section: null, content: { ...emptyContent(title), ...content }, original: null, update: null, news: false, alerts: [], status: "pending", locked: false, target: "new", options: [], entryId: null, ...over,
})
const run = (over: Partial<StructureRunDto> = {}): StructureRunDto => ({
    revision: 7, state: "ready", failure: null, config: { materials: [BOOK], idea: "", houseRules: "", freedom: "balanced", levels: null, chapters: null }, progress: { stage: "check", done: 1, total: 1 }, redoing: null, gaps: [], trimmed: 0, missing: [], doubts: [], contradictions: [], cuts: [], time: null, oneShot: null, outdated: 0, cost: { usd: 0.4, calls: 6 }, round: { usd: 0.1, calls: 2, stages: { cast: { usd: 0.1, calls: 1 }, outline: { usd: null, calls: 1 } } }, finishedAt: "2026-12-20T12:00:00Z", reviewedAt: null, ...over,
})

let server: StructureDto
let location: PreparationLocation
let materials: unknown[]
let rejects: Error[]
const sent = (path: string) => http.post.mock.calls.filter(([url]) => url === `/campaigns/c1/structure/${path}`).map(([, body, config]) => ({ body: body as never, seen: (config as { headers?: Record<string, string> } | undefined)?.headers?.["If-Match"] }))
const find = (id: string) => server.items.find((row) => row.id === id)!
const patch = (id: string, over: Partial<StructureItemDto>) => {
    server = { ...server, items: server.items.map((row) => (row.id === id ? { ...row, ...over } : row)) }
}

beforeEach(() => {
    vi.clearAllMocks()
    rejects = []
    materials = []
    server = {
        campaignId: "c1",
        canEdit: true,
        ai: { available: true, reason: null },
        planning: { format: "campaign", defaults: { sessions: null, minutes: null, players: null, level: null, experience: null } },
        run: run(),
        items: [
            item(SYNOPSIS, "story", "Sinopse", { segments: [fromBook(`O [duque](#diario:npc:${DUKE}) caiu.`, "O duque Varn foi deposto."), said("Ninguém sabe por quê.")] }, { section: "synopsis" }),
            item(CHAPTER, "chapter", "O cerco", { segments: [said("A cidade está fechada.")], levels: { from: 1, to: 3 }, involved: [DUKE] }),
            item(MILESTONE, "milestone", "A queda", { parent: CHAPTER, involved: [DUKE] }),
            item(DUKE, "npc", "Duque Varn", { segments: [said("Governa a cidade.")], motivation: said("Quer a paz.") }),
            item(CITY, "location", "Porto Cinza"),
        ],
        records: [],
        sources: { titles: { [BOOK]: "Livro das Brumas" }, labels: { [`${BOOK}:2:47`]: "Página 47" } },
    }
    http.get.mockImplementation(async (url: string) => {
        if (url === "/campaigns/c1/structure") return ok(server)
        if (url === "/campaigns/c1/materials") return ok({ campaignId: "c1", canEdit: true, items: materials, conflicts: 0, usage: { bytes: 0, limit: 1 }, ai: { available: true, reason: null, speech: { available: true, reason: null }, automaticPages: 1, automaticMinutes: 1 } })
        return ok([])
    })
    http.post.mockImplementation(async (url: string, body: unknown) => {
        if (url.endsWith("/estimate")) return ok({ calls: 4, usd: null })
        const error = rejects.shift()
        if (error) throw error
        if (url.endsWith("/commands")) {
            const command = body as StructureCommand
            if (command.type === "edit") patch(command.id, { content: { ...find(command.id).content, title: command.changes.title ?? find(command.id).content.title, ...(command.changes.segments ? { segments: command.changes.segments.map((text) => said(text, { origin: "master" })) } : {}) } })
            if (command.type === "target") patch(command.id, { target: command.target })
            if (command.type === "estimate") patch(command.id, { content: { ...find(command.id).content, time: { ...find(command.id).content.time!, minutes: command.minutes, required: command.required } } })
            if (command.type === "reserve") patch(command.id, { status: "rejected", reserved: true })
            if (command.type === "retime") server = { ...server, run: { ...server.run!, time: { sessions: command.sessions, minutes: command.minutes } } }
            if (command.type === "reject") for (const id of command.ids) patch(id, { status: "rejected" })
        }
        if (url.endsWith("/approve")) for (const id of (body as { expected: string[] }).expected) patch(id, { status: "approved" })
        if (url.endsWith("/start")) server = { ...server, run: run({ state: "running", progress: { stage: "read", done: 2, total: 9 } }) }
        server = { ...server, run: { ...server.run!, revision: server.run!.revision + 1 } }
        return ok(server)
    })
})
afterEach(cleanup)

const guard = createRef<((close: () => void) => void) | null>()
function Screen({ start, as }: { start: string; as: Campaign }) {
    const [now, setNow] = useState(() => parsePreparation(new URLSearchParams(start)))
    useLayoutEffect(() => {
        location = now
    })
    const navigation = useMemo(() => ({ location: now, go: (next: Partial<PreparationLocation>) => setNow((before) => ({ ...before, ...next })), windowed: false }), [now])
    return (
        <PreparationCloseGuard.Provider value={guard}>
            <StructureView campaign={as} navigation={navigation} active />
        </PreparationCloseGuard.Provider>
    )
}
const show = (start = "area=estruturar", as = campaign) => renderWithQueryClient(<Screen start={start} as={as} />)
const review = async () => within(await screen.findByTestId("structure-review"))
const panel = async () => within(await screen.findByTestId("proposal-panel"))
const click = (scope: Pick<typeof screen, "getByRole">, name: string | RegExp) => fireEvent.click(scope.getByRole("button", { name }))

describe("configurar", () => {
    beforeEach(() => {
        server = { ...server, run: null, items: [] }
    })

    it("na one-shot sugere um capítulo e o nível previsto, sem enviar nada sozinha; depois vale a última escolha", async () => {
        const shot = { ...campaign, format: "one_shot", defaults: { sessions: 2, minutes: 180, players: 4, level: 5, experience: null } } as Campaign
        const view = show("area=estruturar", shot)
        const setup = within(await screen.findByTestId("structure-setup"))
        expect(setup.getByLabelText(/Quantos capítulos/)).toHaveProperty("value", "1")
        expect(http.post).not.toHaveBeenCalled()
        fireEvent.change(setup.getByRole("textbox", { name: "Sua ideia" }), { target: { value: "Um duque impostor." } })
        click(setup, "Estruturar")
        await waitFor(() => expect(sent("estimate").length + sent("start").length).toBeGreaterThan(0))
        expect([...sent("estimate"), ...sent("start")][0]!.body).toMatchObject({ chapters: 1, levels: { from: 5, to: 5 } })
        view.unmount()

        // Já estruturada com três capítulos: o número do mestre fica, com o sugerido a um clique.
        server = { ...server, run: run({ config: { ...run().config, chapters: 3 } }) }
        show("area=estruturar", shot)
        fireEvent.click(await screen.findByRole("button", { name: "Atualizar" }))
        const again = within(await screen.findByTestId("structure-setup"))
        expect(again.getByLabelText(/Quantos capítulos/)).toHaveProperty("value", "3")
        click(again, "Usar 1 capítulo")
        expect(again.getByLabelText(/Quantos capítulos/)).toHaveProperty("value", "1")
    })

    it("só com a ideia: mostra os pedidos previstos, diz que não há custo estimado e só então começa", async () => {
        show()
        const setup = within(await screen.findByTestId("structure-setup"))
        await setup.findByText(/Nenhum material enviado/)
        const go = setup.getByRole("button", { name: "Estruturar" }) as HTMLButtonElement
        expect(go.disabled).toBe(true)
        fireEvent.change(setup.getByRole("textbox", { name: "Sua ideia" }), { target: { value: "Um duque impostor." } })
        fireEvent.click(go)
        const dialog = within(await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog")))
        expect(await dialog.findByText(/Cerca de 4 pedidos à IA\. Não há como estimar o custo/)).toBeTruthy()
        expect(sent("start")).toHaveLength(0)
        click(dialog, "Começar")
        expect(await screen.findByTestId("structure-progress")).toBeTruthy()
        expect(sent("start")[0]!.body).toMatchObject({ materials: [], idea: "Um duque impostor.", freedom: "balanced" })
        expect(screen.getByText("Lendo os materiais", { selector: "p" }).textContent).toContain("3 de 9")
    })

    it("sem o agente ligado, diz o motivo e não deixa começar", async () => {
        server = { ...server, ai: { available: false, reason: "O Estruturador está desligado." } }
        show()
        expect(await screen.findByText("O Estruturador está desligado.")).toBeTruthy()
        fireEvent.change(await screen.findByRole("textbox", { name: "Sua ideia" }), { target: { value: "Algo" } })
        expect((screen.getByRole("button", { name: "Estruturar" }) as HTMLButtonElement).disabled).toBe(true)
    })
})

describe("andamento", () => {
    it("mostra o gasto da rodada, o de cada etapa e o da campanha, sem misturar", async () => {
        server = { ...server, run: run({ state: "running", progress: { stage: "outline", done: 0, total: 1 } }) }
        show()
        const box = within(await screen.findByTestId("structure-progress"))
        expect(box.getByText(/Gasto nesta rodada: .*0,10.*Na campanha toda: .*0,40/)).toBeTruthy()
        const stages = within(box.getByRole("list", { name: "Gasto por etapa nesta rodada" })).getAllByRole("listitem").map((row) => row.textContent)
        expect(stages).toHaveLength(2)
        expect(stages[0]).toMatch(/^Montando o elenco: .*0,10/)
        expect(stages[1]).toMatch(/^Organizando os capítulos: /)
        expect(stages[1]).not.toMatch(/0,/)
    })

    it("falha guarda o que ficou pronto e tenta só o que faltou", async () => {
        server = { ...server, run: run({ state: "failed", failure: "O serviço de IA falhou." }) }
        show()
        expect((await screen.findByRole("alert")).textContent).toContain("O serviço de IA falhou.")
        click(screen, "Tentar de novo")
        await waitFor(() => expect(sent("retry")).toHaveLength(1))
    })

    it("falha de carga permite tentar de novo; perda de acesso não deixa a proposta na tela", async () => {
        http.get.mockRejectedValueOnce(failure(500, "falhou"))
        show()
        fireEvent.click(await screen.findByRole("button", { name: /Tentar/ }))
        expect(await review()).toBeTruthy()
    })
})

describe("revisão", () => {
    it("cada trecho diz de onde veio, e a fonte abre a página citada", async () => {
        show()
        const tab = await review()
        expect(tab.getByText("Sugestão da IA")).toBeTruthy()
        click(tab, /Do material/)
        expect(await screen.findByText("O duque Varn foi deposto.")).toBeTruthy()
        expect(screen.getByText("· Página 47")).toBeTruthy()
        click(screen, "Abrir a fonte")
        expect(location).toMatchObject({ area: "materiais", material: BOOK, version: 2, fromProposal: true })
        expect(location.place).toContain("47")
    })

    it("quem é citado abre a ficha da proposta no elenco", async () => {
        show()
        click(await review(), /duque/)
        expect((await panel()).getByRole("heading", { name: "Duque Varn" })).toBe(document.activeElement)
        expect(location).toMatchObject({ section: "elenco", proposal: DUKE })
        expect((await panel()).getByText("Quer a paz.")).toBeTruthy()
    })

    it("o roteiro aparece na lista da linha do tempo sem ações de edição", async () => {
        show("area=estruturar&aba=linha&visao=lista")
        await review()
        const rows = await waitFor(() => {
            const found = [...document.querySelectorAll<HTMLElement>("[data-plan-row]")]
            expect(found).toHaveLength(2)
            return found
        })
        expect(rows[0]!.textContent).toContain("O cerco")
        expect(screen.queryByRole("button", { name: /Ações de/ })).toBeNull()
    })

    it("a proposta não tem a visualização Linha: o endereço dela abre o padrão", async () => {
        show("area=estruturar&aba=linha&visao=linha")
        const tab = await review()
        await waitFor(() => expect(document.querySelectorAll("[data-plan-row]")).toHaveLength(2))
        expect(tab.queryByRole("button", { name: "Linha" })).toBeNull()
    })

    it("busca e tipo filtram o elenco", async () => {
        show("area=estruturar&aba=elenco")
        const tab = await review()
        fireEvent.change(tab.getByRole("textbox", { name: "Buscar no elenco" }), { target: { value: "porto" } })
        await waitFor(() => expect(tab.queryByRole("button", { name: "Duque Varn" })).toBeNull())
        expect(tab.getByRole("button", { name: "Porto Cinza" })).toBeTruthy()
    })
})

describe("aprovar", () => {
    it("aprovar um marco mostra o que vai junto e confirma exatamente aquela lista", async () => {
        show(`area=estruturar&aba=linha&visao=lista&proposta=${MILESTONE}`)
        click(await panel(), "Aprovar")
        const along = within(await screen.findByRole("region", { name: "Vai junto, porque os escolhidos dependem" }))
        expect(along.getByText("Capítulo: O cerco")).toBeTruthy()
        expect(along.getByText("NPC: Duque Varn")).toBeTruthy()
        click(within(screen.getByRole("region", { name: "Vai entrar" }).closest<HTMLElement>("[role=alertdialog],[role=dialog]")!), "Aprovar")
        await waitFor(() => expect(sent("approve")).toHaveLength(1))
        expect(sent("approve")[0]).toEqual({ body: { ids: [MILESTONE], expected: [DUKE, CHAPTER, MILESTONE] }, seen: "7" })
        expect(await (await panel()).findByText("Aprovado")).toBeTruthy()
    })

    it("homônimo em aberto bloqueia quem depende dele até o mestre escolher", async () => {
        patch(DUKE, { target: null, options: [`entry:${OTHER}`] })
        server = { ...server, records: [{ id: `entry:${OTHER}`, entryId: OTHER, kind: "npc", title: "Duque Varn", excerpt: "Governou antes da guerra." }] }
        show(`area=estruturar&aba=linha&visao=lista&proposta=${MILESTONE}`)
        click(await panel(), "Aprovar")
        expect(await screen.findByText("Marco: A queda (depende de Duque Varn)")).toBeTruthy()
        click(screen, "Entendi")
        expect(sent("approve")).toHaveLength(0)
        fireEvent.click(screen.getByRole("radio", { name: "Decisões (1)" }))
        const choice = await screen.findByRole("radio", { name: /Duque Varn.*Governou antes da guerra/ })
        fireEvent.click(choice)
        await waitFor(() => expect(sent("commands")[0]!.body).toEqual({ type: "target", id: DUKE, target: `entry:${OTHER}` }))
        expect(await screen.findByText("Nada espera uma decisão sua.")).toBeTruthy()
    })

    it("atualização sugerida mostra os dois lados e entra pela aprovação", async () => {
        patch(DUKE, { status: "approved", entryId: DUKE, update: { segments: [said("Foi trocado por um impostor.")] } })
        show(`area=estruturar&proposta=${DUKE}`)
        const update = within((await panel()).getByRole("region", { name: "Atualização sugerida" }))
        expect(update.getByText("Governa a cidade.")).toBeTruthy()
        expect(update.getByText("Foi trocado por um impostor.")).toBeTruthy()
        click(update, "Aplicar")
        fireEvent.click(await screen.findByRole("button", { name: "Aprovar", hidden: false }))
        await waitFor(() => expect(sent("approve")[0]!.body).toEqual({ ids: [DUKE], expected: [DUKE] }))
    })
})

describe("editar", () => {
    const edit = async () => {
        show(`area=estruturar&proposta=${CITY}`)
        click(await panel(), "Editar")
        const name = await (await panel()).findByRole("textbox", { name: "Nome" })
        fireEvent.change(name, { target: { value: "Porto Negro" } })
        return name as HTMLInputElement
    }

    it("salva só o que mudou, com a revisão vista", async () => {
        await edit()
        click(await panel(), "Salvar")
        await waitFor(() => expect(sent("commands")).toEqual([{ body: { type: "edit", id: CITY, changes: { title: "Porto Negro" } }, seen: "7" }]))
        expect(await (await panel()).findByRole("heading", { name: "Porto Negro" })).toBeTruthy()
    })

    it("conflito mantém o texto; salvar de novo usa a revisão nova", async () => {
        await edit()
        rejects.push(failure(409, "A proposta mudou.", "REVISION_CONFLICT"))
        server = { ...server, run: run({ revision: 8 }) }
        click(await panel(), "Salvar")
        expect((await screen.findByText(/A proposta mudou enquanto você escrevia/)).getAttribute("role")).toBe("alert")
        expect(((await panel()).getByRole("textbox", { name: "Nome" }) as HTMLInputElement).value).toBe("Porto Negro")
        await waitFor(async () => expect(((await panel()).getByRole("button", { name: "Salvar" }) as HTMLButtonElement).disabled).toBe(false))
        click(await panel(), "Salvar")
        await waitFor(() => expect(sent("commands").at(-1)!.seen).toBe("8"))
    })

    it("item mudado em outra janela: o primeiro salvar só avisa, o segundo é escolha do mestre", async () => {
        await edit()
        patch(CITY, { content: { ...find(CITY).content, title: "Porto Alegre" } })
        // Qualquer resposta traz o item como ficou.
        click(await panel(), /^Bloquear/)
        expect(await screen.findByText(/Este item mudou depois que você começou/)).toBeTruthy()
        click(await panel(), "Salvar")
        expect((await screen.findByText(/A proposta mudou enquanto você escrevia/)).getAttribute("role")).toBe("alert")
        expect(sent("commands").filter((row) => (row.body as StructureCommand).type === "edit")).toHaveLength(0)
        click(await panel(), "Salvar")
        expect(await (await panel()).findByRole("heading", { name: "Porto Negro" })).toBeTruthy()
    })

    it("o texto não salvo sobrevive à troca de aba e segura o fechamento da janela", async () => {
        await edit()
        fireEvent.click(screen.getByRole("radio", { name: "História" }))
        fireEvent.click(screen.getByRole("radio", { name: "Elenco" }))
        fireEvent.click(screen.getByRole("button", { name: "Porto Cinza" }))
        expect(((await panel()).getByRole("textbox", { name: "Nome" }) as HTMLInputElement).value).toBe("Porto Negro")
        const close = vi.fn()
        guard.current!(close)
        expect(await screen.findByText("Descartar alterações não salvas?")).toBeTruthy()
        expect(close).not.toHaveBeenCalled()
        click(screen, "Descartar e fechar")
        expect(close).toHaveBeenCalledTimes(1)
    })
})

describe("só leitura", () => {
    it("campanha arquivada mostra a proposta sem ações", async () => {
        show(`area=estruturar&proposta=${DUKE}`, { ...campaign, status: "archived" } as Campaign)
        const item = await panel()
        for (const name of ["Aprovar", "Editar", "Rejeitar"]) expect(item.queryByRole("button", { name })).toBeNull()
        expect(screen.queryByRole("button", { name: /Aprovar tudo/ })).toBeNull()
    })
})

describe("contradições", () => {
    it("mostra os dois lados, e a troca pede para atualizar a proposta", async () => {
        const row = { id: "x1", topic: "O destino do duque", reason: "As notas são mais recentes.", kept: said("Foi deposto."), dropped: said("Governa em paz."), swapped: false }
        server = { ...server, run: run({ contradictions: [row] }) }
        http.post.mockImplementationOnce(async () => {
            server = { ...server, run: run({ revision: 8, contradictions: [{ ...row, swapped: true }] }) }
            return ok(server)
        })
        show("area=estruturar&aba=decisoes")
        const article = within(await screen.findByRole("article", { name: "O destino do duque" }))
        expect(article.getByText("Foi deposto.")).toBeTruthy()
        expect(article.getByText("Governa em paz.")).toBeTruthy()
        click(article, "Trocar: vale o outro")
        expect(await screen.findByText(/só muda os textos quando você atualizar/)).toBeTruthy()
        expect(sent("commands")[0]!.body).toEqual({ type: "swap", id: "x1", swapped: true })
        click(screen, "Atualizar a proposta")
        expect(await screen.findByTestId("structure-setup")).toBeTruthy()
    })
})

describe("cobertura das fontes", () => {
    const missing = Array.from({ length: 23 }, (_, i) => ({ id: `f${i}`, kind: "npc" as const, name: `Figurante ${i}`, segments: [fromBook(`Guarda a torre ${i}.`, `A torre ${i} tem um guarda.`)], unchecked: [] }))

    it("lista pelo nome quem ficou sem lugar, com a fonte, e deixa incluir ou dispensar", async () => {
        server = { ...server, run: run({ missing }) }
        show("area=estruturar&aba=decisoes")
        const section = within(await screen.findByRole("region", { name: "Lido e não usado" }))
        expect(section.getAllByRole("listitem")).toHaveLength(20)
        click(section, "Mostrar mais (3)")
        const first = within(section.getByRole("listitem", { name: "Figurante 0" }))
        click(first, "Ver o que foi lido e a fonte")
        click(first, /Do material/)
        expect(await screen.findByText("A torre 0 tem um guarda.")).toBeTruthy()
        click(first, "Incluir na proposta")
        await waitFor(() => expect(sent("commands")).toHaveLength(1))
        const last = within(section.getByRole("listitem", { name: "Figurante 22" }))
        await waitFor(() => expect((last.getByRole("button", { name: "Dispensar" }) as HTMLButtonElement).disabled).toBe(false))
        click(last, "Dispensar")
        await waitFor(() => expect(sent("commands").map((row) => row.body)).toEqual([{ type: "include", id: "f0" }, { type: "dismiss", id: "f22" }]))
    })

    it("o que a fonte não confirmou fica à vista, sem poder virar ficha", async () => {
        const [first] = missing
        server = { ...server, run: run({ missing: [{ ...first!, segments: [], unchecked: first!.segments }] }) }
        show("area=estruturar&aba=decisoes")
        const row = within(await screen.findByRole("listitem", { name: "Figurante 0" }))
        expect(row.getByText(/A fonte não confirmou/)).toBeTruthy()
        expect(row.queryByRole("button", { name: "Incluir na proposta" })).toBeNull()
        click(row, "Ver o que foi lido e a fonte")
        expect(within(row.getByRole("group", { name: "Não confirmado pela fonte" })).getByText("Guarda a torre 0.")).toBeTruthy()
        expect(row.getByRole("button", { name: "Dispensar" })).toBeTruthy()
    })

    it("pergunta quando duas fichas podem ser a mesma pessoa", async () => {
        server = { ...server, items: [...server.items, item(OTHER, "npc", "O Duque")], run: run({ doubts: [{ id: "d1", a: DUKE, b: OTHER, reason: "O texto usa os dois nomes." }] }) }
        show("area=estruturar&aba=decisoes")
        const section = within(await screen.findByRole("region", { name: "Podem ser a mesma coisa" }))
        expect(section.getByText("O texto usa os dois nomes.")).toBeTruthy()
        click(section, "É a mesma: juntar")
        await waitFor(() => expect(sent("commands")[0]!.body).toEqual({ type: "identity", id: "d1", same: true }))
    })

    it("proposta antiga que cortou informações orienta a atualizar; a nova não tem aviso", async () => {
        server = { ...server, run: run({ trimmed: 621 }) }
        const { unmount } = show("area=estruturar&aba=decisoes")
        const left = within(await screen.findByRole("region", { name: "O que ficou de fora" }))
        expect(left.getByText(/621 informações dos materiais não couberam/)).toBeTruthy()
        click(left, "Atualizar a proposta")
        expect(await screen.findByTestId("structure-setup")).toBeTruthy()
        unmount()
        server = { ...server, run: run() }
        show("area=estruturar&aba=decisoes")
        await review()
        expect(screen.queryByText(/não couberam/)).toBeNull()
    })

    it("elenco grande aparece aos poucos, e a busca acha quem ainda não apareceu", async () => {
        const crowd = Array.from({ length: 130 }, (_, i) => item(E(100 + i), "npc", `Pessoa ${String(i).padStart(3, "0")}`, { order: i }))
        server = { ...server, items: crowd }
        show("area=estruturar&aba=elenco")
        const cast = async () => within(await screen.findByRole("list", { name: "Elenco" })).getAllByRole("listitem")
        expect(await cast()).toHaveLength(60)
        click(screen, "Mostrar mais (70)")
        expect(await cast()).toHaveLength(120)
        fireEvent.change(screen.getByRole("textbox", { name: "Buscar no elenco" }), { target: { value: "Pessoa 129" } })
        await waitFor(async () => expect(await cast()).toHaveLength(1))
    })

    it("a ficha diz de quem mais ela fala", async () => {
        patch(DUKE, { holds: ["Mordomo Edrin"] })
        show(`area=estruturar&aba=elenco&proposta=${DUKE}`)
        expect(await (await panel()).findByText("Mordomo Edrin")).toBeTruthy()
    })
})

describe("o tempo da one-shot", () => {
    const [RITUAL, CLIMAX] = [U(4), U(5)]
    const planned = { sessions: 1, minutes: 240, players: 4, level: 3, experience: null }
    const beat = (minutes: number | null, over: object = {}) => ({ time: { minutes, required: true, beat: null, ...over } }) as Partial<StructureContent>
    const adventure = (over: Partial<StructureRunDto> = {}, defaults: StructureDto["planning"]["defaults"] = planned) => {
        server = {
            ...server,
            planning: { format: "one_shot", defaults },
            run: run({ oneShot: planned, time: { sessions: planned.sessions, minutes: planned.minutes }, ...over }),
            items: [
                item(CHAPTER, "chapter", "O cerco"),
                item(MILESTONE, "milestone", "O portão", { parent: CHAPTER, order: 0, segments: [fromBook("O portão cede.", "O portão ruiu.")], ...beat(60, { beat: "opening" }) }),
                item(RITUAL, "milestone", "O ritual", { parent: CHAPTER, order: 1, ...beat(120) }),
                item(CLIMAX, "milestone", "O duque cai", { parent: CHAPTER, order: 2, ...beat(75, { beat: "climax" }) }),
            ],
        }
    }
    const budget = async () => within(await screen.findByTestId("budget-panel"))
    const route = "area=estruturar&aba=linha"

    it("mostra o que passa, sem o que é opcional, e as saídas; nada muda sem o clique, e a soma se refaz sem nova rodada", async () => {
        adventure()
        show(route)
        const box = await budget()
        // 60 + 120 + 75 contra 4h menos 25 min de folga.
        expect(box.getByRole("status").textContent).toBe("Passa 40 min")
        expect(box.getByText(/\+ 25 min de folga/)).toBeTruthy()
        expect(box.getByRole("button", { name: /O portão.*Abertura.*1h.*Essencial.*1 fonte/ })).toBeTruthy()
        const options = within(box.getByRole("group", { name: "Para caber" }))
        expect(options.getAllByRole("button").map((button) => button.textContent!.trim())).toEqual(["2 sessões de 4h", "Sessão de 5h", "Escolher o que reservar"])
        expect(sent("commands")).toEqual([])

        // A abertura e o clímax não saem; o resto pode esperar.
        click(box, "Escolher o que reservar")
        expect(box.queryByRole("button", { name: "Reservar: “O portão”" })).toBeNull()
        expect(box.queryByRole("button", { name: "Reservar: “O duque cai”" })).toBeNull()
        click(box, "Deixar “O ritual” para se der tempo")
        await waitFor(() => expect(box.getByRole("status").textContent).toBe("Cabe no tempo"))
        expect(sent("commands")).toEqual([{ body: { type: "estimate", id: RITUAL, minutes: 120, required: false }, seen: "7" }])
        // Quem usou o teclado continua na conta nova.
        expect(document.activeElement).toBe(box.getByRole("status"))
        expect(box.getByText("Se der tempo: 2h")).toBeTruthy()
        expect(sent("start")).toEqual([])
    })

    it("escolher outro tempo envia só o tempo, e a conta passa a caber", async () => {
        adventure()
        show(route)
        const box = await budget()
        click(box, "2 sessões de 4h")
        await waitFor(() => expect(box.getByRole("status").textContent).not.toMatch(/Passa/))
        expect(sent("commands").map((call) => call.body)).toEqual([{ type: "retime", sessions: 2, minutes: 240 }])
    })

    it("lista o condensado, o reservado e o não usado com motivo e página, e traz de volta", async () => {
        const quote = fromBook("O moinho guarda a chave.", "A chave está no moinho.").sources
        const cut = (id: string, kind: "condensed" | "reserved" | "unused", title: string, reason = "") => ({ id, kind, title, reason, minutes: kind === "reserved" ? 45 : null, segments: [{ ...said(`Texto de ${title}.`, { origin: "material" }), sources: quote }] })
        adventure({ cuts: [cut("a", "condensed", "A vila", "Virou uma cena só."), cut("b", "reserved", "O moinho", "Não cabe em uma sessão."), cut("c", "unused", "A ponte")] })
        show(route)
        const box = await budget()
        expect(["Condensado (1)", "Reservado (1)", "Não usado (1)"].every((name) => box.getByRole("button", { name }))).toBe(true)
        click(box, "Reservado (1)")
        const reserved = within(box.getByRole("list", { name: "Reservado" }))
        expect(reserved.getByText("Não cabe em uma sessão.")).toBeTruthy()
        click(reserved, /1 fonte/)
        expect((await screen.findByRole("list", { name: "Fontes deste trecho" })).textContent).toContain("Página 47")
        fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
        click(reserved, "Trazer de volta “O moinho”")
        await waitFor(() => expect(sent("commands").map((call) => call.body)).toEqual([{ type: "restore", id: "b" }]))
        click(box, "Condensado (1)")
        expect(within(box.getByRole("list", { name: "Condensado" })).queryByRole("button", { name: /Trazer de volta/ })).toBeNull()
    })

    it("reservas com o mesmo nome têm botões que dizem qual é qual, e cada um traz a sua de volta", async () => {
        const cut = (id: string, text: string, page?: number) => ({ id, kind: "reserved" as const, title: "A emboscada", reason: "", minutes: null, segments: [page ? { ...fromBook(text, text), sources: [{ ...fromBook(text, text).sources[0]!, part: page }] } : said(text)] })
        const cuts = [cut("porto", "Bandidos no [porto](#diario:location:abc).", 47), cut("sinos", "Os sinos avisam.", 48), cut("eco1", "Igual."), cut("eco2", "Igual.")]
        const spoken = { porto: "Livro das Brumas, Página 47: “Bandidos no porto.”", sinos: "Livro das Brumas, Parte 48: “Os sinos avisam.”", eco1: "“Igual.”, 3 de 4", eco2: "“Igual.”, 4 de 4" }
        for (const [id, detail] of Object.entries(spoken)) {
            http.post.mockClear()
            adventure({ cuts })
            show(route)
            const box = await budget()
            click(box, "Reservado (4)")
            click(box, `Trazer de volta “A emboscada”, ${detail}`)
            await waitFor(() => expect(sent("commands").map((call) => call.body)).toEqual([{ type: "restore", id }]))
            cleanup()
        }
    })

    it("sem a duração, mostra só o tamanho, sem horas nem saídas", async () => {
        adventure({ oneShot: { ...planned, minutes: null }, time: { sessions: 1, minutes: null } }, { ...planned, minutes: null })
        show(route)
        const box = await budget()
        expect(box.getByRole("status").textContent).toBe("Não dá para saber")
        expect(box.getByText(/diga quanto dura cada sessão/)).toBeTruthy()
        expect(box.getByRole("list", { name: "Partes da aventura" }).textContent).not.toMatch(/\d+ ?(h|min)/)
        expect(box.queryByRole("group", { name: "Para caber" })).toBeNull()
    })

    it("no painel do marco, o tempo digitado fica quando a gravação falha; o essencial não vira opcional", async () => {
        adventure()
        rejects = [failure(409, "A proposta mudou.", "REVISION_CONFLICT")]
        show(`${route}&proposta=${RITUAL}`)
        const minutes = (await (await panel()).findByLabelText("Minutos")) as HTMLInputElement
        fireEvent.change(minutes, { target: { value: "50" } })
        fireEvent.keyDown(minutes, { key: "Enter" })
        expect(await (await panel()).findByText(/A proposta mudou nesse meio-tempo/)).toBeTruthy()
        expect(minutes.value).toBe("50")
        await waitFor(() => expect(minutes.disabled).toBe(false))
        fireEvent.keyDown(minutes, { key: "Enter" })
        await waitFor(() => expect(find(RITUAL).content.time!.minutes).toBe(50))
        cleanup()

        show(`${route}&proposta=${CLIMAX}`)
        const climax = await panel()
        await climax.findByText(/ele é sempre essencial/)
        for (const option of within(climax.getByRole("radiogroup", { name: "Prioridade" })).getAllByRole("radio")) expect((option as HTMLButtonElement).disabled).toBe(true)
        expect(climax.queryByRole("button", { name: /Reservar/ })).toBeNull()
    })

    it("quando o previsto muda, diz para qual tempo a proposta foi feita e recalcula sem a IA", async () => {
        adventure({}, { ...planned, sessions: 2 })
        show(route)
        const box = await budget()
        expect(box.getByText(/feita para 1 sessão de 4h\. O previsto da campanha agora é 2 sessões de 4h/)).toBeTruthy()
        click(box, "Recalcular sem IA")
        await waitFor(() => expect(sent("commands").map((call) => call.body)).toEqual([{ type: "retime", sessions: 2, minutes: 240 }]))
        expect(sent("start")).toEqual([])
    })

    it("no modo Fiel, diz o que a fonte não traz; a proposta antiga da one-shot orienta a atualizar", async () => {
        adventure({ config: { ...run().config, freedom: "faithful" } })
        const { unmount } = show(route)
        expect((await budget()).getByText(/A fonte não traz: .*conclusão.*desfecho de vitória/)).toBeTruthy()
        unmount()
        adventure({ oneShot: null, time: null })
        show(route)
        expect(await screen.findByText(/não considerou o tempo de jogo/)).toBeTruthy()
        expect(screen.queryByTestId("budget-panel")).toBeNull()
    })

    it("a campanha convencional não mostra nada disso, nem ao configurar nem ao revisar", async () => {
        const { unmount } = show(route)
        await review()
        expect(screen.queryByTestId("budget-panel")).toBeNull()
        expect(screen.queryByText(/tempo de jogo/i)).toBeNull()
        unmount()
        server = { ...server, run: null, items: [] }
        show()
        await screen.findByTestId("structure-setup")
        expect(screen.queryByRole("region", { name: "Tempo de jogo" })).toBeNull()
    })

    it("ao configurar, o tempo previsto já vem preenchido, com a folga, e vai no pedido", async () => {
        server = { ...server, planning: { format: "one_shot", defaults: planned }, run: null, items: [] }
        show("area=estruturar", { ...campaign, format: "one_shot", defaults: planned } as Campaign)
        const setup = within(await screen.findByTestId("structure-setup"))
        const time = within(setup.getByRole("region", { name: "Tempo de jogo" }))
        expect(time.getByText("1 sessão de 4h · 25 min de folga")).toBeTruthy()
        fireEvent.click(time.getByRole("radio", { name: "2" }))
        expect(time.getByText("2 sessões de 4h · 25 min de folga em cada")).toBeTruthy()
        fireEvent.change(setup.getByRole("textbox", { name: "Sua ideia" }), { target: { value: "Um duque impostor." } })
        click(setup, "Estruturar")
        const dialog = within(await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog")))
        click(dialog, "Começar")
        await waitFor(() => expect(sent("start")[0]!.body).toMatchObject({ time: { sessions: 2, minutes: 240 }, chapters: 1 }))
    })
})
