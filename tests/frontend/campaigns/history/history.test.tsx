/** @vitest-environment happy-dom */
import { createRef, useLayoutEffect, useMemo, useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import { useCampaignRealtime } from "@/features/campaigns/hooks/useCampaignRealtime"
import { renderWithQueryClient } from "../../test-utils"
import type { HistoryChoicesDto, HistoryDto, HistoryItemDto, HistoryRunDto } from "@/features/campaigns/history/dto"
import type { HistoryCommand } from "@/features/campaigns/history/schema"
import { EMPTY_CONTENT, type HistoryContent, type HistorySource } from "@/features/campaigns/history/types"
import { sessionPlaces } from "@/features/campaigns/history/view"
import type { Campaign } from "@/features/campaigns/types"
import { parsePreparation, preparationQuery, type PreparationLocation } from "@/features/campaigns/world/links"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
const bind = vi.hoisted(() => vi.fn())
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => true, acquireChannel: () => ({ bind, unbind: vi.fn() }), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))

const { HistoryView } = await import("@/features/campaigns/components/preparation/history/HistoryView")
const { PreparationNavigationProvider } = await import("@/features/campaigns/components/preparation/preparation-navigation")
const { PreparationCloseGuard } = await import("@/features/campaigns/components/table/PreparationWindow")

const ok = <T,>(data: T) => ({ data: { success: true, data } })
const failure = (status: number, error: string, code?: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error, code } } })
const E = (n: number) => n.toString(16).padStart(24, "0")
const U = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`
const [NIGHT, LATE, FALL, DUKE, VARN, CLASH, POINT, NEXT] = [U(1), U(2), U(3), U(4), U(5), U(6), U(7), U(8)]
const [OLD, BOOK, NOTE, WIKI, NODE] = [U(90), U(91), E(7), E(5), U(50)]

const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign

const from = (quote: string): HistorySource => ({ kind: "material", materialId: OLD, version: 2, part: 3, quote })
const item = (id: string, kind: HistoryItemDto["kind"], title: string, content: Partial<HistoryContent> = {}, over: Partial<HistoryItemDto> = {}): HistoryItemDto => ({
    id, kind, status: "pending", certainty: "confirmed", machine: { ...EMPTY_CONTENT, title, ...content }, edit: null, sources: [from(`trecho de ${title}`)], target: kind === "entity" || kind === "event" ? "new" : null, options: [], chosen: false, choice: null, alerts: [], update: null, applied: null, revision: 1, ...over,
})
const run = (over: Partial<HistoryRunDto> = {}): HistoryRunDto => ({
    revision: 4, mode: "build", state: "ready", failure: null, config: { materials: [OLD], journal: false, plays: [], analyses: [], notes: [] }, progress: { stage: "relate", done: 1, total: 1 }, gaps: [], missing: 0, trimmed: 0, outdated: 0, cost: { usd: 0.4, calls: 6 }, round: { usd: 0.1, calls: 2, stages: { read: { usd: 0.1, calls: 2 } } }, finishedAt: "2026-12-20T12:00:00Z", ...over,
})
const choices: HistoryChoicesDto = {
    materials: [
        { id: OLD, title: "Resumos antigos", role: "history", pages: 4, ready: true },
        { id: BOOK, title: "Livro das Brumas", role: "book", pages: 90, ready: true },
        { id: U(92), title: "Áudio", role: "history", pages: 0, ready: false },
    ],
    journal: 3,
    plays: [{ id: U(70), title: "A chegada", startedAt: Date.UTC(2024, 2, 12, 15), when: { precision: "approximate", text: "outono de 2024" }, analysed: true }],
    analyses: [],
    notes: [{ id: NOTE, title: "Minhas notas", excerpt: "O duque mente", mine: true }],
}

let server: HistoryDto
let location: PreparationLocation
let rejects: Error[]
let approval: { applied: string[]; left: { id: string; reason: string }[] } | null
const sent = (path: string) => http.post.mock.calls.filter(([url]) => url === `/campaigns/c1/history/${path}`).map(([, body, config]) => ({ body: body as Record<string, unknown>, headers: (config as { headers?: Record<string, string> } | undefined)?.headers }))
const patch = (id: string, over: Partial<HistoryItemDto>) => {
    server = { ...server, items: server.items.map((row) => (row.id === id ? { ...row, ...over, revision: row.revision + 1 } : row)) }
}
const order = () => {
    server = { ...server, sessions: sessionPlaces(server.items, Date.UTC(2026, 11, 24)) }
}

beforeEach(() => {
    vi.clearAllMocks()
    rejects = []
    approval = null
    server = {
        campaignId: "c1", canEdit: true, ai: { available: true, reason: null }, run: run(), sessions: [],
        items: [
            item(NIGHT, "session", "A chegada", { text: "Chegaram a Ravena.", when: { precision: "approximate", text: "verão de 2024" }, at: Date.UTC(2024, 0, 15), order: 0 }, { certainty: "inferred" }),
            item(LATE, "session", "O resgate", { when: { precision: "unknown", text: "" }, order: 1 }, { certainty: "inferred" }),
            item(FALL, "event", "A queda da ponte", { text: "A ponte caiu.", session: NIGHT, involved: [DUKE], node: NODE }, { target: `entry:${WIKI}` }),
            item(DUKE, "entity", "Duque Varn", { text: "Governa Ravena.", entity: "npc" }),
            item(VARN, "entity", "O Corvo", { text: "Um mascarado.", entity: "npc", reason: "A IA acha que é o duque." }, { target: null, options: [`item:${DUKE}`] }),
            item(CLASH, "contradiction", "Quem derrubou a ponte", { sides: [{ item: null, text: "Foi o duque.", sources: [from("o duque derrubou")] }, { item: null, text: "Foi a chuva.", sources: [from("a chuva levou")] }] }, { certainty: "inferred" }),
            item(POINT, "point", "Ravena, depois da queda", { text: "O grupo descansa.", loose: ["Quem é o Corvo?"], node: NODE }, { certainty: "inferred" }),
        ],
        records: [{ id: `entry:${WIKI}`, kind: "event", title: "A queda da ponte", excerpt: "", entry: { id: WIKI, revision: 9, body: "Algo caiu.", visibility: "party" } }],
        plan: { revision: 3, current: null, nodes: [{ id: NODE, kind: "event", title: "A ponte", summary: "", depth: 1, entryId: null }] },
        state: { revision: 2, situation: "Rascunho antigo.", pendingDecision: "" },
        sources: { titles: { [`material:${OLD}`]: "Resumos antigos" }, labels: { [`${OLD}:2:3`]: "Página 3" } },
    }
    order()
    http.get.mockImplementation(async (url: string) => {
        if (url === "/campaigns/c1/history") return ok(server)
        if (url === "/campaigns/c1/history/sources") return ok(choices)
        return ok([])
    })
    http.post.mockImplementation(async (url: string, body: never) => {
        if (url.endsWith("/estimate")) return ok({ calls: 5, usd: 0.25 })
        const error = rejects.shift()
        if (error) throw error
        if (url.endsWith("/commands")) {
            const command = body as HistoryCommand
            if (command.type === "choose") patch(command.item.id, { choice: command.choice, status: "approved" })
            if (command.type === "target") patch(command.item.id, { target: command.target, chosen: true })
            if (command.type === "edit") patch(command.item.id, { edit: { ...(command.changes.title ? { title: command.changes.title } : {}), ...(command.changes.text !== undefined ? { text: command.changes.text } : {}) } })
            if (command.type === "status") for (const row of command.items) patch(row.id, { status: command.status })
        }
        if (url.endsWith("/start")) server = { ...server, run: run({ state: "running", progress: { stage: "read", done: 1, total: 5 } }) }
        if (url.endsWith("/approve")) {
            const input = body as { items: { id: string }[]; uncertain: boolean }
            const result = approval ?? { applied: input.items.map((row) => row.id), left: [] }
            for (const id of result.applied) patch(id, { status: "approved", applied: { at: 1, batch: U(99), uncertain: input.uncertain } })
            return ok({ result, history: server })
        }
        if (url.endsWith("/withdraw")) {
            for (const row of server.items) if (row.applied) patch(row.id, { status: "pending", applied: null })
            return ok({ result: { withdrawn: [NIGHT], kept: [{ id: FALL, title: "A queda da ponte", reason: "O texto foi editado depois no diário e ficou como está.", whole: false }] }, history: server })
        }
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
            <PreparationNavigationProvider value={navigation}>
                <HistoryView campaign={as} navigation={navigation} active />
            </PreparationNavigationProvider>
        </PreparationCloseGuard.Provider>
    )
}
const show = (start = "area=historico", as = campaign) => renderWithQueryClient(<Screen start={start} as={as} />)
const review = async () => within(await screen.findByTestId("history-review"))
const panel = async () => within(await screen.findByTestId("history-panel"))
const dialog = async () => within(await screen.findByRole("alertdialog"))
const click = (scope: Pick<typeof screen, "getByRole">, name: string | RegExp) => fireEvent.click(scope.getByRole("button", { name }))

describe("escolher as fontes", () => {
    beforeEach(() => {
        server = { ...server, run: null, items: [], sessions: [] }
    })

    it("descarta o primeiro GET de fontes do Histórico se uma nota foi revogada em trânsito", async () => {
        function LiveSetup() {
            useCampaignRealtime("u-ana", "c1")
            return <Screen start="area=historico" as={campaign} />
        }
        const first = Promise.withResolvers<void>()
        let reads = 0
        http.get.mockImplementation(async (url: string) => {
            if (!url.endsWith("/sources")) return ok(server)
            if (++reads === 1) {
                await first.promise
                return ok(choices)
            }
            return ok({ ...choices, notes: [] })
        })
        renderWithQueryClient(<LiveSetup />)
        await waitFor(() => expect(reads).toBe(1))
        act(() => {
            for (const [event, notify] of bind.mock.calls) if (event === CAMPAIGN_EVENTS.journal) notify({ campaignId: "c1", noteRevoked: true })
        })
        await act(async () => first.resolve())
        await screen.findByRole("checkbox", { name: "Resumos antigos" })
        expect(reads).toBe(2)
        expect(screen.queryByText(/Minhas notas|O duque mente/)).toBeNull()
    })

    it("já vem com o que conta o passado; livro e notas são escolha do mestre, e o custo aparece antes de começar", async () => {
        show()
        const setup = within(await screen.findByTestId("history-setup"))
        const box = (name: string) => setup.getByRole("checkbox", { name }) as HTMLInputElement
        await setup.findByRole("checkbox", { name: "Resumos antigos" })
        expect([box("Resumos antigos").checked, box("Entradas do diário").checked, box("A chegada").checked]).toEqual([true, true, true])
        expect([box("Livro das Brumas").checked, box("Minhas notas").checked]).toEqual([false, false])
        expect(box("Áudio").disabled).toBe(true)
        expect(setup.getByText(/por volta de outono de 2024/)).toBeTruthy()
        fireEvent.click(box("Minhas notas"))
        click(setup, "Reconstruir o histórico")
        const ask = await dialog()
        await ask.findByText(/Cerca de 5 pedidos à IA\. Custo estimado/)
        expect(sent("start")).toHaveLength(0)
        click(ask, "Começar")
        expect(await screen.findByTestId("history-progress")).toBeTruthy()
        expect(sent("start")[0]!.body).toEqual({ materials: [OLD], journal: true, plays: [U(70)], analyses: [], notes: [NOTE] })
        expect(screen.getByRole("status").textContent).toContain("2 de 5")
    })

    it("sem fonte escolhida ou sem a IA, não começa", async () => {
        server = { ...server, ai: { available: false, reason: "O Estruturador está desligado." } }
        show()
        expect(await screen.findByText("O Estruturador está desligado.")).toBeTruthy()
        expect((screen.getByRole("button", { name: "Reconstruir o histórico" }) as HTMLButtonElement).disabled).toBe(true)
    })
})

describe("andamento", () => {
    it("falha guarda o que ficou pronto; lacunas ficam à vista", async () => {
        server = { ...server, run: run({ state: "failed", failure: "O serviço de IA falhou.", gaps: [{ materialId: OLD, title: "Resumos antigos", parts: 2 }], missing: 1 }) }
        show()
        expect((await screen.findByRole("alert")).textContent).toContain("O serviço de IA falhou.")
        expect(screen.getByText(/Resumos antigos \(2 partes\)/)).toBeTruthy()
        click(screen, "Tentar de novo")
        await waitFor(() => expect(sent("retry")[0]!.headers).toEqual({ "If-Match": "4" }))
    })

    it("falha de carga permite tentar de novo", async () => {
        http.get.mockRejectedValueOnce(failure(500, "falhou"))
        show()
        fireEvent.click(await screen.findByRole("button", { name: /Tentar/ }))
        expect(await review()).toBeTruthy()
    })
})

describe("revisão", () => {
    it("abre nas decisões; uma contradição mostra os dois lados com as fontes e guarda a resposta", async () => {
        show()
        const tab = await review()
        expect(tab.getByRole("radio", { name: "Decisões (2)" }).getAttribute("aria-checked")).toBe("true")
        const side = within(tab.getByRole("region", { name: "Lado 2" }))
        expect(side.getByText("Foi a chuva.")).toBeTruthy()
        expect(side.getByText("a chuva levou")).toBeTruthy()
        click(tab, "Vale o segundo")
        await waitFor(() => expect(sent("commands")[0]!.body).toEqual({ type: "choose", item: { id: CLASH, revision: 1 }, choice: "b" }))
        expect(await tab.findByRole("radio", { name: "Decisões (1)" })).toBeTruthy()
    })

    it("um apelido que a IA afirma é pergunta, nunca decisão", async () => {
        show()
        const tab = await review()
        const who = within(tab.getByRole("radiogroup", { name: "Quem ou o que é" }))
        expect(who.getAllByRole("radio").map((row) => row.getAttribute("aria-checked"))).toEqual(["false", "false"])
        fireEvent.click(who.getByRole("radio", { name: /Duque Varn/ }))
        await waitFor(() => expect(sent("commands")[0]!.body).toEqual({ type: "target", item: { id: VARN, revision: 1 }, target: `item:${DUKE}` }))
    })

    it("a data incerta nunca parece certa, e a ordem muda pelos botões", async () => {
        show("area=historico&aba=sessoes")
        const tab = await review()
        const rows = within(tab.getByRole("list", { name: "Sessões em ordem" }))
        expect(rows.getByText(/^1ª · por volta de verão de 2024$/)).toBeTruthy()
        expect(rows.getByText(/^2ª · data desconhecida$/)).toBeTruthy()
        expect(rows.queryByText(/\d{2}\/\d{2}\/\d{4}/)).toBeNull()
        fireEvent.click(rows.getAllByRole("button", { name: "Mover para antes" })[1]!)
        await waitFor(() => expect(sent("commands")[0]!.body).toEqual({ type: "move", item: { id: LATE, revision: 1 }, after: null }))
    })

    it("cada trecho diz de onde veio, e a volta do material cai no histórico", async () => {
        show(`area=historico&aba=sessoes&proposta=${NIGHT}`)
        const box = await panel()
        expect(box.getByText("trecho de A chegada")).toBeTruthy()
        expect(box.getByText("· Página 3")).toBeTruthy()
        click(box, "Abrir a fonte")
        expect(location).toMatchObject({ area: "materiais", material: OLD, version: 2, fromHistory: true })
        const back = parsePreparation(new URLSearchParams(preparationQuery(location)))
        expect(back).toMatchObject({ fromHistory: true, history: "sessoes", proposal: NIGHT, section: null })
    })

    it("oculta a proposta derivada de nota sem perder o resumo que o mestre está editando", async () => {
        function LiveHistory() {
            useCampaignRealtime("u-ana", "c1")
            return <Screen start={`area=historico&aba=sessoes&proposta=${NIGHT}`} as={campaign} />
        }
        patch(LATE, { sources: [{ kind: "note", id: NOTE, quote: "O resgate" }] })
        server.sources.titles[`note:${NOTE}`] = "Nota compartilhada"
        renderWithQueryClient(<LiveHistory />)
        const box = await panel()
        click(box, "Editar")
        fireEvent.change(box.getByRole("textbox", { name: "Resumo" }), { target: { value: "Chegaram à noite." } })
        expect(screen.getAllByText("O resgate").length).toBeGreaterThan(0)
        const next = Promise.withResolvers<void>()
        http.get.mockImplementation(async () => {
            await next.promise
            return ok({ ...server, sources: { titles: {}, labels: {} }, items: server.items.filter(row => row.id !== LATE) })
        })
        act(() => {
            for (const [event, notify] of bind.mock.calls) if (event === CAMPAIGN_EVENTS.journal) notify({ campaignId: "c1", noteRevoked: true })
        })
        await waitFor(() => expect(screen.queryByText("O resgate")).toBeNull())
        expect(screen.getByRole("textbox", { name: "Resumo" })).toHaveValue("Chegaram à noite.")
        next.resolve()
        await waitFor(() => expect(screen.queryAllByText("Conferindo fontes…")).toHaveLength(0))
        expect(screen.getByRole("textbox", { name: "Resumo" })).toHaveValue("Chegaram à noite.")
    })

    it("editar salva só o que mudou; se o item mudou por outra janela, avisa antes", async () => {
        show(`area=historico&proposta=${NIGHT}`)
        const box = await panel()
        click(box, "Editar")
        fireEvent.change(box.getByRole("textbox", { name: "Resumo" }), { target: { value: "Chegaram à noite." } })
        rejects = [failure(409, "Mudou em outra janela.", "REVISION_CONFLICT")]
        patch(NIGHT, {})
        click(box, "Salvar")
        await waitFor(() => expect(box.getAllByRole("alert").length).toBeGreaterThan(0))
        expect((box.getByRole("textbox", { name: "Resumo" }) as HTMLTextAreaElement).value).toBe("Chegaram à noite.")
        click(box, "Salvar")
        await waitFor(() => expect(box.getByRole("alert", { name: "" }).textContent).toMatch(/mudou/))
        click(box, "Salvar")
        await waitFor(() => expect(box.queryByRole("textbox", { name: "Resumo" })).toBeNull())
        expect(sent("commands").at(-1)!.body).toEqual({ type: "edit", item: { id: NIGHT, revision: 2 }, changes: { text: "Chegaram à noite." } })
    })

    it("texto não salvo segura o fechamento da janela", async () => {
        show(`area=historico&proposta=${NIGHT}`)
        click(await panel(), "Editar")
        const close = vi.fn()
        await waitFor(() => expect(guard.current).toBeTruthy())
        guard.current!(close)
        click(await dialog(), "Descartar e fechar")
        expect(close).toHaveBeenCalledOnce()
    })
})

describe("aprovar", () => {
    it("conta o que vai junto, o que muda no plano e quem já lê; o texto só aparece aos jogadores se o mestre marcar", async () => {
        show(`area=historico&proposta=${FALL}`)
        click(await panel(), "Aprovar")
        const ask = await dialog()
        expect(within(ask.getByRole("region", { name: "Vai junto, porque os escolhidos dependem" })).getAllByRole("listitem").map((row) => row.textContent)).toEqual(["Sessão: A chegada", "Quem é quem: Duque Varn"])
        expect(ask.getByText(/“A ponte” fica marcado como acontecido/)).toBeTruthy()
        const share = ask.getByRole("checkbox", { name: "Mostrar aos jogadores em A queda da ponte" }) as HTMLInputElement
        expect(share.checked).toBe(false)
        fireEvent.click(share)
        click(ask, "Aprovar")
        await waitFor(() => expect(toast.success).toHaveBeenCalled())
        const [{ body, headers }] = sent("approve") as [ReturnType<typeof sent>[number]]
        expect(body).toEqual({ items: [{ id: FALL, revision: 1 }], uncertain: false, share: [WIKI], seen: { entries: { [WIKI]: 9 }, plan: 3, state: 2 }, batch: false })
        expect(headers!["X-Operation"]).toMatch(/^[0-9a-f-]{36}$/)
    })

    it("como incerto, nada é marcado como acontecido", async () => {
        show(`area=historico&proposta=${FALL}`)
        click(await panel(), "Aprovar")
        const ask = await dialog()
        fireEvent.click(ask.getByRole("checkbox", { name: "Aprovar como incerto" }))
        expect(ask.queryByText(/fica marcado como acontecido/)).toBeNull()
        click(ask, "Aprovar")
        await waitFor(() => expect(sent("approve")[0]!.body).toMatchObject({ uncertain: true, share: [] }))
    })

    it("de uma vez entra só o que está claro, e o que ficou de fora é contado", async () => {
        approval = { applied: [NIGHT], left: [{ id: FALL, reason: "A entrada mudou em outra janela." }] }
        show("area=historico&aba=sessoes")
        await review()
        click(screen, "Aprovar o que está claro (4)")
        click(await dialog(), "Aprovar")
        await waitFor(() => expect((sent("approve")[0]!.body.items as { id: string }[]).map((row) => row.id)).toEqual([NIGHT, LATE, DUKE, FALL]))
        expect(sent("approve")[0]!.body.batch).toBe(true)
        expect(await screen.findByText(/Acontecimento: A queda da ponte\. A entrada mudou em outra janela\./)).toBeTruthy()
    })

    it("quem ainda está em dúvida não pode ser aprovado", async () => {
        show(`area=historico&proposta=${VARN}`)
        expect(((await panel()).getByRole("button", { name: "Aprovar" }) as HTMLButtonElement).disabled).toBe(true)
    })

    it("confirmar o ponto atual mostra o que sai do rascunho e libera a próxima preparação", async () => {
        show("area=historico&aba=ponto")
        const tab = await review()
        const suggest = () => tab.getByRole("button", { name: "Sugerir a próxima preparação" }) as HTMLButtonElement
        expect(suggest().disabled).toBe(true)
        click(tab, "Ravena, depois da queda")
        click(await panel(), "Confirmar")
        const ask = await dialog()
        expect(ask.getByText("Rascunho antigo.")).toBeTruthy()
        expect(ask.getByText("O ponto atual do plano passa para “A ponte”")).toBeTruthy()
        click(ask, "Aprovar")
        await waitFor(() => expect(toast.success).toHaveBeenCalled())
        click(await panel(), "Fechar detalhes")
        await waitFor(() => expect(suggest().disabled).toBe(false))
        fireEvent.click(suggest())
        await waitFor(() => expect(sent("future")).toHaveLength(1))
    })

    it("a sugestão mostra capítulos e a sessão, e avisa que não é fato", async () => {
        server = { ...server, items: [...server.items, item(NEXT, "next", "A torre", { reason: "Sugestão da IA.", chapters: [{ title: "O norte", text: "A estrada." }], next: { title: "A torre", text: "Subir." } }, { sources: [], certainty: "inferred" })] }
        show(`area=historico&proposta=${NEXT}`)
        const box = await panel()
        expect(box.getByText("O norte")).toBeTruthy()
        expect(box.getByText(/não um fato da campanha/)).toBeTruthy()
        click(box, "Aprovar")
        expect((await dialog()).getByText(/marcados como sugeridos/)).toBeTruthy()
    })
})

describe("o que não pode ser aprovado agora", () => {
    it("o lado que perdeu uma contradição leva à pergunta, em vez de voltar", async () => {
        server = { ...server, items: server.items.map((row) => (row.id === CLASH ? { ...row, status: "approved", choice: "a", machine: { ...row.machine, sides: [{ ...row.machine.sides![0], item: FALL }, { ...row.machine.sides![1], item: DUKE }] } } : row.id === DUKE ? { ...row, status: "rejected" } : row)) }
        show(`area=historico&proposta=${DUKE}`)
        const box = await panel()
        expect(box.queryByRole("button", { name: "Trazer de volta" })).toBeNull()
        click(box, "Ver “Quem derrubou a ponte”")
        expect(location.proposal).toBe(CLASH)
    })

    it("com trechos de sessões diferentes, pede a sessão antes de liberar a aprovação", async () => {
        patch(FALL, { alerts: ["session"], machine: { ...EMPTY_CONTENT, title: "A queda da ponte", text: "A ponte caiu." } })
        show(`area=historico&proposta=${FALL}`)
        const box = await panel()
        expect((box.getByRole("button", { name: "Aprovar" }) as HTMLButtonElement).disabled).toBe(true)
        expect(box.getByText(/diga em qual sessão isto aconteceu, ou deixe sem sessão/)).toBeTruthy()
        click(box, "Editar")
        expect(box.getByRole("combobox", { name: "Sessão em que aconteceu" }).textContent).toContain("Escolha")
    })

    it("se a sessão escolhida saiu da proposta, a das fontes é só sugestão, e escolhê-la conta como resposta", async () => {
        patch(FALL, { alerts: ["lost-session"] })
        show(`area=historico&proposta=${FALL}`)
        const box = await panel()
        expect((box.getByRole("button", { name: "Aprovar" }) as HTMLButtonElement).disabled).toBe(true)
        expect(box.getByText(/A sessão que você tinha escolhido saiu da proposta/)).toBeTruthy()
        expect(box.getByText(/Falta escolher\. Sugestão:/)).toBeTruthy()
        click(box, "Editar")
        const field = box.getByRole("combobox", { name: "Sessão em que aconteceu" })
        expect(field.textContent).toContain("Escolha")
        fireEvent.click(field)
        fireEvent.click(await screen.findByRole("option", { name: /A chegada/ }))
        click(box, "Salvar")
        await waitFor(() => expect(sent("commands")[0]!.body).toMatchObject({ type: "edit", changes: { session: NIGHT } }))
    })

    it("o que veio de uma nota indisponível diz o motivo e só pode ser rejeitado", async () => {
        patch(FALL, { alerts: ["hidden"], sources: [], machine: { ...EMPTY_CONTENT, title: "Nota indisponível" } })
        show(`area=historico&proposta=${FALL}`)
        const box = await panel()
        expect(box.getByText(/veio de uma nota que não está mais disponível/)).toBeTruthy()
        for (const name of ["Aprovar", "Editar"]) expect(box.queryByRole("button", { name })).toBeNull()
        expect(box.getByRole("button", { name: "Rejeitar" })).toBeTruthy()
    })
})

describe("desfazer e atualizar", () => {
    it("desfaz a importação inteira e conta o que ficou", async () => {
        for (const id of [NIGHT, FALL]) patch(id, { status: "approved", applied: { at: Date.UTC(2026, 11, 20), batch: U(99), uncertain: false } })
        show("area=historico&aba=sessoes")
        await review()
        click(screen, "Importações")
        click(within(await screen.findByRole("dialog")), "Desfazer")
        const ask = await dialog()
        expect(ask.getByText("Sessão: A chegada")).toBeTruthy()
        click(ask, "Desfazer")
        await waitFor(() => expect(sent("withdraw")[0]!.body).toEqual({ batch: U(99) }))
        expect(await screen.findByText(/A queda da ponte: O texto foi editado depois no diário/)).toBeTruthy()
    })

    it("fonte alterada mostra o aprovado ao lado do novo, e o mestre pode manter o dele", async () => {
        patch(NIGHT, { status: "approved", applied: { at: 1, batch: U(99), uncertain: false }, update: { machine: { ...server.items[0]!.machine, text: "Chegaram de barco." }, sources: [from("de barco")] } })
        show(`area=historico&proposta=${NIGHT}`)
        const update = within((await panel()).getByRole("region", { name: "Atualização sugerida" }))
        expect(within(update.getByRole("region", { name: "Aprovado" })).getByText("Chegaram a Ravena.")).toBeTruthy()
        expect(within(update.getByRole("region", { name: "Nas fontes agora" })).getByText("Chegaram de barco.")).toBeTruthy()
        click(update, "Manter o aprovado")
        await waitFor(() => expect(sent("commands")[0]!.body).toMatchObject({ type: "dismiss" }))
    })
})

it("campanha arquivada: só leitura", async () => {
    server = { ...server, canEdit: false }
    show("area=historico&aba=sessoes", { ...campaign, status: "archived" })
    const tab = await review()
    expect(screen.getByText(/disponível só para consulta/)).toBeTruthy()
    for (const name of [/Aprovar/, /Mover/, "Atualizar"]) expect(screen.queryByRole("button", { name })).toBeNull()
    click(tab, "A chegada")
    expect((await panel()).queryByRole("button", { name: "Editar" })).toBeNull()
})
