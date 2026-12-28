/** @vitest-environment happy-dom */
import { useLayoutEffect, useRef } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SceneEditorWindow } from "@/features/campaigns/components/scenes/SceneEditorWindow"
import { TokenWorkspace } from "@/features/campaigns/components/tokens/TokenWorkspace"
import { useTokenInteraction } from "@/features/campaigns/hooks/useTokenInteraction"
import { COMPACT_QUERY } from "@/features/campaigns/hooks/useTableLayout"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { TableContext, TableSession } from "@/features/campaigns/table/realtime/session"
import { newToken, type Board, type View } from "@/features/campaigns/tokens/schema"
import { fragments } from "@/features/campaigns/vision/reconciliation"
import type { SceneView } from "@/features/campaigns/vision/scene"
import type { Scene } from "@/features/campaigns/scenes/schema"
import type { Campaign } from "@/features/campaigns/types"

const m = vi.hoisted(() => ({
    get: vi.fn(), post: vi.fn(), error: vi.fn(),
    hold: { current: undefined as undefined | ((p: { x: number; y: number }) => boolean) },
    sockets: [] as { onStateless: (m: { payload: string }) => void; onClose: () => void; destroy: () => void }[],
}))
vi.mock("@/lib/api", () => ({ api: { get: m.get, post: m.post }, unwrapApi: (x: unknown) => x, apiErrorMessage: (_: unknown, text: string) => text }))
vi.mock("sonner", () => ({ toast: { error: m.error, warning: vi.fn(), success: vi.fn() } }))
vi.mock("@/features/campaigns/hooks/usePreparation", () => ({ usePreparation: () => ({ rows: [], query: {} }) }))
vi.mock("@/features/campaigns/hooks/useCampaignPlaces", () => ({ useCampaignPlaces: () => ({ items: [], ready: true }) }))
vi.mock("@/features/campaigns/hooks/useCampaignMaps", () => ({ useCampaignMaps: () => ({ q: "", list: { data: { items: [] } } }) }))
vi.mock("@/features/campaigns/hooks/useTokenRealtime", () => ({ useTokenRealtime: () => ({ frames: [] }) }))
vi.mock("@/features/campaigns/hooks/useTokenInteraction", () => ({ useTokenInteraction: vi.fn() }))
vi.mock("@hocuspocus/provider", () => ({
    HocuspocusProvider: class {
        destroy = vi.fn()
        sendStateless = vi.fn()
        onStateless: (m: { payload: string }) => void
        onClose: () => void
        constructor(options: { onStateless: (m: { payload: string }) => void; onClose: () => void }) {
            this.onStateless = options.onStateless
            this.onClose = options.onClose
            m.sockets.push(this)
        }
    },
}))
// O mapa falso usa a própria posição do ponteiro como posição no mundo.
vi.mock("@/features/campaigns/components/maps/MapViewport", () => ({
    MapViewport: ({ onControl }: { onControl: (c: object) => void }) => {
        const ref = useRef<HTMLCanvasElement>(null)
        useLayoutEffect(() => {
            const still = document.createElement("img")
            onControl({
                element: () => ref.current,
                addTool: () => vi.fn(),
                interrupt: vi.fn(),
                camera: () => ({ x: 0, y: 0, zoom: 1 }),
                toScreen: (p: object) => p,
                toWorldClient: (x: number, y: number) => ({ x, y }),
                focus: vi.fn(), cancel: vi.fn(), invalidate: vi.fn(), register: () => vi.fn(),
                source: () => still, still: () => still,
                onHold: (f: typeof m.hold.current) => {
                    m.hold.current = f
                    return () => {}
                },
            })
        }, [onControl])
        return <canvas ref={ref} aria-label="Mapa" />
    },
}))
const campaign = { id: "c", me: { id: "m", role: "owner", userId: "u" }, members: [] } as unknown as Campaign
const scene: Scene = {
    state: "ready",
    missing: [],
    pending: null,
    live: null,
    id: "s", name: "Torre", revision: 2, width: 600, height: 400, mapId: "a", mapName: "Planta", mapVersion: 1,
    mapVersionId: "v1", grid: initialGrid, thumbnail: "/thumb", image: "/map",
}
const token = (id: string, x: number, patch: Partial<View> = {}) =>
    ({
        ...newToken({ kind: "npc", npcId: "n", name: id }, id, 1, { x, y: 35 }, 1),
        color: "#ffffff",
        canMove: true,
        canFrame: true,
        ...patch,
    }) as View
const actions = () => vi.mocked(useTokenInteraction).mock.lastCall![1]
const chosen = () => actions().selected.map((t) => t.id)
const right = (x: number) => fireEvent.contextMenu(screen.getByLabelText("Mapa"), { clientX: x, clientY: 35 })
const item = (name: string | RegExp) => screen.findByRole("menuitem", { name })
const cleanup: (() => void)[] = []
beforeEach(() => {
    vi.clearAllMocks()
    m.hold.current = undefined
    m.sockets.length = 0
    const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        drawImage: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D)
    cleanup.push(() => context.mockRestore())
})
afterEach(() => {
    cleanup.splice(0).forEach((off) => off())
    vi.unstubAllGlobals()
})
function table(first: View[], role: "owner" | "player" = "owner") {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
        who = { ...campaign, me: { ...campaign.me, role } } as Campaign
    // Sem pedidos do mestre: a primeira consulta libera a mesa do jogador (DND-187).
    m.get.mockImplementation((url: string) => (url.endsWith("/checks") ? Promise.resolve({ data: { data: { items: [] } } }) : new Promise(() => {})))
    let revision = 0,
        generation = 0,
        redraw = () => {}
    const room = new TableSession(who, scene.id, 1, client, () => redraw())
    room.ready = true
    room.bindCanvas(vi.fn())
    const publish = (items: View[], as?: string) => {
        revision++
        const light = { ambient: { level: "bright", color: "#ffffff", intensity: 1 }, sources: [] } as SceneView
        const board: Board = { version: 1, revision, sequence: revision, conflicts: [], items, vision: { shared: true, empty: false, ...(as ? { as, scene: light } : {}) } }
        for (const part of fragments({ board, revision, replace: true }, ++generation))
            act(() => room.receive(part as unknown as Parameters<TableSession["receive"]>[0]))
    }
    publish(first)
    const command = vi.spyOn(room, "command")
    const ui = () => (
        <QueryClientProvider client={client}>
            <TableContext.Provider value={room}>
                <TokenWorkspace campaign={who} map={scene} publication={1} paused={false} />
            </TableContext.Provider>
        </QueryClientProvider>
    )
    const view = render(ui())
    redraw = () => view.rerender(ui())
    cleanup.push(() => {
        redraw = () => {}
        view.unmount()
        room.disconnect()
        client.clear()
    })
    /** Cada conexão conta os quadros desde o começo. */
    const restart = () => (generation = 0)
    return { room, client, publish, command, restart, covered: () => !!view.container.querySelector(".bg-black") }
}
function preparation(first: View[]) {
    let version = 2,
        items = first
    m.get.mockImplementation(async () => ({ data: { version, revision: version, items, conflicts: [] } }))
    m.post.mockImplementation(async (_: string, cmd: { action: string; hidden: boolean; targets: { id: string }[] }) => {
        version++
        if (cmd.action === "visibility")
            items = items.map((t) => (cmd.targets.some((r) => r.id === t.id) ? { ...t, hidden: cmd.hidden, revision: t.revision + 1 } : t))
        return { data: { synced: true, sceneRevision: version } }
    })
    const close = vi.fn(),
        client = new QueryClient()
    const view = render(
        <QueryClientProvider client={client}>
            <SceneEditorWindow campaign={campaign} initial={scene} close={close} save={vi.fn()} locked={false} busy={false} maps={vi.fn()} reload={async () => scene} visible />
        </QueryClientProvider>,
    )
    cleanup.push(() => {
        view.unmount()
        client.clear()
    })
    return { close, ready: () => waitFor(() => expect(actions().items).toHaveLength(items.length)) }
}

describe("mesa publicada", () => {
    it("mostra e oculta o NPC pelo botão direito, na hora, e mantém a seleção", async () => {
        const { publish, command } = table([token("Goblin", 35, { hidden: true })])
        const first = Promise.withResolvers<never>()
        command.mockReturnValueOnce(first.promise)
        right(35)
        expect(await screen.findByText("Goblin · Oculto dos jogadores")).toBeTruthy()
        expect(screen.getAllByRole("menuitem")[0]).toHaveTextContent("Mostrar aos jogadores")
        fireEvent.click(await item("Mostrar aos jogadores"))
        await waitFor(() => expect(command).toHaveBeenCalledExactlyOnceWith("tokens", { action: "visibility", scope: "single", hidden: false, targets: [{ id: "Goblin", revision: 1 }] }, expect.any(String)))
        // O mapa do mestre muda antes da resposta.
        await waitFor(() => expect(actions().items[0].hidden).toBe(false))
        await act(async () => first.resolve({ revision: 2, synced: true } as never))
        publish([token("Goblin", 35, { revision: 2 })])
        await waitFor(() => expect(actions().blocked).toBe(false))
        expect(chosen()).toEqual(["Goblin"])
        right(35)
        command.mockResolvedValueOnce({ revision: 3, synced: true } as never)
        fireEvent.click(await item("Ocultar dos jogadores"))
        await waitFor(() => expect(command).toHaveBeenLastCalledWith("tokens", expect.objectContaining({ hidden: true, targets: [{ id: "Goblin", revision: 2 }] }), expect.any(String)))
        publish([token("Goblin", 35, { hidden: true, revision: 3 })])
        await waitFor(() => expect(actions().blocked).toBe(false))
    })
    it("devolve o estado oficial, mantém a seleção e orienta quando o servidor recusa", async () => {
        const { command } = table([token("Goblin", 35, { hidden: true })])
        const refused = Promise.withResolvers<never>()
        m.get.mockResolvedValue({ data: { version: 1, revision: 1, sequence: 1, conflicts: [], items: [token("Goblin", 35, { hidden: true })], vision: { shared: true, empty: false } } })
        command.mockReturnValueOnce(refused.promise)
        right(35)
        fireEvent.click(await item("Mostrar aos jogadores"))
        await waitFor(() => expect(actions().items[0].hidden).toBe(false))
        await act(async () => refused.reject(Error("recusado")))
        await waitFor(() => expect(actions().items[0].hidden).toBe(true))
        expect(chosen()).toEqual(["Goblin"])
        expect(m.error).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/Nada foi alterado.*tente de novo/))
        await waitFor(() => expect(actions().blocked).toBe(false))
        right(35)
        expect(await item("Mostrar aos jogadores")).toBeTruthy()
    })
    it("depois de uma recusa relê o quadro, e a próxima tentativa usa o grupo e as revisões atuais", async () => {
        const { command } = table([token("a", 35, { groupId: "g" }), token("b", 175, { groupId: "g" })])
        // Outra janela desfez o grupo e o quadro novo ainda não chegou a esta.
        const now = [token("a", 35, { revision: 5 }), token("b", 175, { revision: 5 })],
            reading = Promise.withResolvers<object>()
        m.get.mockClear()
        m.get.mockReturnValueOnce(reading.promise)
        command.mockRejectedValueOnce(Error("recusado"))
        right(35)
        fireEvent.click(await item(/^Ocultar grupo \(2\)/))
        await waitFor(() => expect(m.get).toHaveBeenCalledExactlyOnceWith("/campaigns/c/table/tokens", expect.objectContaining({ headers: { "X-Scene": "s" } })))
        // Até a leitura terminar, nada de repetir com o quadro antigo.
        expect(actions().blocked).toBe(true)
        await act(async () => reading.resolve({ data: { version: 1, revision: 5, sequence: 5, conflicts: [], items: now, vision: { shared: true, empty: false } } }))
        await waitFor(() => expect(actions().blocked).toBe(false))
        expect(chosen()).toEqual(["a"])
        right(35)
        command.mockReturnValueOnce(new Promise(() => {}))
        const own = await item("Ocultar dos jogadores")
        expect(screen.queryByRole("menuitem", { name: /grupo/ })).toBeNull()
        fireEvent.click(own)
        await waitFor(() => expect(command).toHaveBeenLastCalledWith("tokens", { action: "visibility", scope: "single", hidden: true, targets: [{ id: "a", revision: 5 }] }, expect.any(String)))
    })
    it("uma releitura atrasada não desfaz o quadro nem trava a mesa", async () => {
        const { publish, command } = table([token("a", 35)])
        const reading = Promise.withResolvers<object>()
        m.get.mockReturnValueOnce(reading.promise)
        command.mockRejectedValueOnce(Error("recusado"))
        right(35)
        fireEvent.click(await item("Ocultar dos jogadores"))
        await waitFor(() => expect(m.error).toHaveBeenCalledOnce())
        publish([token("a", 35, { revision: 2, name: "novo" })])
        await act(async () => reading.resolve({ data: { version: 1, revision: 1, sequence: 1, conflicts: [], items: [token("a", 35)], vision: { shared: true, empty: false } } }))
        await waitFor(() => expect(actions().blocked).toBe(false))
        expect(actions().items[0]).toMatchObject({ revision: 2, name: "novo" })
    })
    it("recusa seguida de falha na releitura só libera depois de um quadro novo da sala, com a seleção mantida", async () => {
        const { room, publish, command, restart } = table([token("a", 35, { groupId: "g" }), token("b", 175, { groupId: "g" })])
        room.ready = false
        m.post.mockResolvedValue({ data: { data: { url: "ws://mesa", name: "n", token: "t" } } })
        const admit = (index: number) => act(async () => m.sockets[index].onStateless({ payload: JSON.stringify({ type: "roster", members: [{ id: "x", member: "m" }], diceSince: 0 }) }))
        cleanup.push(room.connect(true))
        await waitFor(() => expect(m.sockets).toHaveLength(1))
        await admit(0)
        await waitFor(() => expect(actions().blocked).toBe(false))
        // Outra janela desfez o grupo; esta não recebeu o quadro, e a leitura por HTTP também falha.
        m.get.mockReset().mockRejectedValue(Error("sem rede"))
        command.mockRejectedValueOnce(Error("recusado"))
        right(35)
        fireEvent.click(await item(/^Ocultar grupo \(2\)/))
        await waitFor(() => expect(m.sockets).toHaveLength(2))
        expect(m.sockets[0].destroy).toHaveBeenCalledOnce()
        expect(room.ready).toBe(false)
        expect(actions().blocked).toBe(true)
        // A admissão entrega o quadro completo antes de liberar a mesa.
        restart()
        publish([token("a", 35, { revision: 5 }), token("b", 175, { revision: 5 })])
        expect(actions().blocked).toBe(true)
        await admit(1)
        await waitFor(() => expect(actions().blocked).toBe(false))
        expect(chosen()).toEqual(["a"])
        right(35)
        expect(await item("Ocultar dos jogadores")).toBeTruthy()
        expect(screen.queryByRole("menuitem", { name: /grupo/ })).toBeNull()
        expect(command).toHaveBeenCalledOnce()
    })
    it("mantém os selecionados enquanto a sala não admite, e uma queda posterior limpa como antes", async () => {
        const { room, publish, command, restart } = table([token("a", 35), token("b", 175), token("c", 315)])
        room.ready = false
        m.post.mockResolvedValue({ data: { data: { url: "ws://mesa", name: "n", token: "t" } } })
        const admit = (index: number) => act(async () => m.sockets[index].onStateless({ payload: JSON.stringify({ type: "roster", members: [{ id: "x", member: "m" }], diceSince: 0 }) }))
        cleanup.push(room.connect(true))
        await waitFor(() => expect(m.sockets).toHaveLength(1))
        await admit(0)
        act(() => actions().select(["a", "b"]))
        m.get.mockReset().mockRejectedValue(Error("sem rede"))
        // O primeiro pedido de acesso da recuperação falha; o segundo é aceito.
        const access = Promise.withResolvers<never>()
        m.post.mockClear()
        m.post.mockReturnValueOnce(access.promise)
        command.mockRejectedValueOnce(Error("recusado"))
        right(175)
        fireEvent.click(await item("Ocultar selecionados (2)"))
        await waitFor(() => expect(m.post).toHaveBeenCalledOnce())
        const before = room.presentation
        await act(async () => access.reject(Error("sem rede")))
        expect(room.presentation).toBe(before + 1)
        expect(chosen()).toEqual(["a", "b"])
        expect(actions().blocked).toBe(true)
        await waitFor(() => expect(m.sockets).toHaveLength(2))
        restart()
        publish([token("a", 35, { revision: 5 }), token("b", 175), token("c", 315)])
        await admit(1)
        await waitFor(() => expect(actions().blocked).toBe(false))
        expect(chosen()).toEqual(["a", "b"])
        // Terminada a recuperação, uma queda comum volta a limpar a seleção.
        await act(async () => m.sockets[1].onClose())
        expect(chosen()).toEqual([])
    })
    it.each(["antes da recusa", "durante a releitura"])("abrir Ver como %s não troca a prévia do jogador pelo quadro do mestre", async (moment) => {
        const { room, client, publish, command, covered } = table([token("a", 35), token("b", 175, { hidden: true })])
        const refused = Promise.withResolvers<never>(),
            reading = Promise.withResolvers<object>(),
            early = moment === "antes da recusa"
        m.get.mockReset().mockReturnValue(reading.promise)
        command.mockReturnValueOnce(refused.promise)
        right(35)
        fireEvent.click(await item("Ocultar dos jogadores"))
        await waitFor(() => expect(command).toHaveBeenCalledOnce())
        const refuse = () => act(async () => refused.reject(Error("recusado")))
        if (!early) {
            await refuse()
            await waitFor(() => expect(m.get).toHaveBeenCalledOnce())
        }
        act(() => room.observe("p"))
        publish([token("a", 35)], "p")
        const preview = client.getQueryData<Board>(room.key)
        expect(preview?.vision?.as).toBe("p")
        expect(covered()).toBe(false)
        if (early) await refuse()
        // A leitura do mestre é mais recente que o quadro da sala.
        await act(async () => reading.resolve({ data: { version: 1, revision: 9, sequence: 9, conflicts: [], items: [token("a", 35, { revision: 9 }), token("b", 175, { hidden: true })], vision: { shared: true, empty: false } } }))
        await waitFor(() => expect(client.isMutating()).toBe(0))
        expect(covered()).toBe(false)
        expect(m.error).toHaveBeenCalledOnce()
        expect(m.get).toHaveBeenCalledTimes(early ? 0 : 1)
        expect(client.getQueryData<Board>(room.key)).toBe(preview)
    })
    it("abrir o menu num item da seleção mantém todos, e a ação vale para eles numa só chamada", async () => {
        const items = [token("a", 35, { hidden: true }), token("b", 175), token("c", 315)]
        const { command } = table(items)
        act(() => actions().select(["a", "b"]))
        right(175)
        expect(await screen.findByText("2 selecionados · 1 oculto, 1 visível")).toBeTruthy()
        expect(chosen()).toEqual(["a", "b"])
        command.mockReturnValueOnce(new Promise(() => {}))
        fireEvent.click(await item("Ocultar selecionados (2)"))
        await waitFor(() => expect(command).toHaveBeenCalledOnce())
        expect(command.mock.calls[0][1]).toEqual({ action: "visibility", scope: "selection", hidden: true, targets: [{ id: "a", revision: 1 }, { id: "b", revision: 1 }] })
    })
    it("contorna no mapa só quem a ação em foco muda e limpa ao fechar", async () => {
        table([token("a", 35, { groupId: "g" }), token("b", 175, { groupId: "g" }), token("luz", 315, { groupId: "g", kind: "pseudo", layer: "master", hidden: true } as Partial<View>)])
        right(35)
        const group = await item(/^Ocultar grupo \(2\)/),
            own = await item(/^Ocultar dos jogadores/)
        act(() => group.focus())
        expect(actions().affected).toEqual(["a", "b"])
        act(() => own.focus())
        expect(actions().affected).toEqual(["a"])
        fireEvent.keyDown(own, { key: "Escape" })
        await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
        expect(actions().affected).toBeUndefined()
        expect(chosen()).toEqual(["a"])
    })
    it("com tokens sobrepostos, escolhe o de baixo sem fechar o menu e mostra o estado de cada um", async () => {
        table([token("cima", 35, { order: 2 }), token("baixo", 35, { order: 1, hidden: true })])
        right(35)
        expect(await screen.findByText("cima · Visível aos jogadores")).toBeTruthy()
        fireEvent.click(await item("Selecionar sob o ponteiro"))
        const under = await item(/Token · baixo/)
        expect(within(under).getByText("Oculto dos jogadores")).toBeTruthy()
        fireEvent.click(under)
        expect(await screen.findByText("baixo · Oculto dos jogadores")).toBeTruthy()
        expect(await item("Mostrar aos jogadores")).toBeTruthy()
        expect(chosen()).toEqual(["baixo"])
    })
    it("fecha o menu quando o alvo sai da mesa", async () => {
        const { publish } = table([token("a", 35), token("b", 175)])
        right(35)
        await item("Ocultar dos jogadores")
        publish([token("b", 175)])
        await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
        expect(chosen()).toEqual([])
    })
    it("abre pelo toque longo e pela tecla de menu sobre a seleção", async () => {
        table([token("a", 35), token("b", 175)])
        act(() => expect(m.hold.current!({ x: 35, y: 35 })).toBe(true))
        fireEvent.keyDown(await item("Ocultar dos jogadores"), { key: "Escape" })
        await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
        act(() => actions().select(["a", "b"]))
        act(() => expect(actions().shortcut(new KeyboardEvent("keydown", { key: "F10", shiftKey: true }))).toBe(true))
        expect(await item("Ocultar selecionados (2)")).toBeTruthy()
        expect(chosen()).toEqual(["a", "b"])
    })
    it("não mostra estado nem visibilidade ao jogador, e o mapa vazio mantém o menu dele", async () => {
        table([token("Lia", 35)], "player")
        right(35)
        expect(await item("Enquadrar")).toBeTruthy()
        const menu = screen.getByRole("menu")
        expect(menu.textContent).not.toMatch(/jogadores|Mostrar|Ocultar|camada|Bloquear/)
        fireEvent.keyDown(menu, { key: "Escape" })
        await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
        right(500)
        expect(await item(/Medir a partir daqui/)).toBeTruthy()
        expect(screen.queryByRole("menuitem", { name: /Adicionar token|Chamar atenção/ })).toBeNull()
    })
})
describe("preparação", () => {
    it("mostra e oculta só no rascunho, sem perder a seleção depois de gravar", async () => {
        const { ready } = preparation([token("Goblin", 35, { hidden: true })])
        await ready()
        right(35)
        expect(await screen.findByText("Goblin · Oculto dos jogadores")).toBeTruthy()
        fireEvent.click(await item("Mostrar aos jogadores"))
        await waitFor(() => expect(m.post).toHaveBeenCalledOnce())
        expect(m.post.mock.calls[0]).toEqual([
            "/campaigns/c/scenes/s/tokens/commands",
            { action: "visibility", scope: "single", hidden: false, targets: [{ id: "Goblin", revision: 1 }] },
            expect.anything(),
        ])
        await waitFor(() => expect(actions().items[0]).toMatchObject({ hidden: false, revision: 2 }))
        await waitFor(() => expect(actions().blocked).toBe(false))
        expect(chosen()).toEqual(["Goblin"])
        right(35)
        fireEvent.click(await item("Ocultar dos jogadores"))
        await waitFor(() => expect(m.post).toHaveBeenCalledTimes(2))
        expect(m.post.mock.calls[1][1]).toMatchObject({ hidden: true, targets: [{ id: "Goblin", revision: 2 }] })
        await waitFor(() => expect(actions().blocked).toBe(false))
    })
    it("não oferece combate, apontar nem a área de transferência da mesa, e duplica no rascunho", async () => {
        const { ready } = preparation([token("Goblin", 35)])
        await ready()
        right(500)
        expect(await item("Adicionar token")).toBeTruthy()
        const names = () => screen.getAllByRole("menuitem").map((el) => el.textContent)
        expect(names().join()).not.toMatch(/Apontar|Medir|Desenhar|atenção|Copiar|Colar/)
        fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" })
        await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
        right(35)
        await item("Propriedades")
        expect(names().join()).not.toMatch(/Combate|Abrir ficha|Copiar|Colar/)
        fireEvent.click(await item(/^Duplicar/))
        await waitFor(() => expect(m.post).toHaveBeenCalledOnce())
        expect(m.post.mock.calls[0].slice(0, 2)).toEqual(["/campaigns/c/scenes/s/tokens/commands", { action: "duplicate", targets: [{ id: "Goblin", revision: 1 }] }])
    })
    it("Esc fecha só o menu, e minimizar a janela também o fecha", async () => {
        const { ready, close } = preparation([token("Goblin", 35)])
        await ready()
        right(35)
        fireEvent.keyDown(await item("Ocultar dos jogadores"), { key: "Escape" })
        await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
        expect(close).not.toHaveBeenCalled()
        expect(screen.getByText("Preparando: Torre")).toBeTruthy()
        right(35)
        await item("Ocultar dos jogadores")
        fireEvent.click(screen.getByLabelText("Minimizar janela Preparando: Torre"))
        await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    })
    it("ancora o menu na tela, fora da janela deslocada, no botão direito e no toque longo", async () => {
        const { ready } = preparation([token("Goblin", 35)])
        await ready()
        // Dentro da janela, o `transform` dela somaria a posição da janela à do clique.
        expect(screen.getByLabelText("Mapa").closest("[data-glass-window]")).toBeTruthy()
        for (const open of [() => void right(35), () => act(() => void m.hold.current!({ x: 35, y: 35 }))]) {
            open()
            const menuitem = await item("Ocultar dos jogadores"),
                anchor = screen.getByLabelText("Ações da mesa")
            expect(anchor.parentElement).toBe(document.body)
            expect([anchor.style.left, anchor.style.top]).toEqual(["35px", "35px"])
            fireEvent.keyDown(menuitem, { key: "Escape" })
            await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
        }
    })
    async function draftName(x: number, value: string) {
        right(x)
        fireEvent.click(await item("Propriedades"))
        fireEvent.change(await screen.findByLabelText("Nome"), { target: { value } })
    }
    it("abrir e cancelar o menu sobre a mesma seleção preserva o rascunho das Propriedades", async () => {
        const { ready } = preparation([token("Goblin", 35)])
        await ready()
        await draftName(35, "Chefe")
        const open = [
            () => void right(35),
            () => act(() => void actions().shortcut(new KeyboardEvent("keydown", { key: "F10", shiftKey: true }))),
            () => act(() => void m.hold.current!({ x: 35, y: 35 })),
        ]
        for (const show of open) {
            show()
            expect(screen.getByLabelText("Nome")).toHaveValue("Chefe")
            fireEvent.keyDown(await item("Ocultar dos jogadores"), { key: "Escape" })
            await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
            expect(screen.getByLabelText("Nome")).toHaveValue("Chefe")
        }
        right(35)
        fireEvent.click(await item("Propriedades"))
        expect(screen.getByLabelText("Nome")).toHaveValue("Chefe")
        expect(screen.queryByRole("alertdialog")).toBeNull()
        expect(m.post).not.toHaveBeenCalled()
    })
    it.each(["botão direito", "teclado"])("confirma o descarte antes de uma ação que fecharia Propriedades com alterações: %s", async (way) => {
        const { ready } = preparation([token("Goblin", 35)])
        await ready()
        await draftName(35, "Chefe")
        const show = () => {
            if (way === "teclado") act(() => void actions().shortcut(new KeyboardEvent("keydown", { key: "ContextMenu" })))
            else right(35)
        }
        show()
        fireEvent.click(await item("Ocultar dos jogadores"))
        fireEvent.click(await screen.findByRole("button", { name: "Voltar" }))
        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
        expect(m.post).not.toHaveBeenCalled()
        expect(screen.getByLabelText("Nome")).toHaveValue("Chefe")
        show()
        fireEvent.click(await item("Ocultar dos jogadores"))
        fireEvent.click(await screen.findByRole("button", { name: "Descartar e continuar" }))
        await waitFor(() => expect(m.post).toHaveBeenCalledOnce())
        expect(m.post.mock.calls[0][1]).toMatchObject({ action: "visibility", hidden: true })
        expect(screen.queryByLabelText("Nome")).toBeNull()
    })
    it("confirma o descarte antes de trocar de alvo, e o menu segue no novo token", async () => {
        const { ready } = preparation([token("a", 35), token("cima", 175, { order: 2 }), token("baixo", 175, { order: 1 })])
        await ready()
        await draftName(35, "Chefe")
        right(175)
        expect(screen.queryByRole("menu")).toBeNull()
        fireEvent.click(await screen.findByRole("button", { name: "Voltar" }))
        expect(chosen()).toEqual(["a"])
        expect(screen.getByLabelText("Nome")).toHaveValue("Chefe")
        right(175)
        fireEvent.click(await screen.findByRole("button", { name: "Descartar e continuar" }))
        expect(await screen.findByText("cima · Visível aos jogadores")).toBeTruthy()
        expect(chosen()).toEqual(["cima"])
        // Pela lista de sobrepostos, a mesma confirmação, e o menu reabre no escolhido.
        fireEvent.click(await item("Propriedades"))
        fireEvent.change(await screen.findByLabelText("Nome"), { target: { value: "Outro" } })
        right(175)
        fireEvent.click(await item("Selecionar sob o ponteiro"))
        fireEvent.click(await item(/Token · baixo/))
        fireEvent.click(await screen.findByRole("button", { name: "Descartar e continuar" }))
        expect(await screen.findByText("baixo · Visível aos jogadores")).toBeTruthy()
        expect(chosen()).toEqual(["baixo"])
        expect(m.post).not.toHaveBeenCalled()
    })
    it("oferece Múltipla e Ações em tela de toque", async () => {
        vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === COMPACT_QUERY, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }))
        const { ready } = preparation([token("a", 35), token("b", 175)])
        await ready()
        expect(screen.getByRole("button", { name: "Múltipla" })).toBeTruthy()
        act(() => actions().select(["a", "b"]))
        fireEvent.click(screen.getByRole("button", { name: "Ações · 2" }))
        expect(await item("Ocultar selecionados (2)")).toBeTruthy()
        fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" })
        await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
        act(() => expect(m.hold.current!({ x: 35, y: 35 })).toBe(true))
        expect(await item("Ocultar selecionados (2)")).toBeTruthy()
    })
})
