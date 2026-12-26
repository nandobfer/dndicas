/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { PreparationVisitContext } from "@/features/campaigns/hooks/usePreparationTelemetry"
import { visiting } from "../../telemetry/visit"
import ImprovisationCard from "@/features/campaigns/components/improvisation/ImprovisationCard"
import { SceneImprovisations } from "@/features/campaigns/components/shield/SceneImprovisations"
import { ShieldProvider, type Shield } from "@/features/campaigns/components/shield/shield-context"
import { keepDraft, keptDraft } from "@/features/campaigns/improvisation/edit"
import type { ImprovisationDto, ImprovisationPreviewDto } from "@/features/campaigns/improvisation/types"
import type { PlayScriptDto } from "@/features/campaigns/play/dto"
import type { Campaign } from "@/features/campaigns/types"
import { OpexImprovisation } from "@/features/opex-agent/components/chat/OpexImprovisation"
import { OpexScopeProvider } from "@/features/opex-agent/components/OpexScopeProvider"
import { onOpexCompose, type OpexComposeRequest } from "@/features/opex-agent/compose"
import { dismissOpexFocus, useOpexFocus } from "@/features/opex-agent/hooks/useOpexFocus"
import type { OpexPart } from "@/features/opex-agent/types"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
const page = vi.hoisted(() => ({ path: "/" }))
const use = vi.hoisted(() => vi.fn())
vi.mock("@/lib/observability/umami", () => ({ trackCampaignAction: use }))
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => page.path, useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
// O editor visual tem os próprios testes; aqui importa o texto.
vi.mock("@/features/campaigns/components/journal/editor/JournalMarkdownEditor", () => ({
    JournalMarkdownEditor: ({ label, value, onChange }: { label: string; value: string; onChange: (text: string) => void }) => <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />,
}))

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const oid = (n: number) => String(n).padStart(24, "0")
const C = oid(1)
const [ID, SESSION, SCENE, ITEM] = [uuid(1), uuid(2), uuid(3), uuid(4)] as [string, string, string, string]
const [SHOP, KEEPER, CITY] = [oid(11), oid(12), oid(13)] as [string, string, string]

const shop = (over: Partial<ImprovisationDto> = {}): ImprovisationDto => ({
    id: ID,
    campaignId: C,
    kind: "merchant",
    status: "draft",
    revision: 2,
    canEdit: true,
    place: { sessionId: SESSION, sceneId: SCENE, sessionTitle: "Chegada", sceneTitle: "Praça", open: true },
    content: {
        title: "Empório do Bildrath",
        records: [
            { id: KEEPER, key: "dono", kind: "npc", title: "Bildrath", text: "Sovina.", secret: "", stock: [], relations: [{ entryId: SHOP, label: "dono de" }] },
            { id: SHOP, key: "loja", kind: "location", title: "Empório", text: "Prateleiras vazias.", secret: "Espiona para Strahd.", stock: [{ id: ITEM, name: "Corda", itemId: null, price: "10 po", quantity: 2 }], relations: [{ entryId: CITY, label: "fica em" }] },
        ],
        blocks: [],
        difficulty: null,
    },
    time: null,
    scenes: [{ id: SCENE, title: "Praça" }],
    entries: [{ id: CITY, kind: "location", title: "Vallaki", status: null, portraitUrl: null }],
    catalog: {},
    images: [],
    catalogImages: {},
    estimates: [],
    result: null,
    createdAt: "2026-12-24T12:00:00.000Z",
    updatedAt: "2026-12-24T12:00:00.000Z",
    ...over,
})
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const refused = (status: number, error: string, code: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error, code } } })

let dto: ImprovisationDto
let preview: ImprovisationPreviewDto
const url = `/campaigns/${C}/improvisations`
beforeEach(() => {
    vi.clearAllMocks()
    keepDraft(ID, null)
    page.path = "/"
    dto = shop()
    preview = { revision: 2, matches: [], sessions: [{ id: SESSION, title: "Chegada", scenes: [{ id: SCENE, title: "Praça" }] }], playing: SESSION }
    http.get.mockImplementation(async (path: string) => {
        if (path === "/opex/status") return ok({ role: "user", ownerKey: "u-ana" })
        if (path === url) return ok({ campaignId: C, canEdit: true, items: dto.status === "draft" ? [dto] : [] })
        if (path === `${url}/${ID}`) return ok(dto)
        if (path === `${url}/${ID}/preview`) return ok(preview)
        throw refused(404, "Não encontrado.", "NOT_FOUND")
    })
})
const card = async () => {
    const view = renderWithQueryClient(<ImprovisationCard campaignId={C} id={ID} />)
    await screen.findByRole("article", { name: "Empório do Bildrath" })
    return view
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))

describe("cartão do improviso", () => {
    it("mostra a loja com comerciante, estoque, segredo e a ligação com a cidade", async () => {
        await card()
        expect(screen.getByText("Comerciante e estoque · Rascunho")).toBeTruthy()
        const place = within(screen.getByRole("region", { name: "Empório" }))
        expect(place.getByRole("cell", { name: "Corda" })).toBeTruthy()
        expect(place.getByRole("cell", { name: "10 po" })).toBeTruthy()
        expect(place.getByText("Espiona para Strahd.")).toBeTruthy()
        expect(place.getByRole("link", { name: /Vallaki/ })).toBeTruthy()
        expect(within(screen.getByRole("region", { name: "Bildrath" })).getByText("Empório")).toBeTruthy()
    })
    it("tenta de novo quando a leitura falha e não oferece nada a quem perdeu o acesso", async () => {
        http.get.mockRejectedValueOnce(refused(502, "Fora do ar.", "UNAVAILABLE"))
        renderWithQueryClient(<ImprovisationCard campaignId={C} id={ID} />)
        fireEvent.click(await screen.findByRole("button", { name: /Tentar/ }))
        expect(await screen.findByRole("article", { name: "Empório do Bildrath" })).toBeTruthy()
    })
    it("sem acesso, só avisa", async () => {
        http.get.mockRejectedValue(refused(404, "Improviso não encontrado.", "NOT_FOUND"))
        renderWithQueryClient(<ImprovisationCard campaignId={C} id={ID} />)
        expect(await screen.findByText("Este improviso não está mais disponível para você.")).toBeTruthy()
        expect(screen.queryByRole("button")).toBeNull()
    })
    it("edita no próprio cartão, com a revisão vista, e uma falha não apaga o texto", async () => {
        http.patch.mockRejectedValueOnce(refused(502, "Os improvisos estão indisponíveis.", "UNAVAILABLE"))
        await card()
        click("Editar")
        fireEvent.change(screen.getByLabelText("Preço de Corda"), { target: { value: "50 po" } })
        fireEvent.change(screen.getByLabelText("Quantidade de Corda"), { target: { value: "" } })
        click("Salvar")
        expect(await screen.findByText("Os improvisos estão indisponíveis.")).toBeTruthy()
        expect(screen.getByLabelText("Preço de Corda")).toHaveProperty("value", "50 po")
        http.patch.mockImplementation(async () => ok((dto = shop({ revision: 3 }))))
        click("Salvar")
        await waitFor(() => expect(screen.queryByRole("form", { name: "Editar o improviso" })).toBeNull())
        const [path, body, config] = http.patch.mock.calls[1]!
        expect([path, config.headers["If-Match"]]).toEqual([`${url}/${ID}`, "2"])
        expect(body.records[1].stock).toEqual([{ id: ITEM, name: "Corda", itemId: null, price: "50 po", quantity: null }])
        expect(body.records[0]).not.toHaveProperty("kind")
    })
    it("o texto em edição sobrevive ao fechar e abrir o chat", async () => {
        const { unmount } = await card()
        click("Editar")
        fireEvent.change(screen.getByLabelText("Título do improviso"), { target: { value: "Loja falida" } })
        unmount()
        renderWithQueryClient(<ImprovisationCard campaignId={C} id={ID} />)
        expect(await screen.findByDisplayValue("Loja falida")).toBeTruthy()
    })
    const held = () => {
        let answer: (value: unknown) => void = () => undefined
        let fail: (error: unknown) => void = () => undefined
        http.patch.mockImplementationOnce(() => new Promise((resolve, reject) => ([answer, fail] = [resolve, reject])))
        return { save: () => answer(ok((dto = shop({ revision: 3 })))), refuse: () => fail(refused(502, "Fora do ar.", "UNAVAILABLE")) }
    }
    const title = () => screen.getByLabelText("Título do improviso")
    const typed = (value: string) => fireEvent.change(title(), { target: { value } })
    it.each([
        ["depois de fechar", false],
        ["com o editor já reaberto", true],
    ])("salvo %s o chat, a cópia antiga não volta como conflito", async (_when, reopen) => {
        const sending = held()
        const { unmount } = await card()
        click("Editar")
        typed("Loja falida")
        click("Salvar")
        await waitFor(() => expect(http.patch).toHaveBeenCalled())
        unmount()
        if (reopen) {
            renderWithQueryClient(<ImprovisationCard campaignId={C} id={ID} />)
            expect(await screen.findByDisplayValue("Loja falida")).toBeTruthy()
        }
        await act(async () => sending.save())
        await waitFor(() => expect(keptDraft(ID)).toBeNull())
        if (!reopen) renderWithQueryClient(<ImprovisationCard campaignId={C} id={ID} />)
        expect(await screen.findByRole("button", { name: "Editar" })).toBeTruthy()
        expect(screen.queryByRole("form", { name: "Editar o improviso" })).toBeNull()
    })
    it("o que foi escrito durante o envio continua aberto, sem conflito com a própria gravação", async () => {
        const sending = held()
        await card()
        click("Editar")
        typed("Loja falida")
        click("Salvar")
        await waitFor(() => expect(http.patch).toHaveBeenCalled())
        typed("Loja falida e vazia")
        await act(async () => sending.save())
        await waitFor(() => expect(screen.getByRole("button", { name: "Salvar" })).toHaveProperty("disabled", false))
        expect(title()).toHaveProperty("value", "Loja falida e vazia")
        expect(screen.queryByRole("alert")).toBeNull()
        click("Salvar")
        await waitFor(() => expect(http.patch).toHaveBeenCalledTimes(2))
        expect(http.patch.mock.calls[1]![2].headers["If-Match"]).toBe("3")
    })
    it("recusado depois de fechar o chat, o texto continua guardado", async () => {
        const sending = held()
        const { unmount } = await card()
        click("Editar")
        typed("Loja falida")
        click("Salvar")
        await waitFor(() => expect(http.patch).toHaveBeenCalled())
        unmount()
        await act(async () => sending.refuse())
        renderWithQueryClient(<ImprovisationCard campaignId={C} id={ID} />)
        expect(await screen.findByDisplayValue("Loja falida")).toBeTruthy()
    })
    it("só no mundo, não deixa perder o que foi escrito sobre quem já existe", async () => {
        preview.matches = [{ recordId: KEEPER, suggested: oid(21), options: [{ entryId: oid(21), title: "Bildrath", kind: "npc" }] }, { recordId: SHOP, suggested: null, options: [] }]
        await card()
        click("Incorporar")
        const form = within(await screen.findByRole("form", { name: "Incorporar o improviso" }))
        const button = () => form.getByRole("button", { name: "Incorporar" })
        expect(button()).toHaveProperty("disabled", false)
        fireEvent.click(form.getByText("Só no mundo"))
        expect(form.getByRole("alert").textContent).toContain("“Bildrath” se perderia")
        expect(button()).toHaveProperty("disabled", true)
        fireEvent.click(form.getByRole("combobox", { name: "Registro de Bildrath" }))
        fireEvent.click(await screen.findByRole("option", { name: /Criar um registro novo/ }))
        await waitFor(() => expect(form.queryByRole("alert")).toBeNull())
        fireEvent.click(button())
        await waitFor(() => expect(http.post).toHaveBeenCalled())
        expect(http.post.mock.calls[0]![1]).toEqual({ destination: { type: "world" }, choices: { [KEEPER]: "new", [SHOP]: "new" } })
    })
    it("num conflito mantém o texto e só salva por cima quando o mestre pede", async () => {
        http.patch.mockImplementationOnce(async () => {
            dto = shop({ revision: 5 })
            throw refused(409, "O improviso mudou em outra janela.", "REVISION_CONFLICT")
        })
        await card()
        click("Editar")
        fireEvent.change(screen.getByLabelText("Título do improviso"), { target: { value: "Loja falida" } })
        click("Salvar")
        const over = await screen.findByRole("button", { name: "Salvar por cima" })
        expect(screen.getByLabelText("Título do improviso")).toHaveProperty("value", "Loja falida")
        http.patch.mockImplementation(async () => ok((dto = shop({ revision: 6 }))))
        fireEvent.click(over)
        await waitFor(() => expect(http.patch).toHaveBeenCalledTimes(2))
        expect(http.patch.mock.calls[1]![2].headers["If-Match"]).toBe("5")
    })
    it("descarta só depois da confirmação", async () => {
        http.delete.mockImplementation(async () => ok((dto = shop({ status: "discarded", canEdit: false, revision: 3 }))))
        await card()
        click("Descartar")
        expect(http.delete).not.toHaveBeenCalled()
        click("Descartar rascunho")
        expect(await screen.findByText("Descartado. Nada dele entrou na campanha.")).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Incorporar" })).toBeNull()
    })
    it("incorpora na cena de origem, com a escolha de quem já existe", async () => {
        preview.matches = [{ recordId: KEEPER, suggested: null, options: [{ entryId: oid(21), title: "Bildrath Cantemir", kind: "npc" }, { entryId: oid(22), title: "Bildrath, o velho", kind: "npc" }] }]
        http.post.mockImplementation(async () => ok((dto = shop({ status: "incorporated", canEdit: false, revision: 3, result: { destination: { type: "scene", sessionId: SESSION, sceneId: SCENE }, sceneId: SCENE, play: "pending", entries: [{ recordId: SHOP, entryId: CITY, created: false }] } }))))
        await card()
        click("Incorporar")
        const form = within(await screen.findByRole("form", { name: "Incorporar o improviso" }))
        expect(form.getByRole("button", { name: "Incorporar" })).toHaveProperty("disabled", true)
        fireEvent.click(form.getByRole("combobox", { name: "Registro de Bildrath" }))
        fireEvent.click(await screen.findByRole("option", { name: /Bildrath, o velho/ }))
        fireEvent.click(form.getByRole("button", { name: "Incorporar" }))
        expect(await screen.findByText(/Usar o roteiro atual/)).toBeTruthy()
        expect(http.post.mock.calls[0]!.slice(0, 2)).toEqual([`${url}/${ID}/incorporate`, { destination: { type: "scene", sessionId: SESSION, sceneId: SCENE }, choices: { [KEEPER]: oid(22) } }])
        expect(within(screen.getByRole("list", { name: "Abrir no diário" })).getByText("já existia")).toBeTruthy()
        expect(toast.success).toHaveBeenCalled()
    })
})

const part = (over: Partial<Extract<OpexPart, { type: "tool" }>> = {}) => ({ type: "tool", id: "t1", name: "prepare_campaign_improvisation", group: "campaign-prep", label: "Preparar improviso", state: "done", input: null, output: JSON.stringify({ improvisacaoId: ID, campanhaId: C }), error: null, durationMs: 5, confirmation: null, ...over }) as Extract<OpexPart, { type: "tool" }>
const chat = (parts: Extract<OpexPart, { type: "tool" }>[], campaignId = C) => {
    page.path = `/campanhas/${campaignId}`
    return renderWithQueryClient(
        <OpexScopeProvider>
            {parts.map((row) => (
                <OpexImprovisation key={row.id} part={row} parts={parts} />
            ))}
        </OpexScopeProvider>,
    )
}

describe("improviso no chat", () => {
    it("refeito na mesma resposta, aparece uma vez só", async () => {
        chat([part(), part({ id: "t2", name: "update_campaign_improvisation" })])
        expect(await screen.findAllByRole("article", { name: "Empório do Bildrath" })).toHaveLength(1)
    })
    it("mostra que está preparando", () => {
        chat([part({ state: "running", output: null })])
        expect(screen.getByRole("status", { name: "Preparando o improviso" })).toBeTruthy()
    })
    it("em outra campanha não lê nem mostra o conteúdo", async () => {
        chat([part()], oid(2))
        expect(await screen.findByText(/Improviso de outra campanha/)).toBeTruthy()
        await waitFor(() => expect(http.get).toHaveBeenCalledWith("/opex/status"))
        expect(http.get.mock.calls.filter(([path]) => String(path).includes("improvisations"))).toEqual([])
    })
})

const scene = { id: SCENE, title: "Praça", summary: "", sceneId: null, imageId: null } as unknown as PlayScriptDto["scenes"][number]
const shield = { campaign: { id: C, status: "active" } as Campaign, script: { session: { id: SESSION, title: "Chegada" }, scenes: [scene], blocks: [], entries: [], catalog: {} }, state: {}, pacing: null, view: {}, set: () => undefined } as unknown as Shield
const Focus = () => <output data-testid="focus">{useOpexFocus(C).map((item) => `${item.kind}:${item.label}`).join()}</output>

describe("improvisar na cena do Escudo", () => {
    it("pede ao chat que já existe, com a cena e a orientação, e não oferece ajuste sem encontro", async () => {
        const asked: OpexComposeRequest[] = []
        const stop = onOpexCompose((request) => asked.push(request))
        renderWithQueryClient(<PreparationVisitContext.Provider value={visiting().visit}><ShieldProvider value={shield}>{<SceneImprovisations scene={scene} />}</ShieldProvider></PreparationVisitContext.Provider>)
        click("Improvisar")
        expect(screen.queryByRole("button", { name: "Ajustar a dificuldade" })).toBeNull()
        click("Rumor")
        fireEvent.change(screen.getByLabelText("Orientação (opcional)"), { target: { value: "sobre o burgomestre" } })
        click("Pedir ao Agente Opex")
        stop()
        expect(asked).toEqual([{ text: "Improvise um rumor que o grupo pode ouvir agora.\n\nsobre o burgomestre", campaignId: C, focus: [{ kind: "session", id: SESSION, label: "Chegada" }, { kind: "scene", id: SCENE, label: "Praça" }] }])
        expect(screen.queryByRole("form", { name: "Improvisar nesta cena" })).toBeNull()
        expect(use.mock.calls).toEqual([["preparacao_improviso_iniciado"]])
    })
    it("sem o Agente Opex, avisa e mantém o que foi escrito", () => {
        renderWithQueryClient(<ShieldProvider value={shield}>{<SceneImprovisations scene={scene} />}</ShieldProvider>)
        click("Improvisar")
        fireEvent.change(screen.getByLabelText("Orientação (opcional)"), { target: { value: "uma ferreira" } })
        click("Pedir ao Agente Opex")
        expect(toast.error).toHaveBeenCalled()
        expect(screen.getByLabelText("Orientação (opcional)")).toHaveProperty("value", "uma ferreira")
    })
    it("lista os rascunhos da cena, e o foco some com ela", async () => {
        const { rerender } = renderWithQueryClient(
            <>
                <Focus />
                <ShieldProvider value={shield}>{<SceneImprovisations scene={scene} />}</ShieldProvider>
            </>,
        )
        expect(within(await screen.findByRole("list", { name: "Rascunhos desta cena" })).getByText("Empório do Bildrath")).toBeTruthy()
        expect(http.get.mock.calls[0]![1].params).toEqual({ scene: SCENE })
        expect(screen.getByTestId("focus").textContent).toBe("session:Chegada,scene:Praça")
        act(() => dismissOpexFocus({ kind: "scene", id: SCENE }))
        expect(screen.getByTestId("focus").textContent).toBe("session:Chegada")
        rerender(<Focus />)
        await waitFor(() => expect(screen.getByTestId("focus").textContent).toBe(""))
    })
})
