/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { SceneImprovisations } from "@/features/campaigns/components/shield/SceneImprovisations"
import { ShieldProvider, type Shield } from "@/features/campaigns/components/shield/shield-context"
import { markTimeRequestSent, readTimeRequests } from "@/features/campaigns/improvisation/requests"
import type { ImprovisationDto, ImprovisationTimeDto } from "@/features/campaigns/improvisation/types"
import type { PlayScriptDto } from "@/features/campaigns/play/dto"
import type { PaceReading } from "@/features/campaigns/play/pacing"
import { OpexImprovisation } from "@/features/opex-agent/components/chat/OpexImprovisation"
import { OpexScopeProvider } from "@/features/opex-agent/components/OpexScopeProvider"
import { onOpexCompose, type OpexComposeRequest } from "@/features/opex-agent/compose"
import type { OpexPart } from "@/features/opex-agent/types"

/** Improvisar dentro do tempo (DND-176): do menu da cena até as opções, e a volta quando algo falha. */

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
const opex = vi.hoisted(() => ({ off: null as string | null, sessions: [] as object[] }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("@/lib/observability/umami", () => ({ trackCampaignAction: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => `/campanhas/${"1".padStart(24, "0")}`, useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
vi.mock("@/features/opex-agent/hooks/useOpexSettings", () => ({ useOpexView: () => ({ data: { availability: { available: !opex.off, reason: opex.off } } }) }))
vi.mock("@/features/opex-agent/hooks/useOpexSessions", () => ({ useOpexSessions: () => ({ data: opex.sessions, isLoading: false }) }))
vi.mock("@/features/campaigns/components/journal/editor/JournalMarkdownEditor", () => ({
    JournalMarkdownEditor: ({ label, value, onChange }: { label: string; value: string; onChange: (text: string) => void }) => <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />,
}))

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const C = "1".padStart(24, "0")
const [SESSION, SCENE, HALL, REQUEST] = [uuid(2), uuid(3), uuid(4), uuid(9)] as [string, string, string, string]
const MIN = 60_000
const url = `/campaigns/${C}/improvisations`
const ok = <T,>(data: T) => ({ data: { success: true, data } })

/** Uma opção de tempo pronta, do jeito que o servidor a devolve. */
const option = (n: number, title: string, total: number, time: Partial<ImprovisationTimeDto> = {}, over: Partial<ImprovisationDto> = {}): ImprovisationDto => ({
    id: uuid(20 + n),
    campaignId: C,
    kind: "time",
    status: "draft",
    revision: 1,
    canEdit: true,
    place: { sessionId: SESSION, sceneId: SCENE, sessionTitle: "Chegada", sceneTitle: "Portão", open: true },
    content: {
        title,
        records: [],
        blocks: [],
        difficulty: null,
        time: {
            transition: "Os guardas abrem o portão.",
            steps: [{ id: uuid(30), text: "O capitão oferece um acordo.", minutes: total, sceneId: null }],
            consequences: "A cripta continua fechada.",
            facts: [{ key: "nota:1", text: "O grupo fez as pazes com os guardas" }],
            scenes: [{ sceneId: HALL, minutes: 60, required: false, before: { minutes: 60, required: true } }],
        },
    },
    time: { requestId: REQUEST, option: n, action: "end", asked: 30, told: "Fizeram as pazes", limit: 30, left: 30, total, fit: total <= 30 ? { type: "fits" } : { type: "over", by: total - 30 }, impasse: "", stale: [], notices: [], canRevalidate: true, siblings: 2, ...time },
    scenes: [{ id: SCENE, title: "Portão" }, { id: HALL, title: "Salão" }],
    entries: [],
    catalog: {},
    images: [],
    catalogImages: {},
    estimates: [],
    result: null,
    createdAt: "2026-12-26T12:00:00.000Z",
    updatedAt: "2026-12-26T12:00:00.000Z",
    ...over,
})

const scene = { id: SCENE, title: "Portão", summary: "", sceneId: null, imageId: null } as unknown as PlayScriptDto["scenes"][number]
const encounter = { id: uuid(5), sceneId: SCENE, content: { kind: "encounter" } } as unknown as PlayScriptDto["blocks"][number]
const shieldOf = (over: object = {}, blocks: unknown[] = []) =>
    ({ campaign: { id: C, status: "active" }, script: { session: { id: SESSION, title: "Chegada" }, scenes: [scene], blocks, entries: [], catalog: {} }, state: {}, pacing: null, view: {}, set: vi.fn(), ...over }) as unknown as Shield
/** O mestre acompanha o ritmo e ainda há este tempo. */
const paced = (minutes: number, reserved = 0) => ({ state: { pace: { settings: { on: true } } }, pacing: { closed: false, remaining: minutes * MIN, projected: null, end: null, reserved: { ms: reserved * MIN, rows: [] } } as unknown as PaceReading })

let items: ImprovisationDto[]
let asked: OpexComposeRequest[]
let stop: () => void
beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    for (const { request } of readTimeRequests(C)) throw new Error(`sobrou o pedido ${request.requestId}`)
    items = []
    asked = []
    opex.off = null
    opex.sessions = []
    stop = onOpexCompose((request) => void asked.push(request))
    http.get.mockImplementation(async (path: string, config?: { params?: { request?: string } }) => {
        if (path === "/opex/status") return ok({ role: "user", ownerKey: "u-ana" })
        if (path !== url) throw new Error(path)
        const { request } = config?.params ?? {}
        return ok({ campaignId: C, canEdit: true, items: items.filter((item) => (request ? item.time?.requestId === request : item.status === "draft")) })
    })
})
afterEach(() => {
    stop()
    vi.useRealTimers()
})

const show = (shield = shieldOf(), where: typeof scene | null = scene) =>
    renderWithQueryClient(
        <ShieldProvider value={shield}>
            <SceneImprovisations scene={where} />
        </ShieldProvider>,
    )
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }))
const pressed = (name: string) => screen.getByRole("button", { name }).getAttribute("aria-pressed")
const told = () => screen.getByLabelText("O que aconteceu (opcional)")
const pending = () => screen.findByRole("group", { name: "Pedido: Encerrar a sessão" })
/** Pede um final em 30 minutos, contando o desvio. */
const askEnd = () => {
    click("Improvisar")
    click("Encerrar a sessão")
    fireEvent.change(told(), { target: { value: "Fizeram as pazes" } })
    click("Pedir ao Agente Opex")
    return readTimeRequests(C)[0]!.request.requestId
}

describe("pedir pela cena", () => {
    it("manda a ação, a duração e o que aconteceu ao chat que já existe", () => {
        show()
        const requestId = askEnd()
        expect(asked).toEqual([
            {
                text: "Encerre a sessão com um final coerente com o que aconteceu. Tenho 30 min. O que aconteceu: Fizeram as pazes",
                campaignId: C,
                focus: [{ kind: "session", id: SESSION, label: "Chegada" }, { kind: "scene", id: SCENE, label: "Portão" }],
                time: { requestId, action: "end", minutes: 30, told: "Fizeram as pazes", place: { sessionId: SESSION, sceneId: SCENE } },
            },
        ])
        expect(screen.queryByRole("form", { name: "Improvisar nesta cena" })).toBeNull()
    })

    it("com o ritmo ligado, já vem no que resta, e avisa quando a duração escolhida é maior", () => {
        show(shieldOf(paced(42)))
        click("Improvisar")
        click("Encerrar a sessão")
        expect(pressed("O que resta (42 min)")).toBe("true")
        click("1 h")
        expect(screen.getByText(/restam 42 min na partida/)).toBeTruthy()
        click("O que resta (42 min)")
        click("Pedir ao Agente Opex")
        expect(asked[0]!.time).toMatchObject({ minutes: null })
        expect(asked[0]!.text).toContain("Use o tempo que resta.")
    })

    it("uma duração fora do limite não sai, e o motivo aparece no campo", () => {
        show()
        click("Improvisar")
        click("Encerrar a sessão")
        click("Outro")
        const field = screen.getByLabelText("Duração, em minutos")
        const button = () => screen.getByRole("button", { name: "Pedir ao Agente Opex" })
        expect(button()).toHaveProperty("disabled", true)
        fireEvent.change(field, { target: { value: "2" } })
        expect(screen.getByRole("alert").textContent).toBe("De 5 a 720 minutos.")
        expect(button()).toHaveProperty("disabled", true)
        fireEvent.change(field, { target: { value: "25" } })
        fireEvent.click(button())
        expect(asked[0]!.time).toMatchObject({ minutes: 25 })
    })

    it("só oferece resolver sem luta com encontro na cena, e encurtar com uma cena escolhida", () => {
        const { unmount } = show()
        click("Improvisar")
        expect(screen.queryByRole("button", { name: "Resolver sem luta" })).toBeNull()
        unmount()
        const again = show(shieldOf({}, [encounter]))
        click("Improvisar")
        expect(screen.getByRole("button", { name: "Resolver sem luta" })).toBeTruthy()
        again.unmount()
        show(shieldOf(), null)
        click("Improvisar")
        const form = within(screen.getByRole("form", { name: "Improvisar nesta sessão" }))
        expect(form.queryByRole("button", { name: "Encurtar a cena" })).toBeNull()
        expect(form.queryByRole("group", { name: "Criar algo" })).toBeNull()
        expect(form.getByRole("button", { name: "Encerrar a sessão" })).toBeTruthy()
    })

    it("aberto pelo aviso do ritmo, já vem no pedido certo e com o foco no menu", async () => {
        const set = vi.fn()
        show(shieldOf({ ...paced(20), view: { improvise: "climax" }, set }))
        await screen.findByRole("form", { name: "Improvisar nesta cena" })
        expect(pressed("Ir para o clímax")).toBe("true")
        expect(set).toHaveBeenCalledWith({ improvise: null })
        expect(document.activeElement).toBe(screen.getByRole("button", { name: "Improvisar" }))
    })
})

describe("o agente não atende", () => {
    it("indisponível: diz o motivo e deixa pedir de novo, com o mesmo pedido, ou editar o que foi escrito", async () => {
        stop()
        opex.off = "O Agente Opex está desligado."
        show()
        const requestId = askEnd()
        const card = within(await pending())
        expect(card.getByRole("status").textContent).toBe("O Agente Opex está desligado. Nada mudou na partida, e o pedido continua aqui.")
        stop = onOpexCompose((request) => void asked.push(request))
        fireEvent.click(card.getByRole("button", { name: "Pedir de novo" }))
        expect(asked[0]!.time!.requestId).toBe(requestId)
        fireEvent.click(card.getByRole("button", { name: "Editar pedido" }))
        expect(await screen.findByRole("form", { name: "Improvisar nesta cena" })).toBeTruthy()
        expect(told()).toHaveProperty("value", "Fizeram as pazes")
        expect(screen.getByLabelText("Duração, em minutos")).toHaveProperty("value", "30")
        expect(readTimeRequests(C)).toEqual([])
    })

    it("se o chat não recebe o pedido, a cena avisa em vez de esperar para sempre", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
        show()
        askEnd()
        const status = () => within(screen.getByRole("group", { name: "Pedido: Encerrar a sessão" })).getByRole("status").textContent
        expect(status()).toBe("Enviando ao Agente Opex.")
        act(() => void vi.advanceTimersByTime(4_000))
        expect(status()).toContain("ainda não recebeu este pedido")
    })

    it("a resposta para sem opções: o pedido volta, e desistir o tira da cena", async () => {
        opex.sessions = [{ id: "s1", status: "running", lastMessageAt: "1" }]
        const view = show()
        const requestId = askEnd()
        act(() => markTimeRequestSent(C, requestId, "s1"))
        const card = within(await pending())
        expect(card.getByRole("status").textContent).toBe("Preparando as opções. Você pode seguir com a cena.")
        // Enquanto ele trabalha, só não dá para pedir de novo.
        expect(card.getAllByRole("button").map((row) => row.textContent?.trim())).toEqual(["Abrir conversa", "Desistir"])
        opex.sessions = [{ id: "s1", status: "idle", lastMessageAt: "2" }]
        view.rerender(<ShieldProvider value={shieldOf()}><SceneImprovisations scene={scene} /></ShieldProvider>)
        await waitFor(() => expect(card.getByRole("status").textContent).toContain("parou sem guardar nenhuma opção"))
        expect(card.getByRole("button", { name: "Abrir conversa" })).toBeTruthy()
        fireEvent.click(card.getByRole("button", { name: "Desistir" }))
        await waitFor(() => expect(screen.queryByRole("group", { name: "Pedido: Encerrar a sessão" })).toBeNull())
    })

    it("o pedido sobrevive a recarregar a página e some quando as opções existem", async () => {
        const { unmount } = show()
        const requestId = askEnd()
        unmount()
        const view = show()
        await pending()
        view.unmount()
        items = [option(0, "O acordo", 25, { requestId, siblings: 0 })]
        show()
        expect(await screen.findByRole("region", { name: "Opções: Encerrar a sessão" })).toBeTruthy()
        await waitFor(() => expect(readTimeRequests(C)).toEqual([]))
        expect(screen.queryByRole("group", { name: "Pedido: Encerrar a sessão" })).toBeNull()
    })
})

describe("as opções ficam prontas sem o aviso chegar", () => {
    const listed = () => http.get.mock.calls.filter(([, config]) => config?.params?.scene === SCENE).length
    /** O pedido foi enviado e a lista da cena já foi lida, vazia; depois a conversa para, sem nenhum evento. */
    async function finished() {
        opex.sessions = [{ id: "s1", status: "running", lastMessageAt: "1" }]
        const view = show()
        const requestId = askEnd()
        act(() => markTimeRequestSent(C, requestId, "s1"))
        await pending()
        await waitFor(() => expect(listed()).toBeGreaterThan(0))
        items = [option(0, "O acordo", 25, { requestId, siblings: 0 })]
        opex.sessions = [{ id: "s1", status: "idle", lastMessageAt: "2" }]
        return () => view.rerender(<ShieldProvider value={shieldOf()}><SceneImprovisations scene={scene} /></ShieldProvider>)
    }
    const options = () => screen.findByRole("region", { name: "Opções: Encerrar a sessão" })

    it("a cena mostra o cartão de revisão, e só então o pedido sai", async () => {
        const check = await finished()
        check()
        expect(await options()).toBeTruthy()
        await waitFor(() => expect(screen.queryByRole("group", { name: "Pedido: Encerrar a sessão" })).toBeNull())
        expect(readTimeRequests(C)).toEqual([])
    })

    /** A lista da cena responde sem as opções: há 50 rascunhos dela mexidos depois. */
    const crowded = (kept: number | null = null) => {
        const answer = http.get.getMockImplementation()!
        http.get.mockImplementation(async (path: string, config) => (config?.params?.scene ? ok({ campaignId: C, canEdit: true, items: items.filter((item) => item.time?.option === kept) }) : answer(path, config)))
        return () => http.get.mockImplementation(answer)
    }

    it("se a lista não puder ser lida, as opções aparecem assim mesmo, e o pedido fica", async () => {
        const check = await finished()
        const answer = http.get.getMockImplementation()!
        http.get.mockImplementation(async (path: string, config) => (config?.params?.scene ? Promise.reject(new Error("fora")) : answer(path, config)))
        check()
        expect(await options()).toBeTruthy()
        expect(readTimeRequests(C)).toHaveLength(1)
    })

    it("se a lista vier sem elas, o cartão aparece pelo pedido, sobrevive a recarregar e nunca se repete", async () => {
        const restore = crowded()
        const check = await finished()
        check()
        expect(within(await options()).getByRole("button", { name: "Incorporar" })).toBeTruthy()
        expect(readTimeRequests(C)).toHaveLength(1)
        cleanup()
        show()
        expect(await options()).toBeTruthy()
        expect(readTimeRequests(C)).toHaveLength(1)
        // Quando a lista passa a trazê-las, sobra só o cartão dela.
        restore()
        cleanup()
        show()
        await waitFor(() => expect(readTimeRequests(C)).toEqual([]))
        expect(screen.getAllByRole("region", { name: "Opções: Encerrar a sessão" })).toHaveLength(1)
        expect(screen.getByRole("list", { name: "Rascunhos desta cena" })).toBeTruthy()
    })

    const together = async () => {
        await waitFor(() => expect(screen.getAllByText(/^Opção \d/)).toHaveLength(3))
        const group = within(screen.getByRole("region", { name: "Opções: Encerrar a sessão" }))
        expect(group.getAllByText(/^Opção \d/).map((row) => row.textContent)).toEqual(["Opção 1 · Rascunho", "Opção 2 · Rascunho", "Opção 3 · Rascunho"])
        for (const title of ["O acordo", "A despedida", "A cerimônia"]) expect(group.getAllByText(title)).toHaveLength(1)
    }
    const threeOf = (requestId: string) => [option(0, "O acordo", 25, { requestId }), option(1, "A despedida", 30, { requestId }), option(2, "A cerimônia", 45, { requestId })]

    it("se a lista vier só com a opção 2, as três ficam num grupo só, em ordem", async () => {
        crowded(1)
        const check = await finished()
        items = threeOf(items[0]!.time!.requestId)
        check()
        await together()
        expect(readTimeRequests(C)).toHaveLength(1)
        cleanup()
        show()
        await together()
    })

    it("a opção que sai da lista depois de o pedido terminar também continua com as outras", async () => {
        items = threeOf(REQUEST)
        crowded(1)
        show()
        await together()
        expect(readTimeRequests(C)).toEqual([])
    })

    it("pedir outra coisa na cena não tira da tela o que só aparece pelo pedido; descartar tira", async () => {
        crowded()
        const check = await finished()
        check()
        await options()
        await waitFor(() => expect(readTimeRequests(C)[0]!.found).toBeTruthy())
        click("Improvisar")
        click("Ir para o clímax")
        click("Pedir ao Agente Opex")
        expect(readTimeRequests(C).map((row) => row.request.action)).toEqual(["end", "climax"])
        expect(await options()).toBeTruthy()
        http.delete.mockImplementation(async () => {
            items = items.map((item) => ({ ...item, status: "discarded" as const, canEdit: false }))
            return ok(items[0])
        })
        const card = within(await options())
        fireEvent.click(card.getByRole("button", { name: "Descartar" }))
        const confirm = screen.queryAllByRole("button", { name: /^Descartar/ })
        if (!http.delete.mock.calls.length) fireEvent.click(confirm.at(-1)!)
        await waitFor(() => expect(readTimeRequests(C).map((row) => row.request.action)).toEqual(["climax"]))
        expect(screen.queryByRole("region", { name: "Opções: Encerrar a sessão" })).toBeNull()
    })
})

describe("as opções", () => {
    const three = () => [option(1, "A despedida", 30), option(2, "A cerimônia", 45), option(0, "O acordo", 25)]
    it("ficam juntas, na ordem, com o tempo de cada uma dito em texto", async () => {
        items = three()
        show()
        const group = within(await screen.findByRole("region", { name: "Opções: Encerrar a sessão" }))
        expect(group.getByText("Em 30 min")).toBeTruthy()
        expect(group.getAllByText(/^Opção \d/).map((row) => row.textContent)).toEqual(["Opção 1 · Rascunho", "Opção 2 · Rascunho", "Opção 3 · Rascunho"])
        for (const text of ["25 min · Cabe em 30 min", "30 min · Cabe em 30 min", "45 min · Passa 15 min"]) expect(group.getByText(text)).toBeTruthy()
        const plan = within(group.getAllByRole("region", { name: "Plano", hidden: true })[0]!)
        for (const text of ["Os guardas abrem o portão.", "O capitão oferece um acordo.", "A cripta continua fechada.", "O grupo fez as pazes com os guardas", "1 h → 1 h, opcional"]) expect(plan.getByText(text, { exact: false })).toBeTruthy()
    })

    it("no chat, são as mesmas, lidas pelo pedido", async () => {
        items = three()
        const part = { type: "tool", id: "t1", name: "prepare_campaign_time_options", group: "campaign-prep", label: "Preparar opções", state: "done", input: null, output: JSON.stringify({ improvisacaoId: uuid(20), campanhaId: C, pedidoId: REQUEST }), error: null, durationMs: 5, confirmation: null } as Extract<OpexPart, { type: "tool" }>
        renderWithQueryClient(<OpexScopeProvider><OpexImprovisation part={part} parts={[part]} /></OpexScopeProvider>)
        expect(within(await screen.findByRole("region", { name: "Opções: Encerrar a sessão" })).getAllByRole("listitem").length).toBeGreaterThanOrEqual(3)
        expect(http.get).toHaveBeenCalledWith(url, expect.objectContaining({ params: { request: REQUEST, status: "all" } }))
    })

    it("nada cabe: diz o impasse antes da menor saída", async () => {
        items = [option(0, "Um gancho", 35, { impasse: "O ritual precisa de mais tempo.", siblings: 0 })]
        show()
        expect((await screen.findByRole("note")).textContent).toBe("Não cabe em 30 minO ritual precisa de mais tempo. Abaixo, a menor saída.")
    })

    it("editar os minutos refaz a soma e salva pela revisão vista", async () => {
        items = [option(0, "O acordo", 25)]
        http.patch.mockImplementation(async () => ok(option(0, "O acordo", 20, {}, { revision: 2 })))
        show()
        await screen.findByRole("region", { name: "Opções: Encerrar a sessão" })
        click("Editar")
        fireEvent.change(screen.getByLabelText("Minutos do passo 1"), { target: { value: "20" } })
        expect(screen.getByText("Total: 20 min")).toBeTruthy()
        click("Salvar")
        await waitFor(() => expect(http.patch).toHaveBeenCalled())
        const [, body, config] = http.patch.mock.calls[0]!
        expect([body.time.steps[0].minutes, config.headers["If-Match"]]).toEqual([20, "1"])
        // Fato e estimativa são do servidor: a tela não os envia.
        expect(Object.keys(body.time).sort()).toEqual(["consequences", "steps", "transition"])
    })
})

describe("a partida mudou", () => {
    it("não oferece incorporar até o mestre conferir, sem usar a IA; se falhar, dá para tentar de novo", async () => {
        items = [option(0, "O acordo", 25, { stale: ["scene", "time"] })]
        http.post.mockRejectedValueOnce(Object.assign(new Error("x"), { isAxiosError: true, response: { status: 503, data: { success: false, error: "Fora do ar.", code: "UNAVAILABLE" } } }))
        show()
        const notice = within(await screen.findByRole("group", { name: "A partida mudou" }))
        expect(notice.getAllByRole("listitem").map((row) => row.textContent)).toEqual(["O grupo está em outra cena.", "Resta menos tempo do que ele pede."])
        expect(screen.queryByRole("button", { name: "Incorporar" })).toBeNull()
        expect(screen.getByRole("button", { name: "Editar" })).toBeTruthy()
        click("Conferi, ainda vale")
        expect((await notice.findByRole("alert")).textContent).toBe("Fora do ar.")
        http.post.mockImplementation(async () => {
            items = [option(0, "O acordo", 25, {}, { revision: 2 })]
            return ok(items[0])
        })
        click("Conferi, ainda vale")
        expect(await screen.findByRole("button", { name: "Incorporar" })).toBeTruthy()
        expect(http.post.mock.calls.at(-1)).toEqual([`${url}/${uuid(20)}/revalidate`, {}, { headers: { "If-Match": "1" } }])
        expect(asked).toEqual([])
    })

    it("refazer pede outra vez com o tempo que ainda resta, o mesmo relato e as opções que ele troca", async () => {
        items = [option(0, "O acordo", 25, { stale: ["scene"], left: 18 })]
        show()
        await screen.findByRole("group", { name: "A partida mudou" })
        click("Refazer com o que mudou")
        expect(asked[0]!.time).toEqual({ requestId: expect.any(String), action: "end", minutes: 18, told: "Fizeram as pazes", place: { sessionId: SESSION, sceneId: SCENE }, replaces: REQUEST })
        expect(asked[0]!.time!.requestId).not.toBe(REQUEST)
        // As antigas continuam na cena até as novas ficarem prontas.
        expect(screen.getByRole("region", { name: "Opções: Encerrar a sessão" })).toBeTruthy()
    })

    it("com a partida encerrada, fica só para consulta", async () => {
        items = [option(0, "O acordo", 25, { stale: ["ended"], canRevalidate: false })]
        show()
        const notice = within(await screen.findByRole("group", { name: "A partida mudou" }))
        expect(notice.getByText("Só para consulta")).toBeTruthy()
        expect(notice.queryByRole("button")).toBeNull()
        expect(screen.queryByRole("button", { name: "Incorporar" })).toBeNull()
        expect(screen.getByRole("button", { name: "Descartar" })).toBeTruthy()
    })

    it("o que só mudou em volta avisa sem travar", async () => {
        items = [option(0, "O acordo", 25, { notices: ["notes"] })]
        show()
        expect(await screen.findByText(/Há anotações novas na partida\. Confira se ainda serve\./)).toBeTruthy()
        expect(screen.getByRole("button", { name: "Incorporar" })).toBeTruthy()
    })
})
