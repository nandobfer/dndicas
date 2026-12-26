/** @vitest-environment happy-dom */
import { useMemo, useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import { flowState } from "../../../helpers/xyflow"
import { change, input, night } from "../../../backend/campaigns/divergence/build"
import { add, all, P, plan, remove, update } from "../../../backend/campaigns/plan/build"
import { divergencesDto } from "./divergences"
import type { DivergencesDto } from "@/features/campaigns/divergence/dto"
import { improvisedId, originalCopyId } from "@/features/campaigns/divergence/compare"
import { FRAME_MS } from "@/features/campaigns/divergence/playback"
import { routesDto } from "../routes/build"
import type { Campaign } from "@/features/campaigns/types"
import type { CampaignPlanDto } from "@/features/campaigns/plan/types"
import { applyPlan } from "@/features/campaigns/plan/commands"
import { planIssues } from "@/features/campaigns/plan/reachability"
import { PLAN_STAGE_LABELS } from "@/features/campaigns/plan/view"
import { parsePreparation, preparationQuery, type PreparationLocation } from "@/features/campaigns/world/links"
import { movePreparation, PreparationNavigationProvider } from "@/features/campaigns/components/preparation/preparation-navigation"
import { summaryOf } from "@/features/campaigns/divergence/decisions"
import { DivergenceSummary } from "@/features/campaigns/components/preparation/timeline/compare/DivergenceSummary"
import { TimelineView } from "@/features/campaigns/components/preparation/timeline/TimelineView"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
vi.mock("@xyflow/react", async () => (await import("../../../helpers/xyflow")).xyflowMock())

const ok = <T,>(data: T) => ({ data: { success: true, data } })
const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign

/** O grupo pula o Farol, improvisa uma Fuga e a Torre, já preparada, dependia do Farol. */
const original = plan(add("Porto", "chapter"), add("Chegada", "session", "Porto"), add("Cais", "scene", "Chegada"), add("Farol", "scene", "Chegada"), add("Cofre", "session", "Porto"), add("Ruínas", "chapter"), add("Torre", "session", "Ruínas", { status: "prepared", requires: [all("Farol")] }))
const current = applyPlan(original, [remove("Cofre")])
const FUGA = improvisedId("n1/Fuga")
const told = (extra: Parameters<typeof input>[2] = {}) =>
    input(
        current,
        [
            night(original, "n1", "Chegada", [["happened", "Cais"], ["improvised", "Fuga"], ["skipped", "Farol"]], { title: "Noite de chuva", startedAt: Date.UTC(2026, 11, 5, 12) }),
            night(original, "n2", null, [["improvised", "Tempestade"]], { title: "Mar aberto", startedAt: Date.UTC(2026, 11, 12, 12), changes: [change("n2", "a".repeat(24), "Inimiga", "Aliada")] }),
        ],
        { original, ...extra },
    )

let server: CampaignPlanDto
let divergences: DivergencesDto
let location: PreparationLocation
beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    flowState.transform = [0, 0, 1]
    server = { ...current, campaignId: "c1", revision: 4, canEdit: true, originalVersion: 1, facts: [], entries: [], scenes: [], images: [], issues: planIssues(current) }
    divergences = divergencesDto(told())
    http.get.mockImplementation(async (url: string) => {
        if (url === "/campaigns/c1/plan") return ok(server)
        if (url === "/campaigns/c1/divergences") return ok(divergences)
        if (url.includes("/session-routes/")) return ok(routesDto({ script: { scenes: [], blocks: [] } }))
        if (url === "/campaigns/c1/chapters") return ok({ campaignId: "c1", canEdit: true, ai: { available: true, reason: null }, pacing: null, recent: null, party: null, runs: [] })
        if (url.endsWith("/plan/versions/1")) return ok({ version: 1, kind: "original", name: "", createdAt: "2026-12-01T12:00:00Z", counts: {}, ...original, entries: [], facts: [], scenes: [], images: [] })
        return ok({ items: [], more: false })
    })
    http.post.mockImplementation(async () => ok(divergences))
})
afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    cleanup()
})

function Screen({ start, as }: { start: string; as: Campaign }) {
    const [now, setNow] = useState(() => parsePreparation(new URLSearchParams(start)))
    const navigation = useMemo(
        () => ({
            location: now,
            go: (next: Partial<PreparationLocation>) =>
                setNow((before) => {
                    // Passa pelo endereço, como na página: o que não couber nele se perde.
                    location = parsePreparation(new URLSearchParams(preparationQuery(movePreparation(before, next))))
                    return location
                }),
            windowed: false,
        }),
        [now],
    )
    return (
        <PreparationNavigationProvider value={navigation}>
            <TimelineView campaign={as} navigation={navigation} active />
        </PreparationNavigationProvider>
    )
}
async function open(start = "", as = campaign) {
    renderWithQueryClient(<Screen start={`area=linha-do-tempo&${start}`} as={as} />)
    await screen.findByRole("group", { name: "Como ver o plano" })
}
const compare = async (start = "") => {
    await open(`comparar=sim&${start}`)
    return screen.findByTestId("compare-bar")
}
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-plan-row]")]
const titles = () => rows().map((item) => item.querySelector(".text-white")?.textContent)
const row = (id: string) => rows().find((item) => item.dataset.planRow === id)!
const listed = () => [...document.querySelectorAll<HTMLElement>("[data-testid=divergence-list] [data-divergence]")]
const omission = () => divergences.divergences.find((item) => item.kind === "omission")!
const openOmission = () => fireEvent.click(listed().find((item) => item.dataset.divergence === omission().key)!)
const posts = () => http.post.mock.calls.map(([url, body, config]) => ({ url, body, revision: config.headers["If-Match"] }))

describe("História sobre o plano", () => {
    it("sem comparar, mostra o vivido com os improvisos e o futuro de hoje", async () => {
        await open()
        await waitFor(() => expect(titles()).toContain("Fuga"))
        expect(titles()).not.toContain("Cofre")
        expect(row(FUGA).getAttribute("aria-label")).toContain("improviso")
        expect(screen.queryByTestId("compare-bar")).toBeNull()
        expect(http.get.mock.calls.some(([url]) => url.endsWith("/plan/versions/1"))).toBe(false)
    })

    it("se a comparação falhar, o plano continua na tela e dá para tentar de novo", async () => {
        const get = http.get.getMockImplementation()!
        let down = true
        http.get.mockImplementation(async (url: string) => {
            if (down && url.endsWith("/divergences")) throw new Error("fora")
            return get(url)
        })
        await open("comparar=sim")
        expect(await screen.findByText("Não foi possível comparar a história com o plano.")).toBeTruthy()
        expect(titles()).toContain("Torre")
        down = false
        fireEvent.click(screen.getByRole("button", { name: /Tentar/ }))
        expect(await screen.findByTestId("compare-bar")).toBeTruthy()
    })

    it("sobrepõe as três versões e liga cada camada", async () => {
        await open()
        fireEvent.click(screen.getByRole("button", { name: "Comparar" }))
        await screen.findByTestId("compare-bar")
        await waitFor(() => expect(titles()).toContain("Cofre"))
        expect(row(P("Cofre")).getAttribute("aria-label")).toContain("só no original")
        fireEvent.click(screen.getByRole("button", { name: "Original" }))
        expect(titles()).not.toContain("Cofre")
        expect(titles()).toContain("Fuga")
        fireEvent.click(screen.getByRole("button", { name: "Vivido" }))
        expect(titles()).not.toContain("Fuga")
        // A última camada ligada não se desliga.
        fireEvent.click(screen.getByRole("button", { name: "Atual" }))
        expect(titles()).toContain("Torre")
        expect(http.post).not.toHaveBeenCalled()
    })

    it("só com o original, mostra os nomes de antes e não deixa editar", async () => {
        const renamed = applyPlan(current, [update("Torre", { title: "Torre em ruínas" })])
        server = { ...server, nodes: renamed.nodes }
        flowState.transform = [0, 0, 1.4]
        await compare("visao=mapa")
        const grip = () => document.querySelector(`[data-node-id="${P("Torre")}"] [data-testid^="plan-grip"]`)
        const card = () => document.querySelector(`[data-node-id="${P("Torre")}"]`)!.textContent
        await waitFor(() => expect(document.querySelector(`[data-node-id="${originalCopyId(P("Torre"))}"]`)).toBeTruthy())
        expect(card()).toContain("Torre em ruínas")
        expect(grip()).toBeTruthy()
        fireEvent.click(document.querySelector(`[data-node-id="${originalCopyId(P("Torre"))}"]`)!)
        expect(within(await screen.findByTestId("divergence-panel")).getByText("Era assim no plano original. Hoje é “Torre em ruínas”, em “Ruínas”.")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Vivido" }))
        fireEvent.click(screen.getByRole("button", { name: "Atual" }))
        expect(card()).not.toContain("em ruínas")
        expect(grip()).toBeNull()
        expect(screen.getByText("Ligue a camada Atual para editar o plano.")).toBeTruthy()
    })

    it("a correção da correspondência vale também sem comparar", async () => {
        // O diário ligou o fato ao Cais; o mestre disse que foi o Farol.
        const entryId = "e".repeat(24)
        const nodes = current.nodes.map((item) => (item.id === P("Cais") ? { ...item, entryId } : item))
        server = { ...server, nodes, facts: [{ entryId, title: "Cais", session: null, happenedAt: null }] as unknown as CampaignPlanDto["facts"] }
        const base = { ...current, nodes }
        const told = night(base, "n1", "Chegada", [["happened", "Cais"]])
        told.outcomes[0]!.source = { ...told.outcomes[0]!.source, entryId }
        const fixed = input(base, [told], { lived: new Set([entryId]), decisions: { verdicts: [], matches: [{ factId: "n1/Cais", unitId: P("Farol"), way: "is", cleared: false, stamp: "1", revision: 1 }] } })
        divergences = divergencesDto(fixed)
        const stage = (name: string) => document.querySelector<HTMLElement>(`[data-stage]:has([data-plan-row="${P(name)}"])`)?.dataset.stage
        await open()
        await waitFor(() => expect(stage("Farol")).toBe("lived"))
        expect(stage("Cais")).not.toBe("lived")
        fireEvent.click(screen.getByRole("button", { name: "Comparar" }))
        await screen.findByTestId("compare-bar")
        expect(stage("Farol")).toBe("lived")
        expect(stage("Cais")).not.toBe("lived")
        // Os painéis dizem o mesmo que o mapa, com e sem comparar, e continuam editando o plano salvo.
        const badge = async (name: string) => {
            fireEvent.click(row(P(name)))
            await waitFor(() => expect(within(screen.getByTestId("plan-item-panel")).getByRole("heading", { level: 3 }).textContent).toBe(name))
            return screen.getByTestId("plan-item-panel")
        }
        for (const comparing of [true, false]) {
            if (!comparing) fireEvent.click(screen.getByRole("button", { name: "Comparar" }))
            const farol = await badge("Farol")
            expect(farol.querySelector("header")!.textContent).toContain(PLAN_STAGE_LABELS.lived)
            expect(within(farol).getByText(/Já aconteceu, segundo a revisão da sessão ou a sua correção/)).toBeTruthy()
            const cais = await badge("Cais")
            expect(cais.querySelector("header")!.textContent).not.toContain(PLAN_STAGE_LABELS.lived)
            expect(within(cais).getByText(/este acontecimento foi outro item/)).toBeTruthy()
        }
        expect((within(screen.getByTestId("plan-item-panel")).getByLabelText("Título") as HTMLInputElement).readOnly).toBe(false)
    })

    it("a correção não é negada quando o destino está ligado a outra entrada do diário", async () => {
        const [pier, light] = ["e", "f"].map((letter) => letter.repeat(24)) as [string, string]
        const nodes = current.nodes.map((item) => (item.id === P("Cais") ? { ...item, entryId: pier } : item.id === P("Farol") ? { ...item, entryId: light } : item))
        const entry = (entryId: string, title: string) => ({ entryId, kind: "event", title, excerpt: "", label: "", refs: [], masterOnly: false }) as unknown as CampaignPlanDto["facts"][number]
        const base = { ...current, nodes }
        const told = night(base, "n1", "Chegada", [["happened", "Cais"]])
        told.outcomes[0]!.source = { ...told.outcomes[0]!.source, entryId: pier }
        const show = async (happened: string[], facts: CampaignPlanDto["facts"]) => {
            server = { ...server, nodes, facts }
            divergences = divergencesDto(input(base, [told], { lived: new Set(happened), decisions: { verdicts: [], matches: [{ factId: "n1/Cais", unitId: P("Farol"), way: "is", cleared: false, stamp: "1", revision: 1 }] } }))
            await open(`item=${P("Farol")}`)
            const panel = await screen.findByTestId("plan-item-panel")
            await waitFor(() => expect(panel.querySelector("header")!.textContent).toContain(PLAN_STAGE_LABELS.lived))
            return within(screen.getByTestId("plan-item-fact"))
        }
        // A outra entrada ainda não aconteceu: o painel fala dela sem negar o item.
        const pending = await show([pier], [entry(pier, "Cais")])
        expect(pending.getByText(/Já aconteceu, segundo a revisão da sessão ou a sua correção/)).toBeTruthy()
        expect(pending.getByText(/A entrada ligada a ele no diário é outra/)).toBeTruthy()
        expect(pending.queryByText(/ainda não conta/)).toBeNull()
        expect(pending.getByRole("button", { name: "Marcar a entrada como acontecida" })).toBeTruthy()
        cleanup()
        // Se ela também aconteceu, as duas coisas aparecem.
        const both = await show([pier, light], [entry(pier, "Cais"), entry(light, "O farol se acende")])
        expect(both.getByText(/Já aconteceu, segundo a revisão da sessão ou a sua correção/)).toBeTruthy()
        expect(both.getByText("O farol se acende")).toBeTruthy()
    })

    it("na reprodução, o painel só conta o que a história já alcançou", async () => {
        const entryId = "e".repeat(24)
        const nodes = original.nodes.map((item) => (item.id === P("Farol") ? { ...item, entryId } : item))
        const base = { ...original, nodes, currentNodeId: P("Farol") }
        server = { ...server, ...base, issues: [], facts: [{ entryId, kind: "event", title: "O farol se acende", excerpt: "", label: "", refs: [], masterOnly: false }] as unknown as CampaignPlanDto["facts"] }
        // A sessão "Cofre" foi confirmada junto com a cena: quem conta a noite é a cena.
        divergences = divergencesDto(input(base, [night(base, "n1", "Chegada", [["happened", "Cais"]]), night(base, "n2", "Cofre", [["happened", "Cofre"], ["happened", "Farol"]])], { lived: new Set([entryId]) }))
        await compare()
        const read = async (name: string) => {
            fireEvent.click(row(P(name)))
            await waitFor(() => expect(within(screen.getByTestId("plan-item-panel")).getByRole("heading", { level: 3 }).textContent).toBe(name))
            const panel = screen.getByTestId("plan-item-panel")
            return { badge: panel.querySelector("header")!.textContent!, later: !!within(panel).queryByText(/Nesta altura da reprodução, ainda não aconteceu/), told: !!within(panel).queryByText(/Já aconteceu, segundo|O farol se acende/) }
        }
        const before = async (name: string) => {
            const { badge, ...rest } = await read(name)
            expect(badge).not.toContain(PLAN_STAGE_LABELS.lived)
            expect(badge).not.toContain("Agora")
            expect(rest).toEqual({ later: true, told: false })
        }
        const after = async (name: string) => {
            const { badge, ...rest } = await read(name)
            expect(badge).toContain(PLAN_STAGE_LABELS.lived)
            expect(rest).toEqual({ later: false, told: true })
        }
        await waitFor(() => expect(row(P("Cofre"))).toBeTruthy())
        for (const name of ["Farol", "Cofre"]) await after(name)
        fireEvent.click(screen.getByRole("button", { name: "Reproduzir a história" }))
        fireEvent.click(screen.getByRole("button", { name: "Pausar" }))
        for (const name of ["Farol", "Cofre"]) await before(name)
        await after("Cais")
        fireEvent.click(screen.getByRole("button", { name: "Próxima sessão" }))
        for (const name of ["Farol", "Cofre"]) await after(name)
        fireEvent.click(screen.getByRole("button", { name: "Sessão anterior" }))
        await before("Farol")
        fireEvent.click(screen.getByRole("button", { name: "Encerrar a reprodução" }))
        await after("Farol")
    })

    it("sessão reconstruída do histórico não ganha um dia que ninguém sabe", async () => {
        const base = divergencesDto(told())
        divergences = { ...base, nights: base.nights.map((item, index) => ({ ...item, when: index ? { precision: "approximate" as const, text: "verão de 2024" } : { precision: "unknown" as const, text: "" } })) }
        await compare(`desvio=${encodeURIComponent(FUGA)}`)
        expect(within(await screen.findByTestId("divergence-panel")).getByText(/Aconteceu em “Noite de chuva”, data desconhecida,/)).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Reproduzir a história" }))
        fireEvent.click(screen.getByRole("button", { name: "Pausar" }))
        const bar = screen.getByRole("group", { name: "Reprodução" })
        expect(bar.textContent).toContain("Noite de chuva, data desconhecida")
        fireEvent.click(within(bar).getByRole("button", { name: "Próxima sessão" }))
        expect(bar.textContent).toContain("Mar aberto, por volta de verão de 2024")
    })

    it("só com o original, o painel de um item que continua no plano mostra como ele era", async () => {
        const base = applyPlan(original, [update("Torre", { summary: "Uma torre de vigia." })])
        const get = http.get.getMockImplementation()!
        http.get.mockImplementation(async (url: string) => (url.endsWith("/plan/versions/1") ? ok({ version: 1, kind: "original", name: "", createdAt: "2026-12-01T12:00:00Z", counts: {}, ...base, entries: [], facts: [], scenes: [], images: [] }) : get(url)))
        server = { ...server, nodes: applyPlan(current, [update("Torre", { title: "Torre em ruínas", summary: "Só restam pedras." })]).nodes }
        await compare(`item=${P("Torre")}`)
        const field = (label: string) => within(screen.getByTestId("plan-item-panel")).getByLabelText(label) as HTMLInputElement
        await screen.findByTestId("plan-item-panel")
        // O texto por salvar é do plano atual: não aparece sobre o original, e volta com ele.
        fireEvent.change(field("Resumo"), { target: { value: "Rascunho." } })
        await waitFor(() => expect(row(P("Cofre"))).toBeTruthy())
        fireEvent.click(screen.getByRole("button", { name: "Vivido" }))
        fireEvent.click(screen.getByRole("button", { name: "Atual" }))
        fireEvent.click(row(P("Torre")))
        await waitFor(() => expect(field("Título").value).toBe("Torre"))
        expect(field("Resumo").value).toBe("Uma torre de vigia.")
        expect(field("Título").readOnly).toBe(true)
        expect(within(screen.getByTestId("plan-item-panel")).queryByRole("button", { name: "Salvar" })).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: "Atual" }))
        await waitFor(() => expect(field("Título").value).toBe("Torre em ruínas"))
        expect(field("Resumo").value).toBe("Rascunho.")
    })

    it("com o plano atual esvaziado, a história continua à vista, com Comparar e a reprodução", async () => {
        const nothing = plan()
        server = { ...server, ...nothing, issues: [] }
        const grown = applyPlan(original, [add("Ponte", "scene", "Chegada")])
        divergences = divergencesDto(input(nothing, [night(grown, "n1", "Chegada", [["happened", "Cais"]], { title: "Noite de chuva" }), night(grown, "n2", "Chegada", [["happened", "Ponte"]], { title: "A ponte" })], { original }))
        for (const mode of ["lista", "mapa", "linha"]) {
            await open(`visao=${mode}`)
            await waitFor(() => expect(screen.queryByText("A história ainda não tem um plano.")).toBeNull())
            expect(screen.getByText(/O plano atual está vazio/)).toBeTruthy()
            expect(screen.getByRole("button", { name: "Criar capítulo" })).toBeTruthy()
            if (mode === "lista") expect(titles()).toEqual(expect.arrayContaining(["Porto", "Chegada", "Cais", "Ponte"]))
            if (mode === "mapa") expect(document.querySelector(`[data-node-id="${P("Porto")}"]`)).toBeTruthy()
            cleanup()
        }
        await open("visao=lista")
        fireEvent.click(await screen.findByRole("button", { name: "Comparar" }))
        await screen.findByTestId("compare-bar")
        await waitFor(() => expect(titles()).toContain("Torre"))
        fireEvent.click(screen.getByRole("button", { name: "Reproduzir a história" }))
        expect(titles()).not.toContain("Ponte")
        fireEvent.click(within(screen.getByRole("group", { name: "Reprodução" })).getByRole("button", { name: "Próxima sessão" }))
        expect(titles()).toContain("Ponte")
    })

    it("sem plano, sem original e sem história, continua o convite para começar", async () => {
        server = { ...server, ...plan(), originalVersion: null, issues: [] }
        divergences = { ...divergencesDto(input(plan(), [])), originalVersion: null }
        await open()
        expect(await screen.findByText("A história ainda não tem um plano.")).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Comparar" })).toBeNull()
    })

    it("no mapa, o que não é do plano não tem ações nem se edita", async () => {
        // De perto, para as cenas estarem à vista.
        flowState.transform = [0, 0, 1.4]
        await compare(`visao=mapa&item=${P("Cais")}`)
        await waitFor(() => expect(document.querySelector(`[data-node-id="${P("Cofre")}"]`)).toBeTruthy())
        const ghost = [...document.querySelectorAll<HTMLElement>("[data-node-id]")].find((item) => item.dataset.nodeId === FUGA)!
        expect(ghost.querySelector("[data-ghost=improvised]")).toBeTruthy()
        expect(ghost.querySelector('[data-testid^="plan-grip"]')).toBeNull()
        expect(document.querySelector(`[data-node-id="${P("Torre")}"] [data-testid^="plan-grip"]`)).toBeTruthy()
        fireEvent.click(ghost)
        const panel = await screen.findByTestId("divergence-panel")
        expect(within(panel).getByText(/Aconteceu em “Noite de chuva”/)).toBeTruthy()
        expect(screen.queryByTestId("plan-item-panel")).toBeNull()
    })

    it("a Linha mostra os improvisos com a mesma marca", async () => {
        // O happy-dom não mede nada, e a Linha só se desenha com tamanho.
        vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200)
        vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600)
        await compare("visao=linha")
        await waitFor(() => expect(screen.getByTestId("line-tracks").querySelector("[data-stage=lived]")).toBeTruthy())
        expect(screen.getByTestId("line-tracks").querySelector("[data-stage=original]")).toBeTruthy()
    })
})

describe("Painel da divergência", () => {
    it("conta causa, fonte, efeito e a cadeia até a preparação afetada, e destaca só ela", async () => {
        await compare()
        openOmission()
        const panel = await screen.findByTestId("divergence-panel")
        expect(location.divergence).toBeTruthy()
        expect(within(panel).getByText("Omissão")).toBeTruthy()
        expect(within(panel).getByText(/Pode precisar de revisão/, { selector: "header span" })).toBeTruthy()
        expect(within(panel).getByRole("link", { name: "Revisão da sessão" }).getAttribute("href")).toContain("analise-n1")
        expect(within(panel).getByRole("list", { name: "Como chega até aqui" }).textContent).toContain("Farol")
        expect(titles()).toEqual(expect.arrayContaining(["Farol", "Torre"]))
        expect(titles()).not.toContain("Cais")
        fireEvent.click(within(panel).getByRole("checkbox", { name: "Destacar só esta cadeia" }))
        expect(titles()).toContain("Cais")
        fireEvent.click(within(panel).getByRole("button", { name: "Torre" }))
        expect(await screen.findByTestId("plan-item-panel")).toBeTruthy()
        expect(location).toMatchObject({ item: P("Torre"), divergence: null })
        expect(within(screen.getByTestId("plan-item-panel")).getByRole("region", { name: "Divergências" }).textContent).toContain("Farol")
    })

    it("leva aos ajustes pela barra ou pelo item; o já tratado não oferece de novo nem conta na revisão", async () => {
        await compare()
        openOmission()
        fireEvent.click(within(await screen.findByTestId("divergence-panel")).getByRole("button", { name: "Ajustar Torre" }))
        await screen.findByTestId("reconcile-review")
        expect(location.adjust).toBe(P("Torre"))
        cleanup()

        const treated = divergences.divergences.map((item) => ({ ...item, affected: item.affected.map((row) => ({ ...row, handled: true as const })) }))
        divergences = { ...divergences, divergences: treated, summary: summaryOf(treated) }
        const bar = await compare()
        expect(bar.textContent).not.toContain("precisar de revisão")
        openOmission()
        const panel = await screen.findByTestId("divergence-panel")
        expect(within(panel).getByText("Você já tratou isto.")).toBeTruthy()
        expect(within(panel).queryByRole("button", { name: "Ajustar Torre" })).toBeNull()
        fireEvent.click(within(bar).getByRole("button", { name: "Ajustar a preparação" }))
        await waitFor(() => expect(location.adjust).toBe("sim"))
        expect(movePreparation(location, { area: "mundo" }).adjust).toBe("sim")
        expect(movePreparation(location, { area: "linha-do-tempo", item: P("Torre") }).adjust).toBeNull()
    })

    it("leva da fala ao instante da gravação", async () => {
        const value = told()
        value.nights[0]!.outcomes[2]!.source = { ...value.nights[0]!.outcomes[2]!.source, recordingId: "r1", at: 1234 }
        divergences = divergencesDto(value)
        await compare()
        openOmission()
        expect((await screen.findByRole("link", { name: /Fala às/ })).getAttribute("href")).toMatch(/r1\?at=1234$/)
    })

    it("descarta e desfaz com a revisão vista", async () => {
        await compare()
        openOmission()
        const { key } = omission()
        const dismissed = told({ decisions: { matches: [], verdicts: [{ key, verdict: "dismissed", stamp: "antes", revision: 1 }] } })
        divergences = divergencesDto(dismissed)
        fireEvent.click(await screen.findByRole("button", { name: "Não é uma divergência" }))
        expect(await screen.findByText(/O fato mudou desde a sua decisão/)).toBeTruthy()
        expect(posts()).toEqual([{ url: "/campaigns/c1/divergences/verdicts", body: { key, verdict: "dismissed" }, revision: "0" }])
        expect(listed().some((item) => item.dataset.divergence === key)).toBe(false)
        fireEvent.click(screen.getByRole("checkbox", { name: "Mostrar descartadas" }))
        expect(listed().some((item) => item.dataset.divergence === key)).toBe(true)
        fireEvent.click(screen.getByRole("button", { name: "Desfazer descarte" }))
        await waitFor(() => expect(posts().at(-1)).toMatchObject({ body: { key, verdict: null }, revision: "1" }))
    })

    it("corrige a que item do plano o improviso corresponde", async () => {
        await compare(`desvio=${encodeURIComponent(FUGA)}`)
        const panel = await screen.findByTestId("divergence-panel")
        fireEvent.click(within(panel).getByRole("button", { name: "Escolher o item de Fuga" }))
        fireEvent.click(await screen.findByRole("option", { name: /Farol/ }))
        await waitFor(() => expect(posts()).toHaveLength(1))
        expect(posts()[0]).toMatchObject({ url: "/campaigns/c1/divergences/matches", body: { action: "set", factId: "n1/Fuga", unitId: P("Farol") } })
    })

    it("o que a IA sugeriu nunca aparece como certo", async () => {
        divergences = divergencesDto(told({ readings: { matches: [{ factId: "n1/Fuga", unitId: P("Farol"), way: "replaces", confidence: "possible", why: "Os dois tiram o grupo do porto." }], effects: [] } }))
        await compare(`desvio=${encodeURIComponent(FUGA)}`)
        const panel = await screen.findByTestId("divergence-panel")
        expect(within(panel).getByText(/Ocupou o lugar dele: Farol.*\(IA, possível\)/)).toBeTruthy()
        expect(within(panel).getByText("Os dois tiram o grupo do porto.")).toBeTruthy()
    })
})

describe("Filtros, análise e reprodução", () => {
    it("filtra por tipo e volta a mostrar tudo", async () => {
        const bar = await compare()
        const total = listed().length
        fireEvent.click(within(bar).getByRole("combobox", { name: /Tipo de divergência/ }))
        fireEvent.click(await screen.findByRole("option", { name: "Omissão" }))
        await waitFor(() => expect(listed()).toHaveLength(1))
        fireEvent.click(screen.getByRole("button", { name: "Limpar filtros" }))
        expect(listed()).toHaveLength(total)
    })

    it("pede a análise e desliga a automática; arquivada, só lê", async () => {
        const bar = await compare()
        fireEvent.click(within(bar).getByRole("button", { name: "Analisar com IA" }))
        await waitFor(() => expect(posts()).toEqual([{ url: "/campaigns/c1/divergences/analyze", body: null, revision: "3" }]))
        fireEvent.click(within(bar).getByRole("checkbox", { name: /Analisar sozinha/ }))
        await waitFor(() => expect(posts().at(-1)).toMatchObject({ url: "/campaigns/c1/divergences/auto", body: { auto: false } }))
        cleanup()
        divergences = { ...divergences, canEdit: false }
        const archived = await (async () => {
            await open("comparar=sim", { ...campaign, status: "archived" })
            return screen.findByTestId("compare-bar")
        })()
        expect(within(archived).queryByRole("button", { name: /Analisar/ })).toBeNull()
        openOmission()
        const panel = await screen.findByTestId("divergence-panel")
        expect(within(panel).queryByText("Sua decisão")).toBeNull()
    })

    it("mostra quanto cada etapa consumiu, e nada enquanto não houve consumo", async () => {
        await compare()
        expect(screen.queryByRole("group", { name: "Consumo da análise" })).toBeNull()
        cleanup()
        const match = { usd: 0.25, calls: 1 }
        const effects = { usd: 0.5, calls: 3 }
        divergences = divergencesDto(told(), { round: { ...match, stages: { match } }, cost: { usd: 0.75, calls: 4, stages: { match, effects } } })
        await compare()
        const spent = screen.getByRole("group", { name: "Consumo da análise" }).textContent
        expect(spent).toMatch(/Nesta análise:.*1 chamada\)/)
        expect(spent).toMatch(/Na campanha toda:.*1 chamada · .*3 chamadas\)/)
    })

    it("conta a história sessão a sessão só quando o mestre manda", async () => {
        await compare()
        await waitFor(() => expect(titles()).toContain("Cofre"))
        expect(screen.queryByText(/1 de 2/)).toBeNull()
        vi.useFakeTimers()
        fireEvent.click(screen.getByRole("button", { name: "Reproduzir a história" }))
        const group = screen.getByRole("group", { name: "Reprodução" })
        expect(group.textContent).toContain("1 de 2")
        expect(group.textContent).toContain("Noite de chuva")
        expect(titles()).toContain("Fuga")
        expect(titles()).not.toContain("Tempestade")
        act(() => void vi.advanceTimersByTime(FRAME_MS))
        expect(group.textContent).toContain("Mar aberto")
        expect(titles()).toContain("Tempestade")
        fireEvent.click(within(group).getByRole("button", { name: "Sessão anterior" }))
        expect(group.textContent).toContain("1 de 2")
        act(() => void vi.advanceTimersByTime(FRAME_MS * 3))
        expect(group.textContent).toContain("1 de 2")
        fireEvent.click(within(group).getByRole("button", { name: "Encerrar a reprodução" }))
        expect(titles()).toContain("Tempestade")
        expect(http.post).not.toHaveBeenCalled()
    })
})

describe("Resumo", () => {
    it("diz quantas mudanças houve e some quando a história segue o plano", async () => {
        renderWithQueryClient(<DivergenceSummary campaignId="c1">abrir</DivergenceSummary>)
        expect((await screen.findByTestId("divergence-summary")).textContent).toMatch(/mudanças de rumo · 1 preparação pode precisar de revisão/)
        cleanup()
        divergences = divergencesDto(input(current, []))
        renderWithQueryClient(<DivergenceSummary campaignId="c1">abrir</DivergenceSummary>)
        await waitFor(() => expect(http.get).toHaveBeenCalledTimes(2))
        expect(screen.queryByTestId("divergence-summary")).toBeNull()
    })
})
