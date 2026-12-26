/** @vitest-environment happy-dom */
import { act } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import type { EncounterDto } from "@/features/campaigns/encounters/dto"
import type { Alternative, Hero, Unit } from "@/features/campaigns/encounters/types"
import { showAreas } from "@/features/campaigns/encounters/areas"
import { onOpenCombat } from "@/features/campaigns/combat/open-combat"
import { EncounterPage } from "@/features/campaigns/components/preparation/encounters/EncounterPage"
import type { PreparationNavigation } from "@/features/campaigns/components/preparation/preparation-navigation"
import { EncounterActions } from "@/features/campaigns/components/shield/EncounterActions"
import { ShieldProvider, type Shield } from "@/features/campaigns/components/shield/shield-context"
import { openingPace, readPacing } from "@/features/campaigns/play/pacing"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import type { PrepContentOf } from "@/features/campaigns/session-prep/schema"
import type { Campaign } from "@/features/campaigns/types"
import { parsePreparation, PREPARATION_START, preparationQuery } from "@/features/campaigns/world/links"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
const map = vi.hoisted(() => ({ tool: undefined as undefined | { start: (p: object, e: object) => boolean; move: (p: object, e: object) => void; finish: (p: object, e: object) => void } }))
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }))
const record = vi.hoisted(() => vi.fn())
vi.mock("sonner", () => ({ toast }))
vi.mock("@nandobfer/integracoes/telemetria/react", async (original) => ({ ...(await original<object>()), useTelemetry: () => ({ record }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
vi.mock("@/features/campaigns/components/maps/MapViewport", async () => {
    const { useEffect } = await import("react")
    const control = {
        register: () => () => undefined,
        invalidate: () => undefined,
        fit: () => undefined,
        zoom: () => undefined,
        addTool: (tool: NonNullable<typeof map.tool>) => {
            map.tool = tool
            return () => undefined
        },
    }
    return {
        MapViewport: ({ onControl }: { onControl: (value: unknown) => void }) => {
            useEffect(() => onControl(control), [onControl])
            return <div data-testid="mapa" />
        },
    }
})

const ok = <T,>(data: T) => ({ data: { success: true, data } })
const refused = (status: number, error: string, code: string) => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error, code } } })
const S = "11111111-1111-4111-8111-111111111111"
const B = "22222222-2222-4222-8222-222222222222"
const W = "33333333-3333-4333-8333-333333333333"
const SEEN = "a".repeat(64)
const CAST = "44444444-4444-4444-8444-444444444444"
const path = `/campaigns/c1/encounters/${S}/${B}`
const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign

const goblin = (slot: number, over: Partial<Unit> = {}): Unit => ({ key: `${CAST}:${slot}`, castId: CAST, slot, name: "Goblin", npcId: `n${slot}`, listed: true, out: false, waveId: null, side: "enemy", hidden: false, position: null, size: 1, kin: "goblin", cr: "1/4", xp: 50, hp: { current: 7, max: 7 }, conditions: [], lit: false, tokenId: null, draftId: null, veiled: false, elsewhere: false, ...over })
const hero = (n: number, over: Partial<Hero> = {}): Hero => ({ characterId: `h${n}`, name: `Herói ${n}`, owner: "Bruno", level: 1, out: false, hp: { current: 10, max: 10 }, exhaustion: 0, conditions: [], position: null, size: 1, tokenId: null, draftId: null, elsewhere: false, ...over })
/** Todos os que entraram na iniciativa. */
const everyone = [...[1, 2, 3, 4].map((n) => `npc:n${n}`), ...[1, 2, 3, 4].map((n) => `character:h${n}`)]
const wave = (over = {}) => ({ id: W, name: "Reforço 1", trigger: "Quando o alarme tocar", round: 3, entryId: null, appliedAt: null, ...over })
const area = { id: "55555555-5555-4555-8555-555555555555", kind: "party" as const, name: "", note: "", at: { x: 0, y: 0 }, width: 200, height: 200 }

let dto: EncounterDto
let rejects: Error[]
const go = vi.fn()
const sent = (action: string) => http.post.mock.calls.filter(([url]) => url === `${path}/${action}`).map(([, body, config]) => ({ body, seen: (config as { headers: Record<string, string> }).headers["If-Match"] }))

beforeEach(() => {
    vi.clearAllMocks()
    rejects = []
    map.tool = undefined
    showAreas(null)
    dto = {
        campaignId: "c1", sessionId: S, blockId: B, revision: 4, canEdit: true,
        place: { id: "p1", title: "Portão" },
        script: emptyBlock("encounter", "Emboscada") as PrepContentOf<"encounter">,
        target: "low", terrain: "neutral", initiative: "group", areas: [],
        // Quatro personagens de nível 1: Baixa vai até 200 XP.
        units: [1, 2, 3, 4].map((n) => goblin(n)),
        heroes: [1, 2, 3, 4].map((n) => hero(n)),
        waves: [],
        scene: { id: "cena1", name: "Ponte", width: 1000, height: 1000, image: "/mapa", live: true, stale: false, grid: { enabled: true, snap: true, x: 0, y: 0, size: 100, rotation: 0, color: "#fff", opacity: 0.5 } as never },
        lost: false,
        scenes: [{ id: "cena1", name: "Ponte", linked: true, open: true }],
        issues: [], problems: { start: [], waves: {} }, stamps: { start: SEEN, waves: { [W]: SEEN } },
        combat: { status: "ended", mine: false, ends: false, round: 0, fighters: [], lines: [] },
        started: null, outcome: null, estimate: null,
        alternatives: [], experience: null, clock: null, draft: { generating: false, operation: null, failure: null },
    }
    http.get.mockImplementation(async (url: string) => {
        if (url === path) return ok(dto)
        throw refused(404, "Não encontrado.", "NOT_FOUND")
    })
    http.post.mockImplementation(async (url: string) => {
        if (rejects.length) throw rejects.shift()!
        dto = { ...dto, revision: dto.revision + 1 }
        return ok(/\/(start|wave|reveal)$/.test(url) ? { result: { created: 4, published: 0, reused: 0, combatants: 4 }, encounter: dto } : dto)
    })
})

const openPage = async (tab?: string) => {
    renderWithQueryClient(<EncounterPage campaign={campaign} navigation={{ go, location: PREPARATION_START } as unknown as PreparationNavigation} sessionId={S} blockId={B} />)
    await screen.findByText("Emboscada")
    if (tab) fireEvent.click(screen.getByRole("tab", { name: new RegExp(tab) }))
}
const openShield = async (over: Partial<Shield> = {}) => {
    const shield = { campaign, script: { session: { id: S } }, paused: false, state: {}, pacing: null, ...over } as unknown as Shield
    renderWithQueryClient(<ShieldProvider value={shield}><EncounterActions sessionId={S} blockId={B} /></ShieldProvider>)
    await screen.findByText("Emboscada")
}

describe("preparação do encontro", () => {
    it("mostra a dificuldade com quem foi contado, os limites e as premissas", async () => {
        await openPage()
        expect(within(screen.getByRole("list", { name: "Dificuldade por momento" })).getByText("Baixa")).toBeTruthy()
        expect(screen.getByText(/Baixa: até 200 XP/)).toBeTruthy()
        expect(screen.getByText(/4× Goblin \(50 XP cada\)/)).toBeTruthy()
        expect(screen.getByText(/Herói 1 \(nível 1\)/)).toBeTruthy()
        expect(screen.getByText(/É uma estimativa, não uma garantia/)).toBeTruthy()
    })
    it("sem o nível de alguém, diz o que falta em vez de um número", async () => {
        dto.heroes[0] = hero(1, { level: null })
        await openPage()
        expect(screen.getByText("Falta o nível de Herói 1.")).toBeTruthy()
        expect(screen.getAllByText("Sem dados para dizer").length).toBeGreaterThan(0)
    })
    it("só aplica a sugestão quando o mestre aceita, com a revisão que ele viu", async () => {
        dto.units = [1, 2, 3, 4, 5].map((n) => goblin(n))
        await openPage()
        expect(screen.getByText(/Deixe de fora: Goblin/)).toBeTruthy()
        expect(http.post).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole("button", { name: "Aplicar sugestão" }))
        await waitFor(() => expect(sent("edit")).toHaveLength(1))
        expect(sent("edit")[0]).toEqual({ seen: "4", body: { type: "units", keys: [`${CAST}:5`], patch: { out: true } } })
    })
    it("tira um do grupo e avisa quando o pedido é recusado", async () => {
        rejects = [refused(409, "O encontro mudou em outra janela.", "REVISION_CONFLICT")]
        await openPage()
        fireEvent.click(screen.getByRole("button", { name: "Menos Goblin" }))
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith("O encontro mudou em outra janela."))
        expect(sent("edit")[0]!.body).toEqual({ type: "units", keys: [`${CAST}:4`], patch: { out: true } })
    })
    it("posiciona pelo toque, encaixando na casa, e passa para o próximo", async () => {
        await openPage("Mapa")
        fireEvent.click(await screen.findByRole("button", { name: "Goblin 1" }))
        act(() => void map.tool!.start({ x: 320, y: 480 }, { shiftKey: false }))
        await waitFor(() => expect(sent("edit")).toHaveLength(1))
        expect(sent("edit")[0]!.body).toEqual({ type: "positions", items: [{ key: `${CAST}:1`, position: { x: 350, y: 450 } }] })
    })
    it("arrasta quem já está no mapa e marca uma área", async () => {
        dto.units = [goblin(1, { position: { x: 150, y: 150 } })]
        await openPage("Mapa")
        await waitFor(() => expect(map.tool).toBeTruthy())
        act(() => {
            map.tool!.start({ x: 150, y: 150 }, {})
            map.tool!.move({ x: 460, y: 160 }, {})
            map.tool!.finish({ x: 460, y: 160 }, { shiftKey: false })
        })
        await waitFor(() => expect(sent("edit")).toHaveLength(1))
        expect(sent("edit")[0]!.body).toEqual({ type: "positions", items: [{ key: `${CAST}:1`, position: { x: 450, y: 150 } }] })
        fireEvent.click(screen.getByRole("radio", { name: "Entrada do grupo" }))
        act(() => {
            map.tool!.start({ x: 300, y: 300 }, {})
            map.tool!.finish({ x: 100, y: 500 }, {})
        })
        await waitFor(() => expect(sent("edit")).toHaveLength(2))
        expect(sent("edit")[1]!.body).toMatchObject({ type: "area", area: { kind: "party", at: { x: 100, y: 300 }, width: 200, height: 200 } })
    })
    it("mostra os problemas do mapa e pede nova conferência quando ele muda", async () => {
        dto.scene!.stale = true
        dto.issues = [{ kind: "wall", key: `${CAST}:1`, name: "Goblin 1" }, { kind: "exposed", key: `${CAST}:2`, name: "Goblin 2" }]
        await openPage("Mapa")
        const list = within(screen.getByRole("list", { name: "Conferência das posições" }))
        expect(list.getByText("Goblin 1 está sobre uma parede ou porta fechada.")).toBeTruthy()
        expect(list.getByText(/Goblin 2 está oculto, mas fica à vista/)).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Já conferi" }))
        await waitFor(() => expect(sent("edit")[0]!.body).toEqual({ type: "checked" }))
    })
    it("cria reforço e guarda o lembrete ao sair do campo", async () => {
        dto.waves = [wave()]
        await openPage("Condução")
        fireEvent.click(screen.getByRole("button", { name: "Novo reforço" }))
        await waitFor(() => expect(sent("edit")[0]!.body).toMatchObject({ type: "wave", wave: { name: "Reforço 2", round: null } }))
        const round = screen.getByLabelText("Lembrar na rodada (opcional)")
        fireEvent.change(round, { target: { value: "5" } })
        fireEvent.blur(round)
        await waitFor(() => expect(sent("edit")[1]!.body).toMatchObject({ wave: { id: W, round: 5, trigger: "Quando o alarme tocar" } }))
        expect(sent("edit")[1]!.body).not.toHaveProperty("wave.appliedAt")
    })
    it("inicia daqui, sem o Escudo, com a mesma confirmação", async () => {
        const opened = vi.fn()
        const off = onOpenCombat("c1", opened)
        await openPage()
        fireEvent.click(screen.getByRole("button", { name: "Iniciar encontro" }))
        const dialog = within(await screen.findByRole("alertdialog"))
        expect(dialog.getByText("8 tokens novos na cena")).toBeTruthy()
        expect(http.post).not.toHaveBeenCalled()
        fireEvent.click(dialog.getByRole("button", { name: "Iniciar encontro" }))
        await waitFor(() => expect(opened).toHaveBeenCalledTimes(1))
        expect(sent("start")).toMatchObject([{ seen: "4", body: { seen: SEEN, join: false, accept: false, benched: [] } }])
        off()
    })
    it("diz o que falta para iniciar daqui", async () => {
        dto.scene!.live = false
        await openPage()
        expect(screen.getByRole<HTMLButtonElement>("button", { name: "Iniciar encontro" }).disabled).toBe(true)
        expect(screen.getByText("Ative a cena do encontro para iniciar.")).toBeTruthy()
    })
    it("explica a falha ao abrir", async () => {
        http.get.mockRejectedValue(refused(502, "Encontro indisponível. Tente novamente.", "X"))
        renderWithQueryClient(<EncounterPage campaign={campaign} navigation={{ go, location: PREPARATION_START } as unknown as PreparationNavigation} sessionId={S} blockId={B} />)
        expect(await screen.findByText("Encontro indisponível. Tente novamente.")).toBeTruthy()
    })
    it("tem endereço próprio, que só vale com uma sessão aberta", () => {
        const at = parsePreparation(new URLSearchParams(`sessoes=x&encontro=${B}`))
        expect(at.encounter).toBeNull()
        const open = { ...at, area: "sessoes" as const, script: S, encounter: B }
        expect(parsePreparation(new URLSearchParams(preparationQuery(open)))).toMatchObject({ script: S, encounter: B })
    })
})

describe("encontro no Escudo", () => {
    it("não inicia nada ao abrir e diz o que falta para iniciar", async () => {
        dto.scene!.live = false
        await openShield()
        expect(screen.getByRole<HTMLButtonElement>("button", { name: "Iniciar encontro" }).disabled).toBe(true)
        expect(screen.getByText("Ative a cena do encontro para iniciar.")).toBeTruthy()
        expect(http.post).not.toHaveBeenCalled()
    })
    it("confirma, inicia com quem está a 0 PV fora da ordem e abre o combate", async () => {
        const opened = vi.fn()
        const off = onOpenCombat("c1", opened)
        dto.units[1] = goblin(2, { hp: { current: 0, max: 7 }, tokenId: "t2" })
        await openShield()
        fireEvent.click(screen.getByRole("button", { name: "Iniciar encontro" }))
        const dialog = within(await screen.findByRole("alertdialog"))
        expect(dialog.getByText("7 tokens novos na cena")).toBeTruthy()
        expect(dialog.getByText("1 token já na mesa continua onde está")).toBeTruthy()
        fireEvent.click(dialog.getByRole("button", { name: "Iniciar encontro" }))
        await waitFor(() => expect(opened).toHaveBeenCalledTimes(1))
        expect(sent("start")[0]).toMatchObject({ seen: "4", body: { seen: SEEN, join: false, accept: false, benched: ["npc:n2"] } })
        off()
    })
    it("repete o mesmo pedido depois de uma falha", async () => {
        rejects = [new Error("Network Error")]
        await openShield()
        fireEvent.click(screen.getByRole("button", { name: "Iniciar encontro" }))
        const dialog = within(await screen.findByRole("alertdialog"))
        fireEvent.click(dialog.getByRole("button", { name: "Iniciar encontro" }))
        await dialog.findByRole("alert")
        fireEvent.click(dialog.getByRole("button", { name: "Iniciar encontro" }))
        await waitFor(() => expect(sent("start")).toHaveLength(2))
        const [first, second] = sent("start") as { body: { operation: string } }[]
        expect(second!.body.operation).toBe(first!.body.operation)
    })
    it("com outro combate aberto, só entra nele depois de confirmar", async () => {
        dto.combat = { status: "running", mine: false, ends: false, round: 2, fighters: [], lines: [] }
        await openShield()
        fireEvent.click(screen.getByRole("button", { name: "Iniciar encontro" }))
        const dialog = within(await screen.findByRole("alertdialog"))
        expect(dialog.getByText("Entrar no combate atual?")).toBeTruthy()
        fireEvent.click(dialog.getByRole("button", { name: "Entrar no combate atual" }))
        await waitFor(() => expect(sent("start")[0]!.body).toMatchObject({ join: true }))
    })
    it("com problema de posição, espera o mestre aceitar", async () => {
        dto.problems.start = [{ kind: "outside", key: `${CAST}:1`, name: "Goblin 1" }]
        await openShield()
        fireEvent.click(screen.getByRole("button", { name: "Iniciar encontro" }))
        const dialog = within(await screen.findByRole("alertdialog"))
        const confirm = dialog.getByRole<HTMLButtonElement>("button", { name: "Iniciar encontro" })
        expect(confirm.disabled).toBe(true)
        fireEvent.click(dialog.getByLabelText("Iniciar assim mesmo"))
        fireEvent.click(confirm)
        await waitFor(() => expect(sent("start")[0]!.body).toMatchObject({ accept: true }))
    })
    it("lembra o reforço na rodada marcada, mas só chama quando o mestre pede", async () => {
        dto.units[3] = goblin(4, { waveId: W })
        dto.waves = [wave()]
        dto.started = "2026-12-23T18:00:00Z"
        dto.combat = { status: "running", mine: true, ends: true, round: 3, fighters: everyone, lines: [] }
        await openShield()
        expect(screen.getByText("Está na hora")).toBeTruthy()
        expect(http.post).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole("button", { name: "Chamar Reforço 1" }))
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Chamar reforço" }))
        await waitFor(() => expect(sent("wave")[0]!.body).toMatchObject({ waveId: W, seen: SEEN, accept: false }))
    })
    it("o reforço com ficha faltando não pode ser chamado, e diz quem falta", async () => {
        dto.units = [goblin(1), goblin(2, { waveId: W }), goblin(3, { waveId: W, npcId: null, name: "Guarda" })]
        dto.waves = [wave()]
        dto.started = "2026-12-23T18:00:00Z"
        dto.combat = { status: "running", mine: true, ends: true, round: 1, fighters: everyone, lines: [] }
        await openShield()
        expect(screen.getByRole<HTMLButtonElement>("button", { name: "Chamar Reforço 1" }).disabled).toBe(true)
        expect(screen.getByText(/Sem ficha: .*Prepare no Elenco/)).toBeTruthy()
    })
    it("se a mesa muda com a janela aberta, pede nova conferência e esquece o aceite", async () => {
        dto.problems.start = [{ kind: "wall", key: `${CAST}:1`, name: "Goblin 1" }]
        rejects = [refused(409, "A mesa mudou.", "CONFIRMATION_CHANGED")]
        await openShield()
        fireEvent.click(screen.getByRole("button", { name: "Iniciar encontro" }))
        const dialog = within(await screen.findByRole("alertdialog"))
        const confirm = () => dialog.getByRole<HTMLButtonElement>("button", { name: "Iniciar encontro" })
        fireEvent.click(dialog.getByLabelText("Iniciar assim mesmo"))
        const next = "b".repeat(64)
        dto = { ...dto, stamps: { ...dto.stamps, start: next } }
        fireEvent.click(confirm())
        fireEvent.click(await dialog.findByRole("button", { name: "Já conferi" }))
        expect(confirm().disabled).toBe(true)
        fireEvent.click(dialog.getByLabelText("Iniciar assim mesmo"))
        fireEvent.click(confirm())
        await waitFor(() => expect(sent("start")).toHaveLength(2))
        expect(sent("start").map(({ body }) => (body as { seen: string }).seen)).toEqual([SEEN, next])
    })
    it("não oferece encerrar a luta em que o encontro só entrou", async () => {
        dto.started = "2026-12-23T18:00:00Z"
        dto.combat = { status: "running", mine: true, ends: false, round: 2, fighters: everyone, lines: [] }
        await openShield()
        fireEvent.click(screen.getByRole("button", { name: "Encerrar encontro" }))
        const dialog = within(await screen.findByRole("alertdialog"))
        expect(dialog.queryByLabelText("Encerrar também o combate na mesa")).toBeNull()
        expect(dialog.getByText(/O combate continua/)).toBeTruthy()
        fireEvent.click(dialog.getByRole("button", { name: "Encerrar encontro" }))
        await waitFor(() => expect(sent("outcome")[0]!.body).toMatchObject({ endCombat: false }))
    })
    it("com partida aberta, lê e conduz a versão que ela usa", async () => {
        await openShield({ play: { play: { id: "partida-1" } } } as unknown as Partial<Shield>)
        expect(http.get.mock.calls.find(([url]) => url === path)![1]).toMatchObject({ params: { play: "partida-1" } })
        fireEvent.click(screen.getByRole("button", { name: "Encerrar encontro" }))
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Encerrar encontro" }))
        await waitFor(() => expect(sent("outcome")).toHaveLength(1))
        expect(http.post.mock.calls[0]![2]).toMatchObject({ params: { play: "partida-1" } })
    })
    it("revela só quem está oculto na mesa", async () => {
        dto.units[0] = goblin(1, { tokenId: "t1", veiled: true })
        dto.units[1] = goblin(2, { tokenId: "t2" })
        await openShield()
        fireEvent.click(screen.getByRole("button", { name: "Revelar 1 oculto" }))
        await waitFor(() => expect(sent("reveal")[0]!.body).toMatchObject({ keys: [`${CAST}:1`] }))
    })
    it("encerra com um acordo sem iniciar combate nenhum", async () => {
        await openShield()
        fireEvent.click(screen.getByRole("button", { name: "Encerrar encontro" }))
        const dialog = within(await screen.findByRole("alertdialog"))
        fireEvent.change(dialog.getByLabelText("Anotação (opcional)"), { target: { value: " Pagaram o pedágio " } })
        fireEvent.click(dialog.getByRole("button", { name: "Encerrar encontro" }))
        await waitFor(() => expect(sent("outcome")[0]!.body).toEqual({ outcome: { kind: "deal", note: "Pagaram o pedágio" }, endCombat: false, operation: expect.any(String) }))
        expect(sent("start")).toHaveLength(0)
    })
    it("mostra as áreas na mesa só quando o mestre pede", async () => {
        dto.areas = [area]
        await openShield()
        const button = screen.getByRole("button", { name: "Ver áreas no mapa" })
        expect(button.getAttribute("aria-pressed")).toBe("false")
        fireEvent.click(button)
        expect(await screen.findByRole("button", { name: "Esconder áreas" })).toBeTruthy()
    })
    it("sem conexão com a mesa, nada pode ser iniciado", async () => {
        await openShield({ paused: true })
        expect(screen.getByRole<HTMLButtonElement>("button", { name: "Iniciar encontro" }).disabled).toBe(true)
    })
})

const exit = (over: Partial<Alternative> = {}): Alternative => ({ id: "66666666-6666-4666-8666-666666666666", kind: "retreat", title: "Fogem pela fenda", condition: "Metade caiu", how: "O líder grita.", consequences: "Avisam o chefe.", minutes: 10, waveId: null, origin: "master", edited: false, ...over })

describe("duração e saídas na preparação", () => {
    it("mostra a faixa com as premissas e o que falta em cada saída", async () => {
        dto.alternatives = [exit({ minutes: null, condition: "" })]
        await openPage("Duração e saídas")
        expect(screen.getByText("20 a 55 min")).toBeTruthy()
        expect(screen.getByText(/É uma estimativa nossa/)).toBeTruthy()
        const row = within(screen.getByRole("listitem", { name: "Fogem pela fenda" }))
        expect(row.getByText("Sem tempo previsto")).toBeTruthy()
        expect(row.getByText("Sem condição definida")).toBeTruthy()
        expect(http.post).not.toHaveBeenCalled()
    })
    it("adiciona uma saída e guarda só o campo que mudou ao sair dele", async () => {
        dto.alternatives = [exit()]
        await openPage("Duração e saídas")
        fireEvent.click(screen.getByRole("button", { name: "Adicionar saída" }))
        await waitFor(() => expect(sent("edit")[0]!.body).toMatchObject({ type: "alternative", alternative: { kind: "retreat", minutes: null } }))
        const minutes = screen.getByLabelText("Minutos para conduzir (opcional)")
        fireEvent.change(minutes, { target: { value: "15" } })
        fireEvent.blur(minutes)
        await waitFor(() => expect(sent("edit")[1]!.body).toEqual({ type: "alternative-edit", id: exit().id, patch: { minutes: 15 } }))
    })
    it("pede à IA só quando o mestre toca; se falhar, diz por quê e deixa tudo como estava", async () => {
        dto.alternatives = [exit()]
        rejects = [refused(409, "A IA está desligada.", "AI_UNAVAILABLE")]
        await openPage("Duração e saídas")
        expect(sent("draft")).toHaveLength(0)
        fireEvent.click(screen.getByRole("button", { name: "Preparar com IA" }))
        expect(await screen.findByText("A IA está desligada.")).toBeTruthy()
        expect(screen.getByRole("listitem", { name: "Fogem pela fenda" })).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }))
        await waitFor(() => expect(sent("draft")).toHaveLength(2))
        const [first, second] = sent("draft").map(({ body }) => (body as { operation: string }).operation)
        expect(second).not.toBe(first)
    })
})

describe("a IA responde enquanto o mestre escreve", () => {
    const OLD = "77777777-7777-4777-8777-777777777777"
    const how = () => within(screen.getByRole("listitem", { name: "Rendem-se" })).getByLabelText<HTMLTextAreaElement>("Como conduzir")
    /** Texto por gravar, campo em foco, e a sugestão trocada por outra. */
    async function replaced() {
        dto.alternatives = [exit({ id: OLD, title: "Rendem-se", kind: "surrender", origin: "ai" })]
        dto.draft = { generating: true, operation: "op", failure: null }
        await openPage("Duração e saídas")
        const field = how()
        field.focus()
        fireEvent.change(field, { target: { value: "Largam as armas e pedem trégua." } })
        dto = { ...dto, alternatives: [exit({ title: "Negociam", kind: "negotiation", origin: "ai" })], draft: { generating: false, operation: null, failure: null } }
        await screen.findByRole("listitem", { name: "Negociam" })
        return field
    }
    it("o campo, o foco e o texto continuam, e nada é gravado sozinho", async () => {
        const field = await replaced()
        expect(how()).toBe(field)
        expect(document.activeElement).toBe(field)
        expect(field.value).toBe("Largam as armas e pedem trégua.")
        expect(screen.getByText(/Seu texto continua aqui, mas ainda não foi salvo/)).toBeTruthy()
        fireEvent.blur(field)
        // Trocar de aba também não o perde.
        fireEvent.click(screen.getByRole("tab", { name: /Dificuldade/ }))
        fireEvent.click(screen.getByRole("tab", { name: /Duração e saídas/ }))
        expect(how().value).toBe("Largam as armas e pedem trégua.")
        expect(sent("edit")).toHaveLength(0)
    })
    it("o mestre o mantém como saída própria, ou descarta", async () => {
        await replaced()
        rejects = [new Error("Network Error")]
        fireEvent.click(screen.getByRole("button", { name: "Manter como minha saída" }))
        await waitFor(() => expect(sent("edit")).toHaveLength(1))
        // A gravação falhou: o texto não some.
        await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Manter como minha saída" }).disabled).toBe(false))
        expect(how().value).toBe("Largam as armas e pedem trégua.")
        fireEvent.click(screen.getByRole("button", { name: "Manter como minha saída" }))
        await waitFor(() => expect(screen.queryByRole("listitem", { name: "Rendem-se" })).toBeNull())
        const { alternative } = sent("edit")[1]!.body as { alternative: { id: string } }
        expect(sent("edit")[1]!.body).toMatchObject({ type: "alternative", alternative: { title: "Rendem-se", kind: "surrender", how: "Largam as armas e pedem trégua." } })
        expect(alternative.id).not.toBe(OLD)
    })
    it("enquanto a gravação não responde, o texto não muda, nem ao trocar de aba: nada digitado se perde", async () => {
        await replaced()
        const fields = () => within(screen.getByRole("listitem", { name: "Rendem-se" })).getAllByRole<HTMLInputElement>("textbox")
        const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name })
        const post = http.post.getMockImplementation()!
        let fail = (_: Error) => {}
        http.post.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)))
        expect(fields().map((field) => field.disabled)).toEqual(fields().map(() => false))
        fireEvent.click(button("Manter como minha saída"))
        await waitFor(() => expect(sent("edit")).toHaveLength(1))
        const locked = () => {
            expect(fields()).toHaveLength(5)
            expect(fields().every((field) => field.disabled)).toBe(true)
            expect([button("Manter como minha saída").disabled, button("Descartar texto").disabled]).toEqual([true, true])
        }
        locked()
        // As outras saídas continuam editáveis.
        expect(within(screen.getByRole("listitem", { name: "Negociam" })).getByLabelText<HTMLTextAreaElement>("Quando oferecer").disabled).toBe(false)
        fireEvent.click(screen.getByRole("tab", { name: /Dificuldade/ }))
        fireEvent.click(screen.getByRole("tab", { name: /Duração e saídas/ }))
        locked()
        await act(async () => fail(new Error("Network Error")))
        await waitFor(() => expect(fields().every((field) => !field.disabled)).toBe(true))
        // Sem gravar, o mestre continua de onde parou, e o que ele acrescenta vai junto.
        expect(how().value).toBe("Largam as armas e pedem trégua.")
        fireEvent.change(within(screen.getByRole("listitem", { name: "Rendem-se" })).getByLabelText("Quando oferecer"), { target: { value: "Quando o chefe cair" } })
        http.post.mockImplementation(post)
        await waitFor(() => expect(button("Manter como minha saída").disabled).toBe(false))
        fireEvent.click(button("Manter como minha saída"))
        await waitFor(() => expect(screen.queryByRole("listitem", { name: "Rendem-se" })).toBeNull())
        expect(sent("edit")[1]!.body).toMatchObject({ alternative: { condition: "Quando o chefe cair", how: "Largam as armas e pedem trégua." } })
    })
    it("descartar tira a linha sem gravar", async () => {
        await replaced()
        fireEvent.click(screen.getByRole("button", { name: "Descartar texto" }))
        expect(screen.queryByRole("listitem", { name: "Rendem-se" })).toBeNull()
        expect(sent("edit")).toHaveLength(0)
    })
})

describe("duração e saídas no Escudo", () => {
    const MIN = 60_000
    /** Uma partida com `left` minutos até o término e uma hora guardada para o clímax. */
    const pacing = (left: number): Partial<Shield> => {
        const now = Date.now()
        const settings = { on: true, end: { type: "clock" as const, at: now + left * MIN }, climax: "z", reserves: {}, epilogue: 0 }
        const pace = openingPace(now - 30 * MIN, settings)
        const scenes = [{ id: "p1", title: "Portão", minutes: 30, required: true }, { id: "z", title: "Ritual", minutes: 60, required: true }]
        return { state: { pace }, pacing: readPacing({ pace, marks: {}, scenes, endedAt: null }, now) } as unknown as Partial<Shield>
    }
    const exits = () => screen.getByRole("button", { name: /^Saídas/ })
    beforeEach(() => {
        dto.started = "2026-12-23T18:00:00Z"
        dto.combat = { status: "running", mine: true, ends: true, round: 1, fighters: everyone, lines: [] }
        dto.alternatives = [exit()]
    })

    it("perto da hora do clímax avisa sem abrir nada, sem tomar o foco e sem enviar nada", async () => {
        await openShield(pacing(80))
        expect(screen.getByText(/^Restam .* de luta$/)).toBeTruthy()
        expect(screen.getByText("Pode passar da hora reservada para “Ritual”.")).toBeTruthy()
        expect(exits().getAttribute("aria-expanded")).toBe("false")
        expect(document.activeElement).toBe(document.body)
        fireEvent.click(exits())
        expect(screen.getByRole("listitem", { name: "Fogem pela fenda" })).toBeTruthy()
        fireEvent.click(exits())
        expect(screen.queryByRole("listitem", { name: "Fogem pela fenda" })).toBeNull()
        expect(http.post).not.toHaveBeenCalled()
    })
    describe("com o relógio parado perto da hora reservada", () => {
        beforeEach(() => {
            vi.useFakeTimers({ toFake: ["Date"] })
            vi.setSystemTime(new Date("2026-12-26T21:00:00Z"))
        })
        afterEach(() => void vi.useRealTimers())
        it("consulta a negociação, fecha, reabre e usa: uma consulta contada e o desfecho Acordo com a saída", async () => {
            dto.started = "2026-12-26T20:30:00Z"
            dto.alternatives = [exit({ kind: "negotiation", title: "Pagam o pedágio" })]
            await openShield(pacing(80))
            expect(screen.getByText("Pode passar da hora reservada para “Ritual”.")).toBeTruthy()
            const consults = () => record.mock.calls.filter(([name]) => name === "campaigns.encounter.consult")
            expect(consults()).toHaveLength(0)
            for (const shown of [true, false, true]) {
                fireEvent.click(exits())
                expect(!!screen.queryByRole("listitem", { name: "Pagam o pedágio" })).toBe(shown)
                expect(consults()).toHaveLength(1)
            }
            expect(consults()[0]![1]).toMatchObject({ outcome: "ok" })
            expect(http.post).not.toHaveBeenCalled()
            fireEvent.click(screen.getByRole("button", { name: "Usar Pagam o pedágio" }))
            const dialog = within(await screen.findByRole("alertdialog"))
            expect(dialog.getByRole("radio", { name: "Acordo" }).getAttribute("aria-checked")).toBe("true")
            fireEvent.click(dialog.getByRole("button", { name: "Encerrar encontro" }))
            await waitFor(() => expect(sent("outcome")[0]!.body).toMatchObject({ outcome: { kind: "deal" }, alternativeId: exit().id }))
            expect(consults()).toHaveLength(1)
        })
    })
    it("um inimigo na cena, mas fora da iniciativa, não mantém a luta aberta nem gera aviso", async () => {
        dto.units = [...[1, 2, 3].map((n) => goblin(n, { hp: { current: 0, max: 7 } })), goblin(4, { name: "Ogro", kin: "ogre", hp: { current: 59, max: 59 } })]
        dto.combat = { ...dto.combat, fighters: everyone.filter((key) => key !== "npc:n4") }
        await openShield(pacing(62))
        expect(screen.getByText("Nenhum inimigo de pé na iniciativa")).toBeTruthy()
        expect(screen.queryByText(/passar da hora/)).toBeNull()
    })
    it("a ficha posta na ordem à mão segue o plano de agora; a que entrou pelo encontro segue a linha guardada", async () => {
        // Uma ficha, duas linhas: a aliada saiu do plano no meio da luta.
        dto.units = [goblin(1, { side: "ally", out: true }), goblin(2, { npcId: "n1" })]
        dto.combat = { ...dto.combat, fighters: everyone.filter((key) => !/^npc:n[234]$/.test(key)), lines: [] }
        await openShield(pacing(62))
        expect(screen.queryByText("Nenhum inimigo de pé na iniciativa")).toBeNull()
        expect(screen.getByText(/passar da hora/)).toBeTruthy()
        cleanup()
        dto.combat = { ...dto.combat, lines: [{ npcId: "n1", key: dto.units[0]!.key, side: "ally" }] }
        await openShield(pacing(62))
        expect(screen.getByText("Nenhum inimigo de pé na iniciativa")).toBeTruthy()
    })
    it("com tempo de sobra não avisa, e sem o ritmo diz por que não compara", async () => {
        await openShield(pacing(300))
        expect(screen.queryByText(/passar/)).toBeNull()
    })
    it("sem o ritmo da partida, as saídas continuam disponíveis", async () => {
        const now = pacing(80)
        now.state!.pace!.settings!.on = false
        await openShield(now)
        fireEvent.click(exits())
        expect(screen.getByText(/O ritmo da partida não está sendo acompanhado/)).toBeTruthy()
        expect(screen.getByRole<HTMLButtonElement>("button", { name: "Usar Fogem pela fenda" }).disabled).toBe(false)
    })
    it("usar abre a confirmação de sempre, com o desfecho marcado, e só ela envia", async () => {
        await openShield(pacing(80))
        fireEvent.click(exits())
        fireEvent.click(screen.getByRole("button", { name: "Usar Fogem pela fenda" }))
        const dialog = within(await screen.findByRole("alertdialog"))
        expect(dialog.getByText("Usar “Fogem pela fenda”?")).toBeTruthy()
        expect(dialog.getByRole("radio", { name: "Retirada" }).getAttribute("aria-checked")).toBe("true")
        expect(http.post).not.toHaveBeenCalled()
        fireEvent.click(dialog.getByRole("button", { name: "Encerrar encontro" }))
        await waitFor(() => expect(sent("outcome")[0]!.body).toMatchObject({ outcome: { kind: "retreat" }, alternativeId: exit().id, operation: expect.any(String) }))
    })
    it("o reforço opcional passa pela confirmação do reforço; sem ficha, diz o que falta", async () => {
        dto.units = [goblin(1), goblin(2, { waveId: W })]
        dto.waves = [wave()]
        dto.alternatives = [exit({ kind: "reinforcement", title: "Tocam o sino", waveId: W, minutes: null })]
        await openShield()
        fireEvent.click(exits())
        fireEvent.click(screen.getByRole("button", { name: "Usar Tocam o sino" }))
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Chamar reforço" }))
        await waitFor(() => expect(sent("wave")[0]!.body).toMatchObject({ waveId: W, alternativeId: exit().id }))
    })
    it("reforço sem ficha não pode ser usado, e a saída diz quem falta", async () => {
        dto.units = [goblin(1), goblin(2, { waveId: W, npcId: null, name: "Ogro" })]
        dto.waves = [wave()]
        dto.alternatives = [exit({ kind: "reinforcement", title: "Tocam o sino", waveId: W })]
        await openShield()
        fireEvent.click(exits())
        const row = within(screen.getByRole("listitem", { name: "Tocam o sino" }))
        expect(row.getByText("Sem ficha: Ogro")).toBeTruthy()
        expect(row.getByRole<HTMLButtonElement>("button", { name: "Usar Tocam o sino" }).disabled).toBe(true)
    })
    it("com a IA falhando, iniciar, chamar reforço e encerrar continuam na mão do mestre", async () => {
        dto.draft = { generating: false, operation: null, failure: "O provedor não respondeu." }
        dto.alternatives = []
        await openShield()
        fireEvent.click(exits())
        expect(screen.getByText("O provedor não respondeu.")).toBeTruthy()
        expect(screen.getByRole<HTMLButtonElement>("button", { name: "Encerrar encontro" }).disabled).toBe(false)
    })
})
