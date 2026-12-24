/** @vitest-environment happy-dom */
import { useLayoutEffect, useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import type { CoherenceDto, FindingDto, SimulationDto } from "@/features/campaigns/coherence/dto"
import type { Impact } from "@/features/campaigns/coherence/types"
import { CoherenceSummary } from "@/features/campaigns/components/preparation/coherence/CoherenceSummary"
import { CoherenceView } from "@/features/campaigns/components/preparation/coherence/CoherenceView"
import { SimulationPanel } from "@/features/campaigns/components/preparation/coherence/SimulationPanel"
import { movePreparation, PreparationNavigationProvider, type PreparationNavigation } from "@/features/campaigns/components/preparation/preparation-navigation"
import type { Campaign } from "@/features/campaigns/types"
import { parsePreparation, PREPARATION_START, preparationQuery, type PreparationLocation } from "@/features/campaigns/world/links"
import { P } from "../../../backend/campaigns/plan/build"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), request: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/campanhas" }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))

const MIRA = "a".repeat(24)
const TOBIAS = "b".repeat(24)
const campaign = { id: "c1", status: "active", me: { role: "owner" }, members: [] } as unknown as Campaign
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const refused = (code: string) => Object.assign(new Error(code), { response: { status: 409, data: { success: false, error: "Mudou.", code } } })
const run = { state: "idle" as const, revision: 4, failure: null, progress: null, simulation: false, finishedAt: null, unread: 0, available: true, cost: { usd: 0, calls: 0 } }
const shared = { campaignId: "c1", canEdit: true, places: { [`entry:${MIRA}`]: { area: "mundo" as const, record: MIRA }, [`target:${P("selo")}`]: { area: "sessoes" as const, script: P("s1") } }, targets: { [P("selo")]: { title: "O selo", where: "Taverna", hold: null }, [P("jogada")]: { title: "A chegada", where: "Taverna", hold: "played" as const } }, entries: [], run }
const finding = (over: Partial<FindingDto> = {}): FindingDto => ({
    key: "clue:selo",
    kind: "clue",
    nature: "contradiction",
    severity: "blocks",
    certainty: "sure",
    by: "rule",
    root: `status:${MIRA}`,
    rootTitle: "Mira está morta",
    title: "“O selo” não tem como ser descoberta",
    text: "A única fonte está morta.",
    evidence: [
        { kind: "entry", id: MIRA, label: "Mira, no diário", text: "Situação: Morto" },
        { kind: "target", id: P("selo"), label: "O selo", text: "Mira conta ao grupo." },
    ],
    entryIds: [],
    suggestion: "Dê outra fonte para esta pista.",
    targets: [P("selo")],
    stamp: "v1",
    fresh: false,
    checkedAt: null,
    ignored: null,
    reopened: null,
    revision: 0,
    forwarded: false,
    ...over,
})
const impact = (over: Partial<Impact> = {}): Impact => ({ id: "i1", group: "direct", title: "“O selo” ficaria sem fonte", text: "Só Mira conta.", chain: ["Mira", "O selo"], place: { kind: "target", id: P("selo") }, basis: [], suggestion: "Dê outra fonte para esta pista.", targets: [P("selo")], stamp: "i-v1", ...over })
const options = { beings: [{ id: MIRA, name: "Mira", status: "alive" as const }, { id: TOBIAS, name: "Tobias", status: "dead" as const }], items: [], holders: [], scenes: [{ id: P("taverna"), title: "Taverna", place: "Noite 1" }], forks: [], bonds: [] }

let area: CoherenceDto
let simulation: SimulationDto
const assumed = (over: Partial<NonNullable<SimulationDto["current"]>> = {}): NonNullable<SimulationDto["current"]> => ({ hypothesis: { type: "being", entryId: MIRA, status: "dead" }, context: "", problem: null, ideas: null, aged: false, result: { title: "Se Mira morrer", impacts: [impact(), impact({ id: "i2", group: "indirect", title: "O culto reagiria", place: null, targets: [], suggestion: "" })], solved: [], left: 0 }, ...over })
beforeEach(() => {
    vi.clearAllMocks()
    area = { ...shared, findings: [], checked: null, solved: [] }
    simulation = { ...shared, options, revision: 0, current: null }
    http.get.mockImplementation(async (url: string) => ok(url.endsWith("/simulation") ? simulation : area))
    http.request.mockImplementation(async ({ url }: { url: string }) => ok(url.includes("/simulation") ? simulation : area))
})

let place: PreparationLocation
function Host({ start, status = "active" }: { start: Partial<PreparationLocation>; status?: Campaign["status"] }) {
    const [location, setLocation] = useState<PreparationLocation>({ ...PREPARATION_START, area: "coerencia", ...start })
    useLayoutEffect(() => {
        place = location
    })
    const navigation: PreparationNavigation = { location, go: (next) => setLocation((now) => movePreparation(now, next)), windowed: false }
    const own = { ...campaign, status }
    return (
        <PreparationNavigationProvider value={navigation}>
            <CoherenceSummary campaignId="c1" enabled navigation={navigation} />
            <CoherenceView campaign={own} navigation={navigation} active />
            {location.simulate && <SimulationPanel key={location.simulate} campaign={own} navigation={navigation} subject={location.simulate} />}
        </PreparationNavigationProvider>
    )
}
const open = (start: Partial<PreparationLocation> = {}, status?: Campaign["status"]) => renderWithQueryClient(<Host start={start} status={status} />)
const sent = () => http.request.mock.calls.map(([request]) => request)
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }))
const write = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe("coerência", () => {
    it("sem problemas, diz que está tudo no lugar e não ocupa a visão geral", async () => {
        open()
        expect(await screen.findByText("Nada fora do lugar.")).toBeTruthy()
        expect(screen.queryByTestId("coherence-summary")).toBeNull()
    })

    it("junta os pontos da mesma causa, e o que falta conferir não conta como erro", async () => {
        area.findings = [finding(), finding({ key: "u", kind: "unavailable", title: "Mira aparece na Taverna", severity: "attention" }), finding({ key: "m", kind: "time", nature: "missing", root: "m", rootTitle: "Viagem até o farol", title: "Falta a duração da viagem" })]
        open()
        const group = await screen.findByRole("region", { name: "Mira está morta" })
        expect(within(group).getAllByTestId("coherence-finding")).toHaveLength(2)
        expect(screen.getByTestId("coherence-count").textContent).toBe("1 impede a sessão · 1 pede atenção · 1 sem dados para conferir")
        const missing = screen.getByRole("article", { name: "Falta a duração da viagem" })
        expect(missing.textContent).toContain("Faltam dados")
        expect(missing.textContent).not.toContain("Impede")
    })

    it("o trecho abre no lugar dele", async () => {
        area.findings = [finding()]
        open()
        fireEvent.click(await screen.findByRole("button", { name: "Abrir trecho: Mira, no diário" }))
        expect(place).toMatchObject({ area: "mundo", record: MIRA })
    })

    it("ignorar pede o motivo e leva o que a tela mostrava; ignorados ficam recolhidos e podem voltar", async () => {
        area.findings = [finding()]
        open()
        await screen.findByTestId("coherence-finding")
        click("Ignorar")
        const dialog = screen.getByRole("dialog", { name: "Ignorar este ponto" })
        const submit = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Ignorar" })
        expect(submit.disabled).toBe(true)
        write("Por que não é um problema", "Ela volta como fantasma.")
        area = { ...area, findings: [finding({ ignored: { reason: "Ela volta como fantasma.", at: 1 }, revision: 1 })] }
        fireEvent.click(submit)
        const fold = await screen.findByRole("button", { name: /Ignorados/ })
        expect(sent()[0]).toMatchObject({ method: "post", url: "/campaigns/c1/coherence/decide", data: { ignore: true, key: "clue:selo", stamp: "v1", revision: 0, reason: "Ela volta como fantasma." } })
        expect(screen.queryByTestId("coherence-finding")).toBeNull()
        fireEvent.click(fold)
        click("Reabrir")
        await waitFor(() => expect(sent()[1]).toMatchObject({ data: { ignore: false, key: "clue:selo", revision: 1 } }))
    })

    it("o que mudou depois de ignorado volta com o motivo de antes", async () => {
        area.findings = [finding({ reopened: "Ela volta como fantasma." })]
        open()
        expect((await screen.findByTestId("coherence-finding")).textContent).toContain("Mudou depois da sua decisão")
    })

    it("encaminhar leva só o texto confirmado e os itens que ainda podem mudar", async () => {
        area.findings = [finding({ targets: [P("selo"), P("jogada")] })]
        open()
        await screen.findByTestId("coherence-finding")
        click("Encaminhar para ajustes")
        expect(screen.getByRole("dialog", { name: "Encaminhar para ajustes" }).textContent).toContain("Já foi jogado")
        write("O que deve mudar", "Quem conta agora é Tobias.")
        area = { ...area, findings: [finding({ forwarded: true })] }
        click("Encaminhar")
        fireEvent.click(await screen.findByRole("button", { name: "Ver nos ajustes" }))
        expect(sent()[0]).toMatchObject({ url: "/campaigns/c1/coherence/forward", data: { from: { type: "finding", key: "clue:selo", stamp: "v1" }, targets: [P("selo")], text: "Quem conta agora é Tobias." } })
        expect(place).toMatchObject({ area: "linha-do-tempo", adjust: P("selo") })
    })

    it("se falhar, o que foi escrito continua, e repetir é o mesmo pedido", async () => {
        area.findings = [finding()]
        open()
        await screen.findByTestId("coherence-finding")
        click("Encaminhar para ajustes")
        write("O que deve mudar", "Quem conta agora é Tobias.")
        http.request.mockRejectedValueOnce(new Error("Network Error"))
        click("Encaminhar")
        await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Encaminhar" }).disabled).toBe(false))
        expect(screen.getByLabelText<HTMLTextAreaElement>("O que deve mudar").value).toBe("Quem conta agora é Tobias.")
        click("Encaminhar")
        await waitFor(() => expect(sent()).toHaveLength(2))
        expect(sent()[1].data.id).toBe(sent()[0].data.id)
        expect(sent()[1].headers["X-Operation"]).toBe(sent()[0].headers["X-Operation"])
    })

    it("o ponto que muda com a janela aberta pede conferência, sem perder o texto", async () => {
        area.findings = [finding()]
        open()
        await screen.findByTestId("coherence-finding")
        click("Encaminhar para ajustes")
        write("O que deve mudar", "Quem conta agora é Tobias.")
        area = { ...area, findings: [finding({ stamp: "v2", title: "“O selo” perdeu as duas fontes" })] }
        http.request.mockRejectedValueOnce(refused("FINDING_GONE"))
        click("Encaminhar")
        const dialog = screen.getByRole("dialog", { name: "Encaminhar para ajustes" })
        expect((await within(dialog).findByRole("alert")).textContent).toContain("“O selo” perdeu as duas fontes")
        expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Encaminhar" }).disabled).toBe(true)
        expect(screen.getByLabelText<HTMLTextAreaElement>("O que deve mudar").value).toBe("Quem conta agora é Tobias.")
        click("Usar a versão atual")
        click("Encaminhar")
        await waitFor(() => expect(sent()).toHaveLength(2))
        expect(sent().map((row) => row.data.from.stamp)).toEqual(["v1", "v2"])
        expect(sent()[1].data.text).toBe("Quem conta agora é Tobias.")
    })

    it("o ponto que some com a janela aberta deixa o texto para copiar", async () => {
        area.findings = [finding()]
        open()
        await screen.findByTestId("coherence-finding")
        click("Encaminhar para ajustes")
        write("O que deve mudar", "Quem conta agora é Tobias.")
        area = { ...area, findings: [] }
        http.request.mockRejectedValueOnce(refused("FINDING_GONE"))
        click("Encaminhar")
        expect((await screen.findByRole("alert")).textContent).toContain("não existe mais")
        expect(screen.getByLabelText<HTMLTextAreaElement>("O que deve mudar").value).toBe("Quem conta agora é Tobias.")
        expect(screen.queryByRole("button", { name: "Usar a versão atual" })).toBeNull()
    })

    it("o que os ajustes não resolvem abre no lugar certo, sem oferecer encaminhar", async () => {
        area.findings = [finding({ byHand: true })]
        open()
        await screen.findByTestId("coherence-finding")
        expect(screen.queryByRole("button", { name: "Encaminhar para ajustes" })).toBeNull()
        click(/^Abrir para corrigir/)
        expect(place).toMatchObject({ area: "sessoes", script: P("s1") })
    })

    it("dá para verificar só um ponto, e o cartão diz quando ele foi conferido", async () => {
        area.findings = [finding({ checkedAt: Date.UTC(2026, 11, 5, 15) })]
        open()
        expect((await screen.findByTestId("coherence-finding")).textContent).toContain("Conferido em 05/12/2026")
        click(/^Verificar de novo/)
        await waitFor(() => expect(sent()[0]).toMatchObject({ url: "/campaigns/c1/coherence/check", data: { key: "clue:selo" } }))
    })

    it("na volta do editor, o ponto corrigido ainda pode ser conferido sozinho", async () => {
        const other = finding({ key: "u", root: "u", rootTitle: "Tobias sumiu", title: "Tobias aparece no Mercado", checkedAt: Date.UTC(2026, 11, 5, 15) })
        area = { ...area, findings: [other], checked: { at: 1 }, solved: [{ key: "clue:selo", title: "“O selo” não tem como ser descoberta", confirmed: false }] }
        open()
        const list = await screen.findByRole("region", { name: "Resolvido desde a verificação anterior" })
        area = { ...area, solved: area.solved.map((row) => ({ ...row, confirmed: true })) }
        fireEvent.click(within(list).getByRole("button", { name: "Verificar de novo: “O selo” não tem como ser descoberta" }))
        expect(await within(list).findByText("Conferido")).toBeTruthy()
        expect(sent()).toHaveLength(1)
        expect(sent()[0]).toMatchObject({ url: "/campaigns/c1/coherence/check", data: { key: "clue:selo" } })
        expect(within(list).queryByRole("button")).toBeNull()
        expect(screen.getByRole("article", { name: "Tobias aparece no Mercado" }).textContent).toContain("Conferido em 05/12/2026")
    })

    it("“Ver nos ajustes” não para numa revisão de capítulo que estava aberta", async () => {
        area.findings = [finding({ forwarded: true })]
        open({ prep: P("cripta") })
        fireEvent.click(await screen.findByRole("button", { name: "Ver nos ajustes" }))
        expect(place).toMatchObject({ area: "linha-do-tempo", adjust: P("selo"), prep: null })
    })

    it("a IA só lê a pedido, com a quantidade à vista", async () => {
        area = { ...area, run: { ...run, unread: 3 } }
        open()
        fireEvent.click(await screen.findByRole("button", { name: "Ler com IA (3)" }))
        await waitFor(() => expect(sent()[0]).toMatchObject({ url: "/campaigns/c1/coherence/analyze", headers: { "If-Match": "4" } }))
    })

    it("mostra o que se resolveu e, arquivada, só consulta", async () => {
        area = { ...area, findings: [finding()], checked: { at: 1 }, solved: [{ key: "clue:x", title: "Um ponto antigo", confirmed: false }] }
        open({}, "archived")
        expect((await screen.findByRole("region", { name: "Resolvido desde a verificação anterior" })).textContent).toContain("Um ponto antigo")
        expect(screen.queryByRole("button", { name: /^Verificar de novo/ })).toBeNull()
        for (const name of ["Verificar novamente", "Ignorar", "Encaminhar para ajustes", "E se…"]) expect(screen.queryByRole("button", { name })).toBeNull()
    })

    it("erro de carga oferece tentar de novo", async () => {
        http.get.mockRejectedValueOnce(new Error("Network Error"))
        open()
        fireEvent.click(await screen.findByRole("button", { name: /Tentar/ }))
        expect(await screen.findByText("Nada fora do lugar.")).toBeTruthy()
    })
})

describe("e se…", () => {
    it("a posição vai e volta pela URL, e valores desconhecidos são ignorados", () => {
        for (const simulate of ["sim", MIRA, P("taverna")]) expect(parsePreparation(new URLSearchParams(preparationQuery({ ...PREPARATION_START, area: "mundo", simulate }))).simulate).toBe(simulate)
        expect(parsePreparation(new URLSearchParams("simular=<x>")).simulate).toBeNull()
    })

    it("aberta sobre um registro, já começa por ele e mostra as consequências marcadas como hipótese", async () => {
        open({ simulate: MIRA })
        const panel = await screen.findByRole("dialog", { name: "E se…" })
        await within(panel).findByRole("button", { name: "Ver consequências" })
        expect(panel.textContent).toContain("Simulação: nada disto aconteceu")
        simulation = { ...simulation, revision: 7, current: assumed() }
        click("Ver consequências")
        expect(await within(panel).findByRole("region", { name: "Impactos diretos" })).toBeTruthy()
        expect(sent()[0]).toMatchObject({ method: "put", url: "/campaigns/c1/coherence/simulation", headers: { "If-Match": "0" }, data: { hypothesis: { type: "being", entryId: MIRA, status: "dead" }, context: "" } })
        expect(within(panel).getByRole("region", { name: "Impactos indiretos" }).textContent).toContain("O culto reagiria")
        expect(within(panel).getByText("Hipótese")).toBeTruthy()
    })

    it("sair apaga a hipótese e devolve a tela de antes, com os filtros", async () => {
        simulation = { ...simulation, revision: 7, current: assumed() }
        open({ simulate: "sim", q: "culto" })
        await screen.findByRole("region", { name: "Impactos diretos" })
        click("Sair da simulação")
        await waitFor(() => expect(sent()[0]).toMatchObject({ method: "delete", url: "/campaigns/c1/coherence/simulation", headers: { "If-Match": "7" } }))
        await waitFor(() => expect(place).toMatchObject({ area: "coerencia", q: "culto", simulate: null }))
        expect(screen.queryByRole("dialog")).toBeNull()
    })

    it("se outra janela trocou a hipótese, sair não a apaga: a tela mostra a nova e espera a escolha", async () => {
        simulation = { ...simulation, revision: 7, current: assumed() }
        open({ simulate: "sim" })
        await screen.findByRole("region", { name: "Impactos diretos" })
        simulation = { ...simulation, revision: 8, current: assumed({ result: { title: "Se passar um dia", impacts: [], solved: [], left: 0 } }) }
        http.request.mockRejectedValueOnce(refused("REVISION_CONFLICT"))
        click("Sair da simulação")
        expect((await screen.findByRole("alert")).textContent).toContain("A hipótese não foi apagada")
        expect(await screen.findByText(/Se passar um dia/)).toBeTruthy()
        expect(place.simulate).toBe("sim")
        click("Sair da simulação")
        await waitFor(() => expect(place.simulate).toBeNull())
        expect(sent().map((row) => row.headers["If-Match"])).toEqual(["7", "8"])
    })

    it("se não der para apagar, dá para fechar mesmo assim; a hipótese que não foi mostrada não é apagada", async () => {
        simulation = { ...simulation, revision: 7, current: assumed() }
        const { unmount } = open({ simulate: "sim" })
        await screen.findByRole("region", { name: "Impactos diretos" })
        http.request.mockRejectedValueOnce(new Error("Network Error"))
        click("Sair da simulação")
        fireEvent.click(await screen.findByRole("button", { name: "Fechar sem apagar" }))
        expect(place.simulate).toBeNull()
        unmount()
        http.request.mockClear()
        open({ simulate: TOBIAS })
        await screen.findByRole("button", { name: "Ver consequências" })
        fireEvent.keyDown(screen.getByRole("dialog", { name: "E se…" }), { key: "Escape" })
        await waitFor(() => expect(place.simulate).toBeNull())
        expect(sent()).toEqual([])
    })

    it("abrir um trecho fecha o painel sem apagar a hipótese", async () => {
        simulation = { ...simulation, revision: 7, current: assumed() }
        open({ simulate: MIRA })
        fireEvent.click(await screen.findByRole("button", { name: "Abrir trecho: “O selo” ficaria sem fonte" }))
        expect(place).toMatchObject({ area: "sessoes", script: P("s1"), simulate: null })
        expect(sent()).toEqual([])
    })

    it("da simulação segue só o ajuste, com o aviso de que a hipótese não vai", async () => {
        simulation = { ...simulation, revision: 7, current: assumed() }
        open({ simulate: "sim" })
        fireEvent.click(await screen.findByRole("button", { name: "Encaminhar para ajustes" }))
        expect(screen.getByRole("dialog", { name: "Encaminhar para ajustes" }).textContent).toContain("A hipótese não vai junto")
        click("Encaminhar")
        await waitFor(() => expect(sent()[0]).toMatchObject({ data: { from: { type: "impact", id: "i1", stamp: "i-v1", revision: 7 }, targets: [P("selo")], text: "Dê outra fonte para esta pista." } }))
        expect(await screen.findByRole("button", { name: "Ver nos ajustes" })).toBeTruthy()
    })

    it("a hipótese que deixou de valer diz por quê, e as ideias da IA são só possíveis", async () => {
        simulation = { ...simulation, revision: 7, current: assumed({ result: null, problem: "Já é assim no diário. Escolha outra situação." }) }
        const { unmount } = open({ simulate: "sim" })
        expect((await screen.findByRole("alert")).textContent).toContain("Já é assim no diário")
        unmount()
        simulation = { ...simulation, current: assumed({ aged: true, ideas: [{ group: "consequence", title: "O culto recruta", text: "Buscaria outra espiã.", quote: "Se Mira morrer" }] }) }
        open({ simulate: "sim" })
        const ideas = await screen.findByRole("region", { name: "Ideias da IA" })
        expect(ideas.textContent).toContain("Possível")
        expect(ideas.textContent).toContain("Os impactos mudaram")
        click("Analisar de novo")
        await waitFor(() => expect(sent()[0]).toMatchObject({ url: "/campaigns/c1/coherence/simulation/analyze", headers: { "If-Match": "4" } }))
    })
})
