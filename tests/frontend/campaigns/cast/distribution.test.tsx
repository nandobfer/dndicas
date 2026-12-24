/** @vitest-environment happy-dom */
import { act } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import type { DistributionDto, DistributionSceneDto, OccurrenceDto, PlacementEstimateDto } from "@/features/campaigns/cast/distribution/dto"
import { rowActions, sceneGroups, shownOnPublish, summaryText } from "@/features/campaigns/cast/distribution/view"
import type { CastDto } from "@/features/campaigns/cast/dto"
import { CastPage } from "@/features/campaigns/components/preparation/cast/CastPage"
import type { PreparationNavigation } from "@/features/campaigns/components/preparation/preparation-navigation"
import type { Campaign } from "@/features/campaigns/types"
import { parsePreparation, PREPARATION_START, preparationQuery } from "@/features/campaigns/world/links"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
const map = vi.hoisted(() => ({ tool: undefined as undefined | { start: (p: object, e: object) => boolean; move: (p: object, e: object) => void; finish: (p: object, e: object) => void } }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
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
const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
const campaign = { id: "c1", me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign
const path = "/campaigns/c1/cast/s1"

const scene = (over: Partial<DistributionSceneDto> = {}): DistributionSceneDto => ({ id: "ponte", name: "Ponte", image: "/mapa", width: 1000, height: 1000, grid: { enabled: true, snap: true, x: 0, y: 0, size: 100, rotation: 0, color: "#fff", opacity: 0.5 } as never, live: true, blocked: null, planned: true, others: [], eligible: 2, analysis: null, ...over })
const token = (id: string, over = {}) => ({ id, position: { x: 250, y: 250 }, side: 1, hidden: true, live: false, ...over })
const row = (name: string, over: Partial<OccurrenceDto> = {}): OccurrenceDto => ({ key: `${name}:1:a`, castId: name, name, npcId: name, image: null, placeId: "a", sceneId: "ponte", situation: "placed", reason: null, notes: [], decision: null, encounter: false, pinned: false, proposal: null, left: [], token: token(`t-${name}`), ...over })
const waiting = () => row("Vela", { placeId: "b", sceneId: null, situation: "waiting-map", reason: "map", token: null })

let dto: DistributionDto
let estimate: PlacementEstimateDto
let rejects: Record<string, Error>
const go = vi.fn()
const member = { id: "mira", revision: 2, name: "Mira", places: [], listed: true, person: true, keep: false, count: 1, scripted: 1, entry: null, doubt: null, sheet: { choice: { kind: "ai" }, guidance: "", state: "idle", failure: null, rewriting: false, creature: null }, image: { kind: "none", chosen: false, assetId: null, prompt: "", state: "idle", failure: null, retryAt: null, url: null, catalog: false }, token: { name: null, side: null, hidden: true, size: 1 }, control: { memberId: null, permissions: { read: false, edit: false, move: false } }, hp: "average", sheets: [{ n: 1, state: "pending", npcId: null, name: "Mira", hp: null, image: null, scenes: [] }], trace: [], warnings: [], suggestion: [], review: false, spent: [], busy: false }
const cast = { campaignId: "c1", sessionId: "s1", canEdit: true, ai: { available: true, reason: null }, members: [member], scenes: [], players: [], sources: {} } as unknown as CastDto
const posts = () => http.post.mock.calls.map(([url, body]) => [String(url).replace(`${path}/`, ""), body])
const sent = (action: string) => posts().flatMap(([url, body]) => (url === `distribution/${action}` ? [body] : []))
const show = async (castScenes = true) => {
    renderWithQueryClient(<CastPage campaign={campaign} navigation={{ go, location: { ...PREPARATION_START, cast: true, castScenes } } as unknown as PreparationNavigation} sessionId="s1" title={null} />)
    await screen.findByText(castScenes ? "Elenco nas cenas" : "Elenco da mesa")
}
const line = (name: string) => within(screen.getAllByTestId("occurrence").find((item) => within(item).queryByText(name))!)

beforeEach(() => {
    vi.clearAllMocks()
    map.tool = undefined
    rejects = {}
    estimate = { model: "openai/m", scenes: [{ sceneId: "ponte", name: "Ponte", people: 2, quote: "q1", reused: false, usd: 0.03 }], usd: 0.03 }
    dto = {
        campaignId: "c1", sessionId: "s1", canEdit: true, busy: false, failed: false,
        ai: { available: true, reason: null, model: "openai/m", wanted: false },
        places: [{ id: "a", title: "Travessia", sceneId: "ponte" }, { id: "b", title: "Vila", sceneId: null }],
        scenes: [scene()],
        occurrences: [row("Mira", { notes: ["script"] }), row("Goblin", { encounter: true, pinned: true, token: token("t-Goblin", { position: { x: 650, y: 650 } }) }), waiting()],
    }
    http.get.mockImplementation(async (url: string) => ok(url.endsWith("/distribution") ? dto : cast))
    http.post.mockImplementation(async (url: string) => {
        const refusal = Object.entries(rejects).find(([end]) => url.endsWith(end))
        if (refusal) throw refusal[1]
        if (url === `${path}/estimate`) return ok({ participants: 1, sheets: 1, records: 0, writes: 1, usd: 0.01, images: 0, quota: 10 })
        if (url.endsWith("/estimate")) return ok(estimate)
        return ok(url.includes("/distribution/") ? dto : cast)
    })
})

describe("elenco nas cenas", () => {
    it.each([["a", "b"], ["b", "a"]])("o token com posição marcada no encontro não oferece Mover em nenhuma das linhas dele (%s, %s)", async (told, fought) => {
        const shared = token("t-Mira")
        dto.occurrences = [row("Mira", { placeId: told, token: shared }), row("Mira", { key: "Mira:1:b", placeId: fought, encounter: true, pinned: true, token: shared }), row("Vela")]
        await show()
        expect(screen.getAllByTestId("occurrence")).toHaveLength(3)
        expect(screen.getAllByRole("button", { name: /Mover no mapa/ }).map((item) => item.getAttribute("aria-label"))).toEqual(["Mover no mapa: Vela"])
        fireEvent.click(line("Vela").getByRole("button", { name: "Mover no mapa: Vela" }))
        await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("Mover Vela para a esquerda"))
    })
    it("o mapa anterior de uma partida mostra a sobra sem oferecer tirá-la", async () => {
        dto.scenes = [scene(), scene({ id: "antiga", name: "Praça", blocked: "playing" })]
        dto.occurrences = [row("Mira", { notes: ["left"], left: [{ sceneId: "antiga", live: false }] })]
        await show()
        expect(line("Mira").getByText(/Ficou também em “Praça”/)).toBeTruthy()
        expect(line("Mira").queryByRole("button", { name: /Tirar de Praça/ })).toBeNull()
        expect(line("Mira").getByRole("button", { name: /Manter em Praça/ })).toBeTruthy()
    })
    it("resume, agrupa por cena e diz por que cada um está assim", async () => {
        await show()
        expect(screen.getByText(/2 em cena · 1 aguarda mapa/)).toBeTruthy()
        expect(line("Mira").getByText(/entrou oculto até você conferir/)).toBeTruthy()
        expect(line("Vela").getByText("Ligue um mapa a esta cena do roteiro.")).toBeTruthy()
        fireEvent.click(within(screen.getByRole("region", { name: "Vila" })).getByRole("button", { name: "Ligar mapa no roteiro" }))
        expect(go).toHaveBeenCalledWith({ cast: false, castScenes: false })
        // Abrir a tela não distribui nem chama a IA.
        expect(http.post).not.toHaveBeenCalled()
    })
    it("filtra pela situação", async () => {
        await show()
        fireEvent.click(screen.getByRole("radio", { name: "Aguardando (1)" }))
        expect(screen.getAllByTestId("occurrence")).toHaveLength(1)
        expect(line("Vela")).toBeTruthy()
        fireEvent.click(screen.getByRole("radio", { name: "Para revisar (0)" }))
        expect(screen.getByText("Ninguém nesta situação.")).toBeTruthy()
    })
    it("distribui a sessão ou só uma cena", async () => {
        dto.scenes = [scene({ blocked: "open" })]
        await show()
        expect(screen.getByText(/A cena está aberta na mesa/)).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Distribuir elenco" }))
        await waitFor(() => expect(sent("run")).toEqual([{ sceneId: null }]))
        await waitFor(() => expect((screen.getByRole("button", { name: "Distribuir aqui: Ponte" }) as HTMLButtonElement).disabled).toBe(false))
        fireEvent.click(screen.getByRole("button", { name: "Distribuir aqui: Ponte" }))
        await waitFor(() => expect(sent("run")).toEqual([{ sceneId: null }, { sceneId: "ponte" }]))
    })
    it("muda um participante sem mexer nos outros, e o do encontro só pelo encontro", async () => {
        await show()
        expect(line("Goblin").queryByRole("button", { name: /Deixar visível/ })).toBeNull()
        fireEvent.click(line("Mira").getByRole("button", { name: "Deixar visível: Mira" }))
        await waitFor(() => expect(sent("edit")).toEqual([{ type: "hide", key: "Mira:1:a", hidden: false }]))
        await waitFor(() => expect((line("Mira").getByRole("button", { name: "Deixar fora: Mira" }) as HTMLButtonElement).disabled).toBe(false))
        fireEvent.click(line("Mira").getByRole("button", { name: "Deixar fora: Mira" }))
        await waitFor(() => expect(sent("edit").at(-1)).toEqual({ type: "out", key: "Mira:1:a" }))
    })
    it("arrasta no mapa para a casa mais próxima e recusa quem tem posição marcada no encontro", async () => {
        await show()
        await waitFor(() => expect(map.tool).toBeTruthy())
        act(() => {
            map.tool!.start({ x: 250, y: 250 }, {})
            map.tool!.move({ x: 460, y: 340 }, {})
            map.tool!.finish({ x: 460, y: 340 }, { shiftKey: false })
        })
        await waitFor(() => expect(sent("edit")).toEqual([{ type: "move", key: "Mira:1:a", position: { x: 450, y: 350 } }]))
        act(() => {
            map.tool!.start({ x: 650, y: 650 }, {})
            map.tool!.move({ x: 850, y: 850 }, {})
            map.tool!.finish({ x: 850, y: 850 }, { shiftKey: false })
        })
        expect(await screen.findByText(/Escolhido: Goblin. Não muda por aqui/)).toBeTruthy()
        expect(sent("edit")).toHaveLength(1)
    })
    it("move com botões, para quem não arrasta", async () => {
        await show()
        await waitFor(() => expect(map.tool).toBeTruthy())
        act(() => {
            map.tool!.start({ x: 250, y: 250 }, {})
            map.tool!.finish({ x: 250, y: 250 }, {})
        })
        fireEvent.click(await screen.findByRole("button", { name: "Mover Mira para a direita" }))
        await waitFor(() => expect(sent("edit")).toEqual([{ type: "move", key: "Mira:1:a", position: { x: 350, y: 250 } }]))
    })
    it("escolhe e move só com o teclado, desde o mapa fechado", async () => {
        await show()
        fireEvent.click(screen.getByRole("button", { name: "Fechar mapa" }))
        expect(screen.queryByTestId("mapa")).toBeNull()
        // O do encontro não muda por aqui, e não oferece.
        expect(line("Goblin").queryByRole("button", { name: /Mover no mapa/ })).toBeNull()
        // Botão nativo e focável: Enter e Espaço acionam o clique.
        const press = () => {
            const button = document.activeElement as HTMLButtonElement
            expect([button.tagName, button.disabled, button.tabIndex]).toEqual(["BUTTON", false, 0])
            fireEvent.click(button)
        }
        line("Mira").getByRole("button", { name: "Mover no mapa: Mira" }).focus()
        press()
        expect(await screen.findByTestId("mapa")).toBeTruthy()
        expect(line("Mira").getByRole("button", { name: "Mover no mapa: Mira" }).getAttribute("aria-pressed")).toBe("true")
        await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("Mover Mira para a esquerda"))
        press()
        await waitFor(() => expect(sent("edit")).toEqual([{ type: "move", key: "Mira:1:a", position: { x: 150, y: 250 } }]))
    })
    it("mostra o token que ficou no mapa anterior, abre os dois mapas e deixa resolver", async () => {
        dto.scenes.push(scene({ id: "antiga", name: "Ponte velha", eligible: 0 }))
        dto.occurrences[0] = row("Mira", { notes: ["left"], left: [{ sceneId: "antiga", live: false }] })
        await show()
        expect(line("Mira").getByText("Ficou também em “Ponte velha”.")).toBeTruthy()
        expect(screen.getByRole("region", { name: "Mapa de Ponte" })).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Abrir mapa anterior: Ponte velha" }))
        expect(screen.getByRole("region", { name: "Mapa de Ponte velha" })).toBeTruthy()
        fireEvent.click(line("Mira").getByRole("button", { name: "Tirar de Ponte velha: Mira" }))
        await waitFor(() => expect(sent("edit")).toEqual([{ type: "left", key: "Mira:1:a", sceneId: "antiga", keep: false }]))
    })
    it("em partida ou só de consulta, não oferece mudança", async () => {
        dto.scenes = [scene({ blocked: "playing" })]
        await show()
        expect(line("Mira").queryAllByRole("button")).toHaveLength(0)
        expect(screen.queryByRole("button", { name: /Distribuir aqui/ })).toBeNull()
        expect((screen.getByRole("button", { name: "Posicionar com IA…" }) as HTMLButtonElement).disabled).toBe(true)
    })
    it("explica a falha ao abrir", async () => {
        http.get.mockImplementation(async (url: string) => {
            if (url.endsWith("/distribution")) throw refused(502, "Distribuição indisponível.", "X")
            return ok(cast)
        })
        renderWithQueryClient(<CastPage campaign={campaign} navigation={{ go, location: { ...PREPARATION_START, cast: true, castScenes: true } } as unknown as PreparationNavigation} sessionId="s1" title={null} />)
        expect(await screen.findByText("Distribuição indisponível.")).toBeTruthy()
    })
})

describe("posicionar com IA", () => {
    it("mostra o custo antes e só então envia, com o modelo que o mestre viu", async () => {
        await show()
        fireEvent.click(screen.getByRole("button", { name: "Posicionar com IA…" }))
        const dialog = within(await screen.findByTestId("cast-placement"))
        expect(await dialog.findByText(/1 análise nova\. Custo estimado: US\$\s0,03/)).toBeTruthy()
        expect(sent("analyse")).toHaveLength(0)
        fireEvent.click(dialog.getByRole("button", { name: "Posicionar" }))
        await waitFor(() => expect(sent("analyse")).toEqual([{ scenes: [{ id: "ponte", quote: "q1" }], model: "openai/m" }]))
        await waitFor(() => expect(screen.queryByTestId("cast-placement")).toBeNull())
    })
    it("sem preço conhecido, diz isso; sem cena escolhida ou sem estimativa, não deixa enviar", async () => {
        estimate.scenes[0]!.usd = null
        await show()
        fireEvent.click(screen.getByRole("button", { name: "Posicionar com IA…" }))
        const dialog = within(await screen.findByTestId("cast-placement"))
        expect(await dialog.findByText(/Não há como estimar o custo com o modelo escolhido/)).toBeTruthy()
        fireEvent.click(dialog.getByRole("checkbox", { name: "Ponte" }))
        expect(dialog.getByText("Escolha ao menos uma cena com participantes.")).toBeTruthy()
        expect((dialog.getByRole("button", { name: "Posicionar" }) as HTMLButtonElement).disabled).toBe(true)
    })
    it("mostra o andamento e deixa parar", async () => {
        dto = { ...dto, busy: true, scenes: [scene({ analysis: { state: "sent", failure: null, stale: false, reused: false, missing: 0, usd: null } })] }
        await show()
        expect(screen.getByText("A IA está analisando esta cena…")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Parar" }))
        await waitFor(() => expect(sent("stop")).toHaveLength(1))
    })
    it("com falha ou resultado vencido, oferece calcular de novo sem repetir sozinha", async () => {
        dto.scenes = [scene({ analysis: { state: "failed", failure: "A análise parou depois do envio. Ela pode ter sido cobrada.", stale: false, reused: false, missing: 0, usd: null } })]
        await show()
        expect(screen.getByText(/Ela pode ter sido cobrada/)).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Calcular de novo…" }))
        expect(await screen.findByTestId("cast-placement")).toBeTruthy()
        expect(sent("analyse")).toHaveLength(0)
    })
    it("se a cena mudou depois da estimativa, mantém a janela e refaz a conta", async () => {
        rejects = { "/analyse": refused(409, "A cena mudou depois da estimativa.", "ESTIMATE_CHANGED") }
        await show()
        fireEvent.click(screen.getByRole("button", { name: "Posicionar com IA…" }))
        const dialog = within(await screen.findByTestId("cast-placement"))
        await dialog.findByText(/Custo estimado: US\$\s0,03/)
        estimate = { ...estimate, scenes: [{ ...estimate.scenes[0]!, quote: "q2", usd: 0.07 }], usd: 0.07 }
        fireEvent.click(dialog.getByRole("button", { name: "Posicionar" }))
        expect(await dialog.findByText(/Custo estimado: US\$\s0,07/)).toBeTruthy()
        rejects = {}
        fireEvent.click(dialog.getByRole("button", { name: "Posicionar" }))
        await waitFor(() => expect(sent("analyse").at(-1)).toEqual({ scenes: [{ id: "ponte", quote: "q2" }], model: "openai/m" }))
    })
    it("com resposta parcial, diz quem faltou e oferece completar", async () => {
        dto.scenes = [scene({ eligible: 1, analysis: { state: "done", failure: null, stale: false, reused: false, missing: 1, usd: 0.02 } })]
        dto.occurrences[0] = row("Mira", { notes: ["unread"] })
        await show()
        expect(screen.getByText(/A IA deixou 1 participante sem resposta/)).toBeTruthy()
        expect(line("Mira").getByText(/não deu uma resposta que servisse/)).toBeTruthy()
        expect(screen.getByRole("button", { name: "Calcular de novo…" })).toBeTruthy()
    })
    it("sem certeza, o mestre decide", async () => {
        dto.occurrences[0] = row("Mira", { situation: "review", reason: "unsure", proposal: { presence: "away", reason: "Ele mora atrás da porta.", sure: false } })
        await show()
        expect(line("Mira").getByText(/está fora deste lugar\. Ele mora atrás da porta/)).toBeTruthy()
        fireEvent.click(line("Mira").getByRole("button", { name: "Manter em cena: Mira" }))
        await waitFor(() => expect(sent("edit")).toEqual([{ type: "in", key: "Mira:1:a" }]))
    })
})

describe("ao preparar o elenco", () => {
    const open = async () => {
        await show(false)
        fireEvent.click(screen.getByRole("button", { name: "Preparar 1" }))
        const dialog = within(await screen.findByTestId("cast-prepare"))
        await dialog.findByRole("checkbox", { name: "Posicionar com IA nas cenas" })
        await dialog.findByText(/Custo estimado das fichas/)
        return dialog
    }
    const start = async (dialog: Awaited<ReturnType<typeof open>>) => {
        await waitFor(() => expect((dialog.getByRole("button", { name: "Preparar" }) as HTMLButtonElement).disabled).toBe(false))
        fireEvent.click(dialog.getByRole("button", { name: "Preparar" }))
    }
    it("vem desmarcada e não autoriza a IA", async () => {
        const dialog = await open()
        expect((dialog.getByRole("checkbox", { name: /Posicionar com IA/ }) as HTMLInputElement).checked).toBe(false)
        await start(dialog)
        await waitFor(() => expect(posts().map(([url]) => url)).toContain("prepare"))
        expect(sent("auto")).toEqual([{ model: null }])
    })
    it("marcada, mostra o custo e autoriza antes de preparar", async () => {
        const dialog = await open()
        fireEvent.click(dialog.getByRole("checkbox", { name: /Posicionar com IA/ }))
        expect(await dialog.findByText(/1 análise nova\. Custo estimado: US\$\s0,03/)).toBeTruthy()
        await start(dialog)
        await waitFor(() => expect(posts().map(([url]) => url).filter((url) => !String(url).endsWith("estimate"))).toEqual(["distribution/auto", "prepare"]))
        expect(sent("auto")).toEqual([{ model: "openai/m" }])
    })
    it("lembra a última escolha e retira a autorização se o preparo é recusado", async () => {
        dto.ai.wanted = true
        rejects = { "/prepare": refused(409, "O elenco mudou em outra janela.", "REVISION_CONFLICT") }
        const dialog = await open()
        await start(dialog)
        await waitFor(() => expect(sent("auto")).toEqual([{ model: "openai/m" }, { model: null }]))
        expect((dialog.getByRole("checkbox", { name: /Posicionar com IA/ }) as HTMLInputElement).checked).toBe(true)
    })
})

describe("leitura", () => {
    it("conta uma vez o token que serve a duas cenas do roteiro no mesmo mapa", () => {
        const rows = [row("Mira"), row("Mira", { key: "Mira:1:b", placeId: "b" })]
        expect(summaryText(rows)).toBe("1 em cena")
        const groups = sceneGroups({ ...dto, occurrences: rows })
        expect(groups).toHaveLength(1)
        expect(groups[0]!.places).toEqual(["Travessia", "Vila"])
    })
    it("avisa quem aparece ao publicar, sem contar quem espera o encontro", () => {
        const seen = { token: token("x", { hidden: false }) }
        expect(shownOnPublish([row("Mira", seen), row("Goblin", { token: token("y", { hidden: false }), encounter: true }), row("Vela"), row("Tom", { token: token("z", { hidden: false, live: true }) })])).toEqual(["Mira"])
    })
    it("oferece só o que o servidor aceita", () => {
        expect(rowActions(row("a", { token: token("t", { live: true }) }), scene())).toEqual([])
        expect(rowActions(row("a", { situation: "out", reason: "removed", token: null }), scene())).toEqual(["in", "auto"])
        expect(rowActions(row("a", { situation: "review", reason: "conflict" }), scene())).toEqual([])
    })
    it("guarda a aba aberta no endereço", () => {
        const location = parsePreparation(new URLSearchParams("?area=sessoes&roteiro=00000000-0000-4000-8000-000000000001&elenco=cenas"))
        expect([location.cast, location.castScenes]).toEqual([true, true])
        expect(preparationQuery(location)).toContain("elenco=cenas")
    })
})
