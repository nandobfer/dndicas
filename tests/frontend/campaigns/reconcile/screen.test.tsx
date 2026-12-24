/** @vitest-environment happy-dom */
import { useMemo, useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { input } from "../../../backend/campaigns/divergence/build"
import { add, P, plan } from "../../../backend/campaigns/plan/build"
import { divergencesDto } from "../plan/divergences"
import { TimelineView } from "@/features/campaigns/components/preparation/timeline/TimelineView"
import type { ReconcileApplicationDto, ReconcileDto, ReconcileItemDto, ReconcileTargetDto } from "@/features/campaigns/reconcile/dto"
import type { Campaign } from "@/features/campaigns/types"
import { parsePreparation, preparationQuery, type PreparationLocation } from "@/features/campaigns/world/links"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
vi.mock("@xyflow/react", async () => (await import("../../../helpers/xyflow")).xyflowMock())
// O editor de verdade é coberto no diário: aqui importa o texto que entra e sai.
vi.mock("@/features/campaigns/components/journal/editor/JournalMarkdownEditor", () => ({
    JournalMarkdownEditor: ({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) => <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />,
}))

const ok = <T,>(data: T) => ({ data: { success: true, data } })
const refused = (code: string, error: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status: 409, data: { success: false, code, error } } })
const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign
const content = plan(add("Porto", "chapter"), add("Emboscada", "session", "Porto", { status: "prepared" }), add("Beco", "scene", "Emboscada", { status: "prepared" }), add("Ruínas", "chapter", null, { status: "prepared" }), add("Torre", "session", "Ruínas"))

const stamp = (n: number) => String(n).padStart(16, "0")
const proposal = (extra: Partial<ReconcileItemDto> = {}): ReconcileItemDto => ({ state: "open", action: "adapt", base: { title: "Beco", summary: "Vela ataca." }, fields: { summary: "Vela guia o grupo." }, edited: false, reason: "Vela mudou de lado.", evidence: ["m1"], clashes: [], outdated: false, reopened: false, turn: 0, effects: [], ...extra })
const target = (id: string, placeId: string, extra: Partial<ReconcileTargetDto> = {}): ReconcileTargetDto => ({
    id: P(id), stamp: stamp(1), kind: "node", label: "Cena", title: id, nodeId: P(id), placeId: P(placeId), scene: null, sceneId: null, hold: null, mine: false,
    causes: [{ key: "k1", mark: "m1", how: "Vela era a inimiga daqui." }], links: [], resources: ["map"], labels: { title: "Título", summary: "Resumo" }, now: { title: id, summary: "Vela ataca." }, item: proposal(), ...extra,
})
const application = (extra: Partial<ReconcileApplicationDto> = {}): ReconcileApplicationDto => ({
    id: P("aplicada"), kind: "apply", at: 1, changes: [{ id: P("Beco"), type: "text", title: "Beco", label: "Cena", placeId: P("Emboscada"), labels: { summary: "Resumo" }, before: { summary: "Vela ataca." }, after: { summary: "Vela guia o grupo." } }],
    marks: [{ id: P("Beco"), marks: ["m1"] }], planVersion: 3, sessionVersions: [], undone: null, undo: { stamp: stamp(9), back: 1, edited: [], stuck: [] }, ...extra,
})
const none = { calls: 0, usd: 0, stages: {} } as unknown as ReconcileDto["run"]["cost"]
const base = (extra: Partial<ReconcileDto> = {}): ReconcileDto => ({
    campaignId: "c1", canEdit: true,
    places: [
        { id: P("Emboscada"), kind: "session", title: "Emboscada", chapter: "Porto", pending: 1, open: true, scenes: [{ id: P("Beco"), title: "Beco" }] },
        { id: P("Ruínas"), kind: "chapter", title: "Ruínas", chapter: "", pending: 1, open: false, scenes: [] },
    ],
    scope: [P("Emboscada")],
    causes: [{ mark: "m1", title: "Vela virou guia", cause: "Na mesa, Vela mudou de lado.", effect: "", facts: [{ night: "Noite 1", title: "Vela", text: "Agora é aliada." }], sources: [] }] as unknown as ReconcileDto["causes"],
    targets: [target("Beco", "Emboscada"), target("Ruínas", "Ruínas", { label: "Capítulo" })],
    kept: [], context: [{ id: P("Torre"), title: "Torre", placeId: P("Ruínas") }], applications: [], reusable: [], cited: { entries: [], images: [], catalogImages: {}, catalog: {}, scenes: [] },
    run: { state: "ready", revision: 5, failure: null, progress: null, left: 0, finishedAt: 1, available: true, cost: none, round: none }, ...extra,
})

let dto: ReconcileDto
let location: PreparationLocation
beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    dto = base()
    http.get.mockImplementation(async (url: string) => {
        if (url === "/campaigns/c1/plan") return ok({ ...content, campaignId: "c1", revision: 4, canEdit: true, originalVersion: null, facts: [], entries: [], scenes: [], images: [], issues: [] })
        if (url === "/campaigns/c1/divergences") return ok(divergencesDto(input(content, [])))
        if (url === "/campaigns/c1/reconcile") return ok(dto)
        if (url === "/campaigns/c1/chapters") return ok({ campaignId: "c1", canEdit: true, ai: { available: true, reason: null }, pacing: null, recent: null, party: null, runs: [] })
        return ok({ items: [], more: false })
    })
    http.post.mockImplementation(async () => ok(dto))
})
afterEach(cleanup)

function Screen({ start, as }: { start: string; as: Campaign }) {
    const [now, setNow] = useState(() => parsePreparation(new URLSearchParams(start)))
    const navigation = useMemo(
        () => ({
            location: now,
            go: (next: Partial<PreparationLocation>) =>
                setNow((before) => {
                    location = parsePreparation(new URLSearchParams(preparationQuery({ ...before, ...next })))
                    return location
                }),
            windowed: false,
        }),
        [now],
    )
    return <TimelineView campaign={as} navigation={navigation} active />
}
async function open(start = "sim", as = campaign) {
    renderWithQueryClient(<Screen start={`area=linha-do-tempo&ajustes=${start}`} as={as} />)
    await screen.findByRole("region", { name: "Ajustes da preparação" })
    await waitFor(() => expect(screen.queryByLabelText("Carregando a preparação")).toBeNull())
}
const cards = () => screen.queryAllByTestId("adjust-card")
const card = (title: string) => cards().find((row) => within(row).queryByRole("heading", { name: title }))!
const press = (name: string | RegExp, inside: HTMLElement = document.body) => fireEvent.click(within(inside).getByRole("button", { name }))
const posts = () => http.post.mock.calls.map(([url, body, config]) => ({ path: String(url).replace("/campaigns/c1/reconcile/", ""), body, headers: config.headers }))
const seen = (id: string) => ({ id: P(id), stamp: stamp(1) })
const confirm = async (name: string) => press(name, await screen.findByRole("alertdialog"))

describe("Ajustes da preparação", () => {
    it("mostra só o escopo sugerido, avisa do que fica fora e diz o que ainda não foi preparado", async () => {
        await open()
        expect(cards()).toHaveLength(1)
        const beco = card("Beco")
        for (const text of ["Vela virou guia", "Vela era a inimiga daqui.", "Vela mudou de lado.", "Vela ataca.", "Vela guia o grupo."]) expect(within(beco).getByText(text)).toBeTruthy()
        expect(within(beco).getByText(/Continuam ligados, sem mudar: mapa/)).toBeTruthy()
        expect(screen.getByText(/fora deste escopo: Ruínas \(1\)/)).toBeTruthy()
        expect(screen.getByText(/quando você os preparar: Torre/)).toBeTruthy()
        press("Incluir tudo")
        expect(cards()).toHaveLength(2)
    })

    it("um pedido do mestre mostra o que ele pediu, de onde veio e se o motivo mudou, sem passar por acontecimento", async () => {
        const request = (from: "check" | "simulation", aged: boolean) => ({ key: "k1", mark: "m1", title: "Ajuste que você pediu", cause: "", effect: "", facts: [], sources: [], request: { id: "r1", from, text: "Dê outra fonte para esta pista.", aged } })
        dto = base({ causes: [request("simulation", true)], targets: [target("Beco", "Emboscada", { causes: [{ key: "k1", mark: "m1", how: "" }] })] })
        await open()
        const beco = card("Beco")
        for (const text of ["Dê outra fonte para esta pista.", /A hipótese não aconteceu/, /O que justificava este pedido mudou depois/]) expect(within(beco).getByText(text)).toBeTruthy()
        cleanup()
        dto = base({ causes: [request("check", false)] })
        await open()
        expect(within(card("Beco")).getByText("Você pediu na verificação de coerência.")).toBeTruthy()
        expect(within(card("Beco")).queryByText(/mudou depois/)).toBeNull()
    })

    it("num pedido do mestre, a fonte aparece pelo nome e pode ser trocada; num acontecimento, só o texto", async () => {
        const [mira, tobias, ana] = ["a", "b", "c"].map((char) => char.repeat(24)) as [string, string, string]
        const source = `link:source:${P("forma")}`
        const place = `link:scene:${P("forma")}`
        const named = (id: string, title: string) => ({ id, title, kind: "npc", status: null, portraitUrl: null }) as ReconcileDto["cited"]["entries"][number]
        const clue = target("Selo", "Emboscada", { kind: "script", label: "Pista", labels: { title: "Nome", [source]: "Fonte da forma 1", [place]: "Cena da forma 1" }, now: { title: "Selo", [source]: `entry:${mira}`, [place]: "" }, item: proposal({ base: { title: "Selo", [source]: `entry:${mira}`, [place]: "" }, fields: { [source]: `entry:${tobias}` } }) })
        const cited = { ...base().cited, entries: [named(mira, "Mira"), named(tobias, "Tobias")], scenes: [{ id: P("Beco"), title: "Beco", placeId: P("Emboscada") }] }
        const request = { key: "k1", mark: "m1", title: "Ajuste que você pediu", cause: "", effect: "", facts: [], sources: [], request: { id: "r1", from: "check" as const, text: "Troque a fonte.", aged: false } }
        dto = base({ targets: [clue], cited, causes: [request] })
        const other = http.get.getMockImplementation()!
        http.get.mockImplementation(async (url: string, config: unknown) => (url === "/campaigns/c1/journal/search" ? ok({ entries: { items: [named(ana, "Ana")], next: null } }) : other(url, config)))
        await open()
        const selo = card("Selo")
        for (const text of ["Mira", "Tobias"]) expect(within(selo).getByText(text)).toBeTruthy()
        expect(selo.textContent).not.toMatch(/entry:/)
        press(/^Editar/, selo)
        const [field] = within(selo).getAllByTestId("adjust-link")
        expect(field!.textContent).toContain("Tobias")
        expect(within(selo).getByLabelText("Cena da forma 1").textContent).toContain("Em qualquer cena")
        fireEvent.click(within(field!).getByRole("button", { name: /Tobias/ }))
        fireEvent.change(await within(field!).findByPlaceholderText("Buscar na campanha…"), { target: { value: "Ana" } })
        fireEvent.click(await screen.findByRole("option", { name: /^Ana/ }))
        press(/^Salvar|^Aceitar com/, selo)
        await waitFor(() => expect(posts()[0]).toMatchObject({ path: "decide", body: { action: "accept", fields: { [source]: `entry:${ana}` } } }))
        cleanup()
        dto = base({ targets: [{ ...clue, item: proposal({ base: { title: "Selo" }, fields: { title: "O selo" } }) }], cited })
        await open()
        press(/^Editar/, card("Selo"))
        expect(within(card("Selo")).queryAllByTestId("adjust-link")).toEqual([])
    })

    it("vindo de um item, abre o lugar dele e leva o foco até lá", async () => {
        await open(P("Ruínas"))
        await waitFor(() => expect(document.activeElement).toBe(within(card("Ruínas")).getByRole("heading", { name: "Ruínas" })))
    })

    it("vindo de uma cena, o escopo é só ela: a outra cena da sessão fica fora do pedido, das propostas e do lote", async () => {
        const inside = (id: string, scene: string, extra: Partial<ReconcileTargetDto> = {}) => target(id, "Emboscada", { scene, sceneId: P(scene), item: null, ...extra })
        dto = base({ targets: [inside("Beco", "Beco"), inside("Lobos", "Beco", { kind: "script", nodeId: P("Beco") }), inside("Cais", "Cais"), target("Ruínas", "Ruínas")] })
        await open(P("Beco"))
        const shown = () => cards().map((row) => within(row).getAllByRole("heading", { level: 5 })[0]!.textContent)
        expect(shown()).toEqual(["Beco", "Lobos"])
        expect(screen.getByText(/fora deste escopo: Emboscada \(1\), Ruínas \(1\)/)).toBeTruthy()
        press("Propor ajustes com IA")
        await waitFor(() => expect(posts()[0]).toMatchObject({ path: "propose", body: { places: [P("Beco")] } }))
        const scenes = () => screen.getByRole("group", { name: "Cenas de Emboscada" })
        press(/^Ruínas/, screen.getByRole("group", { name: "O que revisar" }))
        expect(shown()).toEqual(["Beco", "Lobos", "Ruínas"])
        // Outra cena da mesma sessão troca a de antes; o que se escolheu em outros lugares continua.
        press(/^Cais/, scenes())
        await waitFor(() => expect(shown()).toEqual(["Cais", "Ruínas"]))
        press("Propor ajustes com IA")
        await waitFor(() => expect(posts()).toHaveLength(2))
        expect([...posts()[1]!.body.places].sort()).toEqual([P("Cais"), P("Ruínas")].sort())
        press(/^Ruínas/, screen.getByRole("group", { name: "O que revisar" }))
        await waitFor(() => expect(shown()).toEqual(["Cais"]))
        press(/^Emboscada/, screen.getByRole("group", { name: "O que revisar" }))
        expect(shown()).toEqual(["Beco", "Lobos", "Cais"])
        expect(within(scenes()).getAllByRole("button").map((row) => row.getAttribute("aria-pressed"))).toEqual(["false", "false"])
    })

    it("o que foi aceito fora do escopo não entra na aplicação", async () => {
        const yes = proposal({ state: "accepted" })
        dto = base({ scope: [P("Emboscada"), P("Ruínas")], targets: [target("Beco", "Emboscada", { item: yes }), target("Ruínas", "Ruínas", { item: yes })] })
        await open()
        expect(screen.getByRole("button", { name: "Aplicar (2)" })).toBeTruthy()
        press(/^Ruínas/, screen.getByRole("group", { name: "O que revisar" }))
        press("Aplicar (1)")
        const dialog = await screen.findByRole("alertdialog")
        expect(within(dialog).getByRole("list").textContent).toBe("Emboscada: Beco")
        press("Aplicar", dialog)
        await waitFor(() => expect(posts()[0]).toMatchObject({ path: "apply", body: { items: [seen("Beco")] } }))
        expect(posts()[0]!.body.items).toHaveLength(1)
    })

    it("quando o que sai junto muda depois do aceite, pede para conferir e aceitar de novo", async () => {
        dto = base({ targets: [target("Beco", "Emboscada", { item: proposal({ action: "archive", fields: {}, reopened: true, effects: ["Do roteiro, sai junto: “Bilhete”."] }) })] })
        await open()
        expect(card("Beco").textContent).toContain("O que sai junto mudou depois de você aceitar.")
        expect(card("Beco").textContent).toContain("“Bilhete”")
        expect((screen.getByRole("button", { name: "Aplicar" }) as HTMLButtonElement).disabled).toBe(true)
        press("Aceitar", card("Beco"))
        await waitFor(() => expect(posts()[0]).toMatchObject({ path: "decide", body: { action: "accept", items: [seen("Beco")] } }))
    })

    it("aceitar envia o item como foi visto; aplicar confirma o total e grava só os aceitos", async () => {
        await open()
        dto = base({ targets: [target("Beco", "Emboscada", { stamp: stamp(2), item: proposal({ state: "accepted" }) }), target("Ruínas", "Ruínas")] })
        press("Aceitar", card("Beco"))
        await waitFor(() => expect(posts()[0]).toMatchObject({ path: "decide", body: { action: "accept", items: [seen("Beco")] }, headers: { "If-Match": "5" } }))
        press(/^Aplicar/)
        const dialog = await screen.findByRole("alertdialog")
        expect(dialog.textContent).toContain("Aplicar 1 ajuste?")
        expect(dialog.textContent).toContain("1 item ligado a estes continua pendente")
        dto = base({ targets: [target("Ruínas", "Ruínas")], applications: [application()] })
        press("Aplicar", dialog)
        await waitFor(() => expect(posts()[1]).toMatchObject({ path: "apply", body: { items: [{ id: P("Beco"), stamp: stamp(2) }] } }))
        expect((await screen.findByRole("region", { name: "Pendências relacionadas" })).textContent).toContain("Ruínas tem o mesmo motivo de revisão")
        press("Linha do tempo")
        await waitFor(() => expect(location.adjust).toBeNull())
        await screen.findByRole("group", { name: "Como ver o plano" })
    })

    it("no lote, o texto do mestre fica de fora do aceite", async () => {
        dto = base({ targets: [target("Beco", "Emboscada"), target("Cais", "Emboscada", { mine: true })] })
        await open()
        fireEvent.click(screen.getByRole("checkbox", { name: "Selecionar todos de Emboscada" }))
        const bar = screen.getByRole("group", { name: "Itens selecionados" })
        expect(bar.textContent).toContain("1 foi escrito por você")
        press("Aceitar (1)", bar)
        await confirm("Aceitar")
        await waitFor(() => expect(posts()[0]!.body).toEqual({ action: "accept", items: [seen("Beco")] }))
    })

    it("editar aceita com o texto do mestre e só com o que ele mudou", async () => {
        await open()
        press("Editar", card("Beco"))
        const text = screen.getByRole("textbox", { name: "Resumo" }) as HTMLTextAreaElement
        expect(text.value).toBe("Vela guia o grupo.")
        fireEvent.change(text, { target: { value: "Vela cobra pela ajuda." } })
        press("Aceitar com o meu texto")
        await waitFor(() => expect(posts()[0]!.body).toEqual({ action: "accept", items: [seen("Beco")], fields: { summary: "Vela cobra pela ajuda." } }))
        await waitFor(() => expect(screen.queryByRole("textbox", { name: "Resumo" })).toBeNull())
    })

    it("recusado, o texto em edição continua na tela, e salvar por cima do que mudou pede confirmação", async () => {
        await open()
        press("Editar", card("Beco"))
        fireEvent.change(screen.getByRole("textbox", { name: "Resumo" }), { target: { value: "Meu texto." } })
        dto = base({ targets: [target("Beco", "Emboscada", { stamp: stamp(3), now: { title: "Beco das Facas", summary: "Outra aba." } })] })
        http.post.mockRejectedValueOnce(refused("REVISION_CONFLICT", "Isto mudou em outra janela."))
        press("Aceitar com o meu texto")
        await screen.findByText("Outra aba.")
        expect((screen.getByRole("textbox", { name: "Resumo" }) as HTMLTextAreaElement).value).toBe("Meu texto.")
        press("Aceitar com o meu texto")
        expect((await screen.findByRole("alert")).textContent).toContain("mudou enquanto você escrevia")
        // O nome trocado na outra aba já aparece, e não é desfeito ao salvar.
        expect((screen.getByRole("textbox", { name: "Título" }) as HTMLInputElement).value).toBe("Beco das Facas")
        expect(posts()).toHaveLength(1)
        press("Aceitar com o meu texto")
        await waitFor(() => expect(posts()[1]!.body).toEqual({ action: "accept", items: [{ id: P("Beco"), stamp: stamp(3) }], fields: { summary: "Meu texto." } }))
    })

    it("o que a IA preencheu e o mestre não tocou não passa por cima do que mudou em outra aba", async () => {
        const both = { title: "Beco do guia", summary: "Vela guia o grupo." }
        dto = base({ targets: [target("Beco", "Emboscada", { item: proposal({ fields: both }) })] })
        await open()
        press("Editar", card("Beco"))
        const name = () => (screen.getByRole("textbox", { name: "Título" }) as HTMLInputElement).value
        expect(name()).toBe("Beco do guia")
        fireEvent.change(screen.getByRole("textbox", { name: "Resumo" }), { target: { value: "Meu texto." } })
        const renamed = { stamp: stamp(3), now: { title: "Beco das Facas", summary: "Vela ataca." }, item: proposal({ fields: both, clashes: ["title"] }) }
        dto = base({ targets: [target("Beco", "Emboscada", renamed)] })
        http.post.mockRejectedValueOnce(refused("REVISION_CONFLICT", "Isto mudou em outra janela."))
        press("Aceitar com o meu texto")
        await waitFor(() => expect(name()).toBe("Beco das Facas"))
        press("Aceitar com o meu texto")
        await screen.findByRole("alert")
        expect(name()).toBe("Beco das Facas")
        // O nome proposto continua à vista, para quem quiser escrevê-lo.
        expect(screen.getByText("Beco do guia")).toBeTruthy()
        press("Aceitar com o meu texto")
        await waitFor(() => expect(posts()[1]!.body).toEqual({ action: "accept", items: [{ id: P("Beco"), stamp: stamp(3) }], fields: { summary: "Meu texto." } }))
    })

    it("aberto já em conflito, o editor traz o nome de agora; o proposto só entra se for escrito", async () => {
        dto = base({ targets: [target("Beco", "Emboscada", { now: { title: "Beco das Facas", summary: "Vela ataca." }, item: proposal({ fields: { title: "Beco do guia", summary: "Vela guia o grupo." }, clashes: ["title"] }) })] })
        await open()
        press("Editar", card("Beco"))
        const name = screen.getByRole("textbox", { name: "Título" }) as HTMLInputElement
        expect(name.value).toBe("Beco das Facas")
        fireEvent.change(name, { target: { value: "Beco do guia" } })
        press("Aceitar com o meu texto")
        await waitFor(() => expect(posts()[0]!.body.fields).toEqual({ title: "Beco do guia", summary: "Vela guia o grupo." }))
    })

    it("em conflito, mostra antes, proposta e agora, e a escolha é do mestre", async () => {
        dto = base({ targets: [target("Beco", "Emboscada", { now: { title: "Beco", summary: "Reescrito por mim." }, item: proposal({ clashes: ["summary"] }) })] })
        await open()
        const beco = card("Beco")
        for (const text of ["Vela ataca.", "Vela guia o grupo.", "Reescrito por mim."]) expect(within(beco).getByText(text)).toBeTruthy()
        expect(within(beco).queryByRole("button", { name: "Aceitar" })).toBeNull()
        press("Usar a proposta", beco)
        await waitFor(() => expect(posts()[0]!.body).toEqual({ action: "accept", items: [seen("Beco")], fields: { summary: "Vela guia o grupo." } }))
    })

    it("o que está em jogo, travado ou protegido não oferece mudança", async () => {
        dto = base({ targets: [target("Beco", "Emboscada", { hold: "live", item: null }), target("Cais", "Emboscada", { hold: "protected", item: null })] })
        await open()
        expect(card("Beco").textContent).toContain("Está na mesa agora")
        expect(within(card("Beco")).queryAllByRole("button")).toHaveLength(0)
        expect(within(card("Beco")).queryByRole("checkbox")).toBeNull()
        press("Tirar a proteção", card("Cais"))
        await waitFor(() => expect(posts()[0]!.body).toEqual({ action: "unprotect", items: [seen("Cais")] }))
    })

    it("a IA só lê quando o mestre pede, e pedir outra aceita uma orientação", async () => {
        dto = base({ targets: [target("Beco", "Emboscada"), target("Cais", "Emboscada", { item: null })] })
        await open()
        expect(posts()).toHaveLength(0)
        press("Propor ajustes com IA")
        await waitFor(() => expect(posts()[0]).toMatchObject({ path: "propose", body: { places: [P("Emboscada")] } }))
        await waitFor(() => expect((within(card("Beco")).getByRole("button", { name: "Pedir outra" }) as HTMLButtonElement).disabled).toBe(false))
        press("Pedir outra", card("Beco"))
        fireEvent.change(await screen.findByRole("textbox", { name: /O que deve mudar/ }), { target: { value: " com outro líder " } })
        await confirm("Pedir")
        await waitFor(() => expect(posts()[1]).toMatchObject({ path: "another", body: { item: seen("Beco"), guidance: "com outro líder" } }))
    })

    it("sem resposta, repetir o mesmo pedido leva a mesma identidade; recusado, outra", async () => {
        await open()
        const reject = async (count: number) => {
            await waitFor(() => expect((within(card("Beco")).getByRole("button", { name: "Rejeitar" }) as HTMLButtonElement).disabled).toBe(false))
            press("Rejeitar", card("Beco"))
            await waitFor(() => expect(posts()).toHaveLength(count))
        }
        http.post.mockRejectedValueOnce(new Error("Network Error"))
        await reject(1)
        http.post.mockRejectedValueOnce(refused("REVISION_CONFLICT", "Mudou."))
        await reject(2)
        await reject(3)
        const [first, second, third] = posts().map((post) => post.headers["X-Operation"])
        expect(second).toBe(first)
        expect(third).not.toBe(first)
    })

    it("desfazer mostra o que volta, o que foi editado depois e o que não volta", async () => {
        dto = base({ applications: [application({ undo: { stamp: stamp(9), back: 0, edited: [{ id: `${P("Beco")}:summary`, title: "Beco", label: "Resumo", before: "Vela ataca.", after: "Vela guia o grupo.", now: "Mexi depois." }], stuck: [{ id: P("Cais"), title: "Cais", why: "Já foi jogado" }] } })] })
        await open()
        press(/Histórico/)
        press("Desfazer", screen.getByTestId("adjust-application"))
        const dialog = await screen.findByRole("alertdialog")
        expect(dialog.textContent).toContain("Mexi depois.")
        expect(dialog.textContent).toContain("Cais (já foi jogado)")
        expect((within(dialog).getByRole("button", { name: "Desfazer" }) as HTMLButtonElement).disabled).toBe(true)
        fireEvent.click(within(dialog).getByRole("checkbox", { name: "Voltar Resumo de Beco" }))
        press("Desfazer", dialog)
        await waitFor(() => expect(posts()[0]).toMatchObject({ path: `undo/${P("aplicada")}`, body: { stamp: stamp(9), overwrite: [`${P("Beco")}:summary`] } }))
    })

    it("um encontro guardado vai para uma cena de uma sessão preparada", async () => {
        dto = base({ reusable: [{ from: "plan", id: P("Lobos"), kind: "encounter", title: "Lobos", place: "Trilha", why: "skipped", resources: ["encounter"] }] })
        await open()
        press(/Guardados/)
        press("Reaproveitar Lobos")
        await confirm("Levar para a sessão")
        await waitFor(() => expect(posts()[0]!.body).toEqual({ source: { from: "plan", id: P("Lobos") }, sessionId: P("Emboscada"), sceneId: P("Beco") }))
    })

    it("campanha arquivada: tudo para ler, nada para decidir", async () => {
        dto = base({ applications: [application()] })
        await open("sim", { ...campaign, status: "archived" })
        expect(screen.getByText(/só para consulta/)).toBeTruthy()
        for (const name of [/^Aceitar/, /^Aplicar/, "Propor ajustes com IA", "Proteger"]) expect(screen.queryByRole("button", { name })).toBeNull()
        press(/Histórico/)
        expect(screen.queryByRole("button", { name: "Desfazer" })).toBeNull()
    })

    it("sem nada pendente, diz que a preparação acompanha a história", async () => {
        dto = base({ targets: [], places: [], scope: [], context: [] })
        await open()
        expect(screen.getByText("A preparação acompanha a história.")).toBeTruthy()
    })
})
