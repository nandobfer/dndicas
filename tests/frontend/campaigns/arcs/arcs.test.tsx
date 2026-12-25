/** @vitest-environment happy-dom */
import { useLayoutEffect, useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { PreparationVisitContext } from "@/features/campaigns/hooks/usePreparationTelemetry"
import { visiting } from "../../telemetry/visit"
import { CALENDAR_PRESETS } from "@/features/campaigns/arcs/calendar"
import { elapsed, walk } from "@/features/campaigns/arcs/clocks"
import type { ArcsDto } from "@/features/campaigns/arcs/dto"
import { propose } from "@/features/campaigns/arcs/propose"
import type { Clock, StoryInput, StoryMove, TimeSpan } from "@/features/campaigns/arcs/types"
import { readArcs, readClocks } from "@/features/campaigns/arcs/view"
import { ArcsSummary } from "@/features/campaigns/components/preparation/arcs/ArcsSummary"
import { ArcsView } from "@/features/campaigns/components/preparation/arcs/ArcsView"
import type { PreparationNavigation } from "@/features/campaigns/components/preparation/preparation-navigation"
import { useMarkedPlace } from "@/features/campaigns/hooks/useMarkedPlace"
import type { PlanArc } from "@/features/campaigns/plan/schema"
import type { Campaign } from "@/features/campaigns/types"
import { PREPARATION_START, type PreparationLocation } from "@/features/campaigns/world/links"
import { P, plan } from "../../../backend/campaigns/plan/build"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), request: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/campanhas" }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))

const DAY = 24
const FACT = "a".repeat(24)
const campaign = { id: "c1", status: "active", me: { role: "owner" }, members: [] } as unknown as Campaign
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const barao: PlanArc = { id: P("barao"), title: "A vingança do barão", color: "#aa3355", summary: "", kind: "npc", motivation: "Recuperar o trono.", stakes: "Ele toma a cidade.", steps: [{ id: P("marco"), title: "Reunir o exército", conditions: "", nodeId: null, entryId: null }] }
const clock = (over: Partial<Clock> = {}): Clock => ({ id: P("ritual"), arcId: P("barao"), title: "O ritual", note: "", segments: 4, effect: "O portal se abre.", deadline: null, triggers: [{ id: P("tempo"), kind: "time", every: 2 * DAY, step: 1, since: 0, at: 0 }], revision: 2, createdAt: 0, ...over })
const span = (hours: number | null, over: Partial<TimeSpan> = {}): TimeSpan => ({ id: P("viagem"), kind: "travel", title: "Viagem ao norte", hours, certainty: hours === null ? "unknown" : "exact", note: "", playId: null, playedAt: null, entryId: null, routeId: null, order: 1, revision: 5, updatedAt: 0, ...over })

/** A resposta de `/arcs` com as regras de verdade por trás. */
function area(over: Partial<StoryInput> = {}, extra: Partial<ArcsDto> = {}): ArcsDto {
    const story: StoryInput = { clocks: [], spans: [], dates: [], moves: [], facts: new Map(), plays: [], readings: { triggers: [], times: [], unmatched: [] }, ...over }
    return {
        campaignId: "c1",
        canEdit: true,
        planRevision: 1,
        calendar: { value: null, revision: 0 },
        now: elapsed(story.spans),
        arcs: readArcs({ ...plan(), arcs: [barao] }, story),
        clocks: readClocks(story),
        spans: walk(story.spans).map(({ span: row, from, to }) => ({ ...row, from, to })),
        dates: [...story.dates],
        proposals: propose(story).map((row) => ({ ...row, version: JSON.stringify([row.key, row.delta, row.from]) })),
        moves: [...story.moves],
        entries: [...story.facts.values()].map(({ id, title }) => ({ id, title, kind: "event" as const, status: null, portraitUrl: null })),
        nodes: [],
        plays: story.plays.map((play) => ({ ...play })),
        routes: [],
        ideas: [],
        run: { state: "idle", revision: 3, auto: true, failure: null, progress: null, finishedAt: null, pending: false, available: true, cost: { usd: 0, calls: 0 } },
        ...extra,
    }
}
let dto: ArcsDto
beforeEach(() => {
    vi.clearAllMocks()
    dto = area()
    http.get.mockImplementation(async (url: string) => (url.endsWith("/arcs") ? ok(dto) : ok({ ...plan(), arcs: [barao], campaignId: "c1", revision: 1, originalVersion: null, issues: [], canEdit: true })))
    http.request.mockImplementation(async () => ok(dto))
})

let place: PreparationLocation
let client: QueryClient
function Host({ start, status = "active" }: { start: Partial<PreparationLocation>; status?: Campaign["status"] }) {
    const [location, setLocation] = useState<PreparationLocation>({ ...PREPARATION_START, area: "arcos-e-tempo", ...start })
    const queries = useQueryClient()
    useMarkedPlace(location.mark)
    useLayoutEffect(() => {
        place = location
        client = queries
    })
    const navigation = { location, go: (next: Partial<PreparationLocation>) => setLocation((now) => ({ ...now, ...next })) } as unknown as PreparationNavigation
    return <ArcsView campaign={{ ...campaign, status }} navigation={navigation} active />
}
const open = (start: Partial<PreparationLocation> = {}, status?: Campaign["status"]) => renderWithQueryClient(<Host start={start} status={status} />)
const sent = () => http.request.mock.calls.map(([request]) => request)
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }))

describe("destaque do que outra tela pediu para abrir", () => {
    it("mostra o relógio, o tempo e a data certos entre os outros, mesmo que cheguem depois", async () => {
        dto = area({ clocks: [clock(), clock({ id: P("cerco"), title: "O cerco" })], spans: [span(DAY), span(DAY, { id: P("descanso"), title: "Descanso", order: 2 })], dates: [{ id: P("baile"), title: "O baile", start: 3 * DAY, end: null, certainty: "exact", note: "", entryId: null, nodeId: null, revision: 1 }] })
        for (const [arcs, mark, text] of [["relogios", `clock:${P("cerco")}`, "O cerco"], ["calendario", `span:${P("descanso")}`, "Descanso"], ["calendario", `date:${P("baile")}`, "O baile"], ["calendario", "span:now", "Data atual da história"]] as const) {
            const { unmount } = open({ arcs, mark })
            const marked = await waitFor(() => document.querySelector<HTMLElement>("[data-marked]") ?? Promise.reject(new Error("sem destaque")))
            expect(marked.textContent).toContain(text)
            expect(document.activeElement).toBe(marked)
            expect(document.querySelectorAll("[data-marked]")).toHaveLength(1)
            unmount()
        }
    })
})

describe("arcos", () => {
    it("lista os arcos e abre a intenção de um deles", async () => {
        dto = area({ clocks: [clock()] })
        open()
        fireEvent.click(await screen.findByTestId("arc-card"))
        const detail = screen.getByRole("article", { name: "A vingança do barão" })
        expect(detail.textContent).toContain("Recuperar o trono.")
        expect(detail.textContent).toContain("Ele toma a cidade.")
        expect(within(detail).getByRole("img", { name: "0 de 4 segmentos" })).toBeTruthy()
        click("Todos os arcos")
        expect(screen.getByRole("list", { name: "Arcos" })).toBeTruthy()
    })

    it("um marco só é alcançado com algo que aconteceu", async () => {
        open({ arc: P("barao") })
        fireEvent.click(await screen.findByRole("button", { name: "Marcar" }))
        const dialog = await screen.findByRole("dialog")
        expect(dialog.textContent).toContain("Escolha o que aconteceu.")
        expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Marcar" }).disabled).toBe(true)
    })

    it("a sugestão da IA só entra no plano quando o mestre guarda", async () => {
        dto = area({}, { ideas: [{ arcId: P("barao"), items: [{ id: P("ideia"), text: "Um emissário procura o grupo." }] }] })
        http.post.mockImplementation(async () => ok({ ...plan(), arcs: [barao], campaignId: "c1", revision: 2, savedRevision: 2, originalVersion: null, issues: [], canEdit: true }))
        open({ arc: P("barao") })
        const keep = await screen.findByRole<HTMLButtonElement>("button", { name: "Guardar" })
        await waitFor(() => expect(keep.disabled).toBe(false))
        expect(http.post).not.toHaveBeenCalled()
        fireEvent.click(keep)
        await waitFor(() => expect(sent()).toContainEqual(expect.objectContaining({ url: "/campaigns/c1/arcs/idea-drop", data: { arcId: P("barao"), ideaId: P("ideia") } })))
        const [, { commands }] = http.post.mock.calls[0]!
        expect(commands).toEqual([{ type: "arc-update", arc: expect.objectContaining({ id: P("barao"), opportunities: [{ id: P("ideia"), text: "Um emissário procura o grupo." }] }) }])
    })
})

describe("revisar", () => {
    const four = () => area({ clocks: [clock()], spans: [span(4 * DAY)] })

    it("mostra a conta, o antes e o depois, e aceita em conjunto", async () => {
        dto = four()
        open({ arcs: "revisar" })
        const cards = await screen.findAllByTestId("arc-proposal")
        expect(cards).toHaveLength(2)
        expect(within(cards[0]!).getByRole("img", { name: "0 de 4 segmentos, vai para 1" })).toBeTruthy()
        expect(within(cards[1]!).getByRole("img", { name: "0 de 4 segmentos, vai para 1" })).toBeTruthy()
        for (const box of screen.getAllByRole("checkbox", { name: /Escolher/ })) fireEvent.click(box)
        expect(screen.getByText("2 propostas escolhidas")).toBeTruthy()
        expect(screen.getByRole("list", { name: "Resultado da escolha" }).textContent).toContain("O ritual: 0  2 de 4")
        click("Aceitar escolhidas")
        await waitFor(() => expect(sent()).toHaveLength(1))
        expect(sent()[0]).toMatchObject({ method: "post", url: "/campaigns/c1/arcs/review", data: { action: "accept", proposals: dto.proposals.map(({ key, version }) => ({ key, version })) } })
    })

    it("ajustar leva o avanço, a anotação e a entrada do diário", async () => {
        dto = area({ clocks: [clock()], spans: [span(2 * DAY)] })
        open({ arcs: "revisar" })
        fireEvent.click(await screen.findByRole("button", { name: "Ajustar e registrar" }))
        const dialog = await screen.findByRole("dialog")
        fireEvent.click(within(dialog).getByRole("checkbox", { name: /Registrar no diário/ }))
        fireEvent.change(within(dialog).getByLabelText("Título da entrada"), { target: { value: "As tochas acenderam" } })
        fireEvent.click(within(dialog).getByRole("button", { name: "Aceitar" }))
        await waitFor(() => expect(sent()).toHaveLength(1))
        expect(sent()[0].data).toEqual({ action: "edit", key: dto.proposals[0]!.key, version: dto.proposals[0]!.version, delta: 1, note: "", entry: { title: "As tochas acenderam", body: "" } })
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    })

    it("a proposta que muda com a janela aberta pede nova conferência, sem perder o texto", async () => {
        const at = (step: number) => area({ clocks: [clock({ triggers: [{ id: P("tempo"), kind: "time", every: 2 * DAY, step, since: 0, at: 0 }] })], spans: [span(2 * DAY)] })
        dto = at(1)
        open({ arcs: "revisar" })
        fireEvent.click(await screen.findByRole("button", { name: "Ajustar e registrar" }))
        const dialog = await screen.findByRole("dialog")
        fireEvent.change(within(dialog).getByLabelText("Anotação"), { target: { value: "Sacrifício" } })
        dto = at(2)
        await client.invalidateQueries()
        const notice = await within(dialog).findByRole("alert")
        expect(notice.textContent).toContain("O relógio vai de 0 para 2 de 4.")
        expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Aceitar" }).disabled).toBe(true)
        fireEvent.click(within(notice).getByRole("button", { name: "Conferi, continuar" }))
        fireEvent.click(within(dialog).getByRole("button", { name: "Aceitar" }))
        await waitFor(() => expect(sent()[0]?.data).toMatchObject({ action: "edit", version: dto.proposals[0]!.version, note: "Sacrifício" }))
    })

    it("a reconferência mostra a data nova quando o calendário muda", async () => {
        const calendar = CALENDAR_PRESETS[0]!.calendar
        const at = (day: number): ArcsDto => {
            const next = area({ clocks: [clock()], spans: [span(2 * DAY)] }, { calendar: { value: { ...calendar, start: { ...calendar.start, day } }, revision: day } })
            return { ...next, proposals: next.proposals.map((row) => ({ ...row, version: `dia-${day}` })) }
        }
        dto = at(1)
        open({ arcs: "revisar" })
        fireEvent.click(await screen.findByRole("button", { name: "Ajustar e registrar" }))
        const dialog = await screen.findByRole("dialog")
        dto = at(11)
        await client.invalidateQueries()
        expect((await within(dialog).findByRole("alert")).textContent).toContain("Data na história: 13 de Mês 1 de 1.")
    })

    it("falha ao aceitar mantém a proposta na tela", async () => {
        dto = area({ clocks: [clock()], spans: [span(2 * DAY)] })
        http.request.mockRejectedValue(new Error("rede"))
        open({ arcs: "revisar" })
        fireEvent.click(await screen.findByRole("button", { name: "Aceitar" }))
        await waitFor(() => expect(http.get.mock.calls.filter(([url]) => url.endsWith("/arcs")).length).toBeGreaterThan(1))
        expect(screen.getByTestId("arc-proposal")).toBeTruthy()
    })

    it("tempo desconhecido não move nada e pergunta quanto passou", async () => {
        dto = area({ clocks: [clock()], spans: [span(null)] })
        open({ arcs: "revisar" })
        const ask = await screen.findByRole("region", { name: "Tempo desconhecido: Viagem ao norte" })
        expect(screen.queryByTestId("arc-proposal")).toBeNull()
        expect(within(ask).getByRole<HTMLButtonElement>("button", { name: "Salvar" }).disabled).toBe(true)
        fireEvent.change(within(ask).getByLabelText("Tempo na história"), { target: { value: "4" } })
        fireEvent.click(within(ask).getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(sent()).toHaveLength(1))
        expect(sent()[0]).toMatchObject({ method: "put", url: `/campaigns/c1/arcs/spans/${P("viagem")}`, data: { hours: 4 * DAY, certainty: "exact" }, headers: { "If-Match": "5" } })
    })

    it("um avanço por fato mostra o trecho que o justifica", async () => {
        const facts = new Map([[FACT, { id: FACT, title: "O grupo ajudou os rivais", createdAt: 10, revision: 1 }]])
        dto = area({ clocks: [clock({ triggers: [{ id: P("fato"), kind: "fact", text: "O grupo ajuda a facção rival", step: 1, known: [] }] })], facts, readings: { unmatched: [], times: [], triggers: [{ clockId: P("ritual"), triggerId: P("fato"), factId: FACT, quote: "entregaram as armas aos rivais", why: "As armas foram para a facção rival.", confidence: "likely" }] } })
        open({ arcs: "revisar" })
        const card = await screen.findByTestId("arc-proposal")
        expect(card.textContent).toContain("entregaram as armas aos rivais")
        expect(card.textContent).toContain("O grupo ajudou os rivais")
    })

    it("desfaz uma decisão", async () => {
        const base = area({ clocks: [clock()], spans: [span(2 * DAY)] })
        const { key, source, clockId, arcId, triggerId, unit, delta, at } = base.proposals[0]!
        const move: StoryMove = { id: P("mov"), key, source, clockId, arcId, triggerId, unit, delta, at, verdict: "accepted", stepId: null, factId: null, until: null, note: "", entryId: null, outcome: null, createdAt: 1, active: true }
        dto = area({ clocks: [clock()], spans: [span(2 * DAY)], moves: [move] })
        open({ arcs: "revisar" })
        fireEvent.click(await screen.findByRole("button", { name: "Desfazer: O ritual avança 1 segmento" }))
        await waitFor(() => expect(sent()[0]?.data).toEqual({ action: "undo", moveId: P("mov") }))
    })
})

describe("relógios e calendário", () => {
    it("cria um relógio com gatilho de tempo e recusa um gatilho incompleto", async () => {
        open({ arcs: "relogios" })
        fireEvent.click(await screen.findByRole("button", { name: "Criar relógio" }))
        const dialog = await screen.findByRole("dialog")
        fireEvent.change(within(dialog).getByLabelText("Nome"), { target: { value: "O cerco" } })
        fireEvent.click(within(dialog).getByRole("button", { name: "Gatilho" }))
        fireEvent.change(within(dialog).getByLabelText("A cada"), { target: { value: "" } })
        expect(dialog.textContent).toContain("Complete o que move o relógio.")
        fireEvent.change(within(dialog).getByLabelText("A cada"), { target: { value: "3" } })
        fireEvent.click(within(dialog).getByRole("button", { name: "Criar relógio" }))
        await waitFor(() => expect(sent()).toHaveLength(1))
        expect(sent()[0].data).toMatchObject({ title: "O cerco", segments: 4, deadline: null, triggers: [{ kind: "time", every: 3 * DAY, step: 1 }] })
        expect(sent()[0].headers["If-Match"]).toBeUndefined()
    })

    it("o calendário mostra o dia atual e o que há em cada dia", async () => {
        const calendar = { ...CALENDAR_PRESETS[0]!.calendar, era: "DR" }
        dto = area({ spans: [span(4 * DAY)], dates: [{ id: P("eclipse"), title: "Eclipse", start: 9 * DAY, end: null, certainty: "exact", note: "", entryId: null, nodeId: null, revision: 1 }] }, { calendar: { value: calendar, revision: 1 } })
        open({ arcs: "calendario" })
        const month = await screen.findByRole("region", { name: "Calendário" })
        expect(within(month).getByRole("button", { name: /data atual/ }).getAttribute("aria-label")).toContain("5, data atual, Viagem ao norte")
        fireEvent.click(within(month).getByRole("button", { name: "10, Eclipse" }))
        expect(within(month).getByRole("list", { name: "No dia 10" }).textContent).toContain("10 de Mês 1 de 1 DR")
        fireEvent.click(within(month).getByRole("button", { name: "Próximo mês" }))
        expect(month.textContent).toContain("Mês 2, 1 DR")
        expect(month.textContent).toContain("Nada marcado neste mês.")
    })

    it("tirar o mês que está aberto não derruba o calendário", async () => {
        const calendar = CALENDAR_PRESETS[0]!.calendar
        dto = area({ spans: [span(4 * DAY)] }, { calendar: { value: calendar, revision: 1 } })
        open({ arcs: "calendario" })
        const month = await screen.findByRole("region", { name: "Calendário" })
        fireEvent.click(within(month).getByRole("button", { name: "Mês anterior" }))
        expect(month.textContent).toContain("Mês 12, 0")
        dto = { ...dto, calendar: { value: { ...calendar, periods: calendar.periods.slice(0, 11) }, revision: 2 } }
        await client.invalidateQueries()
        await waitFor(() => expect(screen.getByRole("region", { name: "Calendário" }).textContent).toContain("Mês 1, 1"))
        expect(screen.getByRole("button", { name: /data atual/ })).toBeTruthy()
    })

    it("um evento do calendário abre a entrada do diário e o item do plano", async () => {
        dto = area({ facts: new Map([[FACT, { id: FACT, title: "O céu escureceu", createdAt: 1, revision: 1 }]]), dates: [{ id: P("eclipse"), title: "Eclipse", start: 9 * DAY, end: null, certainty: "exact", note: "", entryId: FACT, nodeId: P("cena"), revision: 1 }] }, { calendar: { value: CALENDAR_PRESETS[0]!.calendar, revision: 1 }, nodes: [{ id: P("cena"), title: "A noite sem lua" }] })
        open({ arcs: "calendario" })
        const month = await screen.findByRole("region", { name: "Calendário" })
        fireEvent.click(within(month).getByRole("button", { name: "10, Eclipse" }))
        const events = within(month).getByRole("list", { name: "No dia 10" })
        expect(within(events).getByTestId("journal-internal-link").textContent).toContain("O céu escureceu")
        fireEvent.click(within(events).getByRole("button", { name: "No plano: A noite sem lua" }))
        expect(place).toMatchObject({ area: "linha-do-tempo", item: P("cena") })
    })

    it("trocar o calendário mostra como as datas ficam antes de salvar", async () => {
        dto = area({ spans: [span(31 * DAY)] }, { calendar: { value: CALENDAR_PRESETS[0]!.calendar, revision: 1 } })
        open({ arcs: "calendario" })
        fireEvent.click(await screen.findByRole("button", { name: "Editar calendário" }))
        const dialog = await screen.findByRole("dialog")
        expect(within(dialog).queryByRole("region", { name: "Como as datas ficam" })).toBeNull()
        fireEvent.click(within(dialog).getByRole("button", { name: /Gregoriano/ }))
        expect(within(dialog).getByRole("region", { name: "Como as datas ficam" }).textContent).toMatch(/Data atual: 2 de Mês 2.* → 1 de fevereiro/i)
        expect(sent()).toHaveLength(0)
    })

    it("cria o calendário a partir de um modelo", async () => {
        open({ arcs: "calendario" })
        fireEvent.click(await screen.findByRole("button", { name: "Criar calendário" }))
        const dialog = await screen.findByRole("dialog")
        fireEvent.click(within(dialog).getByRole("button", { name: /Gregoriano/ }))
        fireEvent.change(within(dialog).getByLabelText("Dia inicial"), { target: { value: "32" } })
        expect(dialog.textContent).toContain("A data inicial não existe neste calendário.")
        fireEvent.change(within(dialog).getByLabelText("Dia inicial"), { target: { value: "31" } })
        fireEvent.click(within(dialog).getByRole("button", { name: "Salvar calendário" }))
        await waitFor(() => expect(sent()).toHaveLength(1))
        expect(sent()[0]).toMatchObject({ method: "put", url: "/campaigns/c1/arcs/calendar", headers: { "If-Match": "0" }, data: { name: "Calendário gregoriano", start: { day: 31, year: 2000 } } })
    })
})

describe("estados", () => {
    it("campanha arquivada é só consulta", async () => {
        dto = area({ clocks: [clock()], spans: [span(2 * DAY)] }, { canEdit: false })
        open({ arcs: "revisar" }, "archived")
        expect((await screen.findByTestId("arc-proposal")).textContent).toContain("O ritual")
        expect(screen.getByText(/Campanha arquivada/)).toBeTruthy()
        for (const name of ["Aceitar", "Descartar", "Registrar tempo", "Ler agora"]) expect(screen.queryByRole("button", { name })).toBeNull()
    })

    it("sem conseguir carregar, oferece tentar de novo", async () => {
        http.get.mockRejectedValueOnce(new Error("rede"))
        open()
        fireEvent.click(await screen.findByRole("button", { name: /Tentar/ }))
        expect(await screen.findByTestId("arc-card")).toBeTruthy()
    })

    it("a Visão geral resume e leva à revisão; sem uso, não aparece", async () => {
        const go = vi.fn()
        const navigation = { location: PREPARATION_START, go } as unknown as PreparationNavigation
        const empty = renderWithQueryClient(<ArcsSummary campaignId="c1" enabled navigation={navigation} />)
        await waitFor(() => expect(http.get).toHaveBeenCalled())
        expect(screen.queryByTestId("arcs-summary")).toBeNull()
        empty.unmount()
        dto = area({ clocks: [clock()], spans: [span(4 * DAY)] })
        renderWithQueryClient(<ArcsSummary campaignId="c1" enabled navigation={navigation} />)
        expect((await screen.findByTestId("arcs-summary")).textContent).toContain("4 dias depois do começo · 1 relógio correndo · 2 decisões para revisar")
        click("Revisar")
        expect(go).toHaveBeenCalledWith({ area: "arcos-e-tempo", arcs: "revisar", arc: null })
    })
})

describe("coleta da abertura", () => {
    it("o calendário conta quando aparece, e a leitura que falha conta como falha", async () => {
        const mount = () => {
            const { visit, measured } = visiting({ area: "arcos-e-tempo", view: "calendar" })
            const { unmount } = renderWithQueryClient(
                <PreparationVisitContext.Provider value={visit}>
                    <Host start={{ arcs: "calendario" }} />
                </PreparationVisitContext.Provider>,
            )
            return { measured, unmount }
        }
        const { measured, unmount } = mount()
        await waitFor(() => expect(measured()).toEqual(["preparation.calendar.open/ok"]))
        unmount()
        http.get.mockRejectedValue(new Error("fora"))
        const failed = mount()
        await waitFor(() => expect(failed.measured()).toEqual(["preparation.calendar.open/error"]))
    })
})
