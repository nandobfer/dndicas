/** @vitest-environment happy-dom */
import { useLayoutEffect, useRef } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TokenWorkspace } from "@/features/campaigns/components/tokens/TokenWorkspace"
import { useTokenInteraction } from "@/features/campaigns/hooks/useTokenInteraction"
import type { ToolMemory } from "@/features/campaigns/hooks/useTableTools"
import { newShape } from "@/features/campaigns/drawings/geometry"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { TableContext, TableSession } from "@/features/campaigns/table/realtime/session"
import { toolScope } from "@/features/campaigns/table/extensions"
import { requestPlaceToken } from "@/features/campaigns/tokens/place-token"
import { newToken, type Board, type View } from "@/features/campaigns/tokens/schema"
import { fragments } from "@/features/campaigns/vision/reconciliation"
import type { Scene } from "@/features/campaigns/scenes/schema"
import type { Campaign } from "@/features/campaigns/types"

const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), scope: undefined as unknown }))
vi.mock("@/lib/api", () => ({ api: { get: m.get, post: m.post }, unwrapApi: (x: unknown) => x, apiErrorMessage: (_: unknown, text: string) => text }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), warning: vi.fn(), success: vi.fn() } }))
vi.mock("@/features/campaigns/hooks/useTokenRealtime", () => ({ useTokenRealtime: () => ({ frames: [], send: vi.fn() }) }))
vi.mock("@/features/campaigns/hooks/useTokenInteraction", () => ({ useTokenInteraction: vi.fn() }))
// O mapa falso usa a posição do ponteiro como posição no mundo e entrega gestos e teclas às ferramentas registradas.
vi.mock("@/features/campaigns/components/maps/MapViewport", () => ({
    MapViewport: ({ onControl }: { onControl: (c: object) => void }) => {
        const ref = useRef<HTMLCanvasElement>(null)
        useLayoutEffect(() => {
            const scope = toolScope(),
                still = document.createElement("img"),
                canvas = ref.current!
            m.scope = scope
            canvas.addEventListener("keydown", (e) => {
                if (scope.key(e)) e.preventDefault()
            })
            onControl({
                element: () => canvas,
                addTool: scope.add,
                cancel: scope.cancel,
                interrupt: scope.interrupt,
                discard: scope.interrupt,
                camera: () => ({ x: 0, y: 0, zoom: 1 }),
                toScreen: (p: object) => p,
                toWorldClient: (x: number, y: number) => ({ x, y }),
                focus: () => canvas.focus(), invalidate: vi.fn(), register: () => vi.fn(),
                source: () => still, still: () => still,
            })
        }, [onControl])
        return <canvas ref={ref} tabIndex={0} aria-label="Mapa" />
    },
}))
const campaign = { id: "c", me: { id: "m", role: "owner", userId: "u", primaryColor: "#ff0000" }, members: [] } as unknown as Campaign
const scene = {
    state: "ready", missing: [], pending: null, live: null,
    id: "s", name: "Torre", revision: 2, width: 600, height: 400, mapId: "a", mapName: "Planta", mapVersion: 1,
    mapVersionId: "v1", grid: initialGrid, thumbnail: "/thumb", image: "/map",
} as unknown as Scene
const lia: View = { ...newToken({ kind: "npc", npcId: "n", name: "Lia" }, "a", 1, { x: 35, y: 35 }, 1), color: "#ffffff", canMove: true, canFrame: true }
const actions = () => vi.mocked(useTokenInteraction).mock.lastCall![1]
const active = () => within(screen.getByRole("toolbar", { name: "Ferramentas da mesa" })).queryAllByRole("button", { pressed: true }).map((b) => b.getAttribute("aria-label"))
const map = () => screen.getByLabelText("Mapa")
const press = (code: string, init = {}) => {
    map().focus()
    fireEvent.keyDown(map(), { code, ...init })
}
const cleanup: (() => void)[] = []
beforeEach(() => {
    vi.clearAllMocks()
    m.get.mockImplementation((url: string) => url.endsWith("/table/checks")
        ? Promise.resolve({ data: { data: { items: [] } } })
        : new Promise(() => {}))
    const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        drawImage: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D)
    cleanup.push(() => context.mockRestore())
})
afterEach(() => cleanup.splice(0).forEach((off) => off()))

type Table = { id?: string; publication?: number; paused?: boolean; role?: "owner" | "player" }
/** Cada cena ou publicação abre outra sala; a memória da ferramenta fica na tela da mesa, como no `CampaignTable`. */
function mount(first: Table = {}) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
        rooms = new Map<string, TableSession>()
    const who = (role: Table["role"] = "owner") => ({ ...campaign, me: { ...campaign.me, role } }) as Campaign
    function room({ id = "s", publication = 1, role }: Table) {
        const key = `${id}:${publication}`
        if (rooms.has(key)) return rooms.get(key)!
        const next = new TableSession(who(role), id, publication, client, vi.fn())
        next.ready = true
        next.bindCanvas(vi.fn())
        rooms.set(key, next)
        const board: Board = {
            version: publication, revision: 1, sequence: 1, conflicts: [], items: [lia], vision: { shared: true, empty: false },
            barriers: { stamp: "s1", enabled: true, doors: [{ id: "porta", a: { x: 105, y: 0 }, b: { x: 105, y: 70 }, open: false, locked: false, revision: 1, reach: ["a"] }] },
        }
        for (const part of fragments({ board, revision: 1, replace: true }, 1)) next.receive(part as unknown as Parameters<TableSession["receive"]>[0])
        return next
    }
    function Mesa(props: Table) {
        const memory = useRef<ToolMemory>(null)
        const { id = "s", publication = 1, paused = false, role } = props
        return (
            <QueryClientProvider client={client}>
                <TableContext.Provider value={room(props)}>
                    <TokenWorkspace key={id} campaign={who(role)} map={{ ...scene, id }} publication={publication} paused={paused} toolMemory={memory} />
                </TableContext.Provider>
            </QueryClientProvider>
        )
    }
    const view = render(<Mesa {...first} />)
    cleanup.push(() => {
        view.unmount()
        rooms.forEach((r) => r.disconnect())
        client.clear()
    })
    return { room: () => rooms.get("s:1")!, show: (next: Table) => view.rerender(<Mesa {...next} />) }
}
describe("ferramenta da mesa", () => {
    it.each(["owner", "player"] as const)("abre em Mover com os tokens ativos (%s)", async (role) => {
        mount({ role })
        await screen.findByRole("toolbar", { name: "Ferramentas da mesa" })
        expect(active()).toEqual(["Mover"])
        expect(actions()).toMatchObject({ hand: true, pan: false, inactive: false })
    })
    it("alternar entre Mover e Selecionar mantém a seleção; as demais ferramentas a limpam", () => {
        mount()
        act(() => actions().select(["a"]))
        press("KeyV")
        expect(active()).toEqual(["Selecionar"])
        expect(actions()).toMatchObject({ hand: false, inactive: false, selected: [{ id: "a" }] })
        press("KeyH")
        expect(actions()).toMatchObject({ hand: true, selected: [{ id: "a" }] })
        press("KeyR")
        expect(actions()).toMatchObject({ hand: false, inactive: true, selected: [] })
    })
    it("abrir e fechar o menu e os painéis não troca a ferramenta", async () => {
        mount()
        press("KeyD")
        fireEvent.contextMenu(map(), { clientX: 35, clientY: 35 })
        fireEvent.keyDown(await screen.findByRole("menuitem", { name: "Propriedades" }), { key: "Escape" })
        await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
        expect(active()).toEqual(["Desenhar"])
        expect(actions().selected.map((t) => t.id)).toEqual(["a"])
        fireEvent.click(screen.getByRole("button", { name: "Camadas" }))
        expect(active()).toEqual(["Desenhar"])
    })
    it("Esc sem gesto limpa a seleção e a autoria, e a ferramenta continua", () => {
        const { room } = mount()
        act(() => actions().select(["a"]))
        expect(room().acting).toBe("a")
        press("KeyD")
        expect(room().acting).toBe("a")
        press("Escape", { key: "Escape" })
        expect(room().acting).toBeUndefined()
        expect(active()).toEqual(["Desenhar"])
    })
    it("posicionar vale sobre a ferramenta atual, que volta a agir ao concluir ou cancelar", () => {
        mount()
        press("KeyR")
        const place = () => act(() => void expect(requestPlaceToken({ campaignId: "c", origin: { kind: "pseudo", name: "Tocha" } as never })).toBe(true))
        const scope = m.scope as ReturnType<typeof toolScope>
        const drag = () => {
            const taken = scope.dispatch(new PointerEvent("pointerdown", { pointerId: 1 }), { x: 300, y: 300 })
            scope.cancel()
            return taken
        }
        expect(drag()).toBe(true)
        place()
        expect(actions()).toMatchObject({ inactive: false, placing: { name: "Tocha" } })
        expect(active()).toEqual(["Medir"])
        // A régua não captura o clique do posicionamento (a ferramenta de tokens está simulada aqui).
        expect(drag()).toBe(false)
        act(() => actions().escape())
        expect(actions()).toMatchObject({ inactive: true, placing: undefined })
        expect(active()).toEqual(["Medir"])
        expect(drag()).toBe(true)
        place()
        fireEvent.click(screen.getByRole("button", { name: "Medir" }))
        expect(actions().placing).toBeUndefined()
        place()
        press("KeyD")
        expect(actions().placing).toBeUndefined()
        expect(active()).toEqual(["Desenhar"])
    })
    it.each([["KeyH", true], ["KeyV", true], ["KeyR", false]] as const)("a porta é operada em Mover e Selecionar, não nas demais (%s)", async (code, operates) => {
        const { room } = mount({ role: "player" }),
            command = vi.spyOn(room(), "command").mockReturnValue(new Promise(() => {}))
        press(code)
        const scope = m.scope as ReturnType<typeof toolScope>
        act(() => {
            for (const type of ["pointerdown", "pointerup"]) scope.dispatch(new PointerEvent(type, { pointerId: 1 }), { x: 105, y: 35 })
        })
        if (operates) await waitFor(() => expect(command).toHaveBeenCalledExactlyOnceWith("barriers", expect.anything(), expect.any(String)))
        else expect(command).not.toHaveBeenCalled()
    })
    describe("remover um desenho", () => {
        const shape = (x: number) => newShape("line", [{ x, y: 0 }, { x, y: 50 }])!
        function drawn() {
            const { room, show } = mount(),
                session = room(),
                replies: ((value: object) => void)[] = []
            act(() => void session.client.setQueryData(session.drawingKey, { version: 1, revision: 2, sequence: 2, items: [{ id: "salvo", author: "m", revision: 1, shape: shape(10) }] }))
            const command = vi.spyOn(session, "command").mockImplementation(() => new Promise((resolve) => replies.push(resolve as never)))
            const save = (index: number) =>
                act(async () => replies[index]({ revision: index + 3, synced: true, item: { id: `d${index}`, author: "m", revision: index + 3, shape: shape(20) } }))
            const inspect = async () => {
                press("KeyE")
                const list = await screen.findByRole("list", { name: "Lista de desenhos" })
                fireEvent.click(within(list).getAllByRole("button").at(-1)!)
                return screen.findByRole("button", { name: "Remover desenho" })
            }
            return { session, show, command, save, inspect }
        }
        it("espera a fila de traços e depois é enviada", async () => {
            const { command, save, inspect } = drawn()
            press("KeyD")
            const scope = m.scope as ReturnType<typeof toolScope>
            for (const x of [200, 300])
                await act(async () => {
                    for (const [type, y] of [["pointerdown", 100], ["pointermove", 200], ["pointerup", 200]] as const)
                        scope.dispatch(new PointerEvent(type, { pointerId: 1 }), { x, y })
                })
            await waitFor(() => expect(command).toHaveBeenCalledOnce())
            const remove = await inspect()
            expect(remove).toBeDisabled()
            await save(0)
            await waitFor(() => expect(command).toHaveBeenCalledTimes(2))
            expect(remove).toBeDisabled()
            await save(1)
            await waitFor(() => expect(remove).toBeEnabled())
            fireEvent.click(remove)
            fireEvent.click(await screen.findByRole("button", { name: "Remover" }))
            await waitFor(() => expect(command).toHaveBeenCalledTimes(3))
            expect(command.mock.calls[2]).toEqual(["drawings", { action: "delete", id: "salvo", revision: 1 }, expect.any(String), undefined])
        })
        it("a confirmação que não pode ser enviada continua aberta, com o motivo", async () => {
            const { session, show, command, inspect } = drawn()
            fireEvent.click(await inspect())
            const confirm = await screen.findByRole("button", { name: "Remover" })
            session.ready = false
            show({})
            expect(confirm).toBeDisabled()
            expect(within(screen.getByRole("alertdialog")).getByRole("status").textContent).toContain("Aguarde a reconexão")
            fireEvent.click(confirm)
            expect(command).not.toHaveBeenCalled()
            expect(screen.getByRole("alertdialog")).toBeInTheDocument()
            session.ready = true
            show({})
            fireEvent.click(confirm)
            await waitFor(() => expect(command).toHaveBeenCalledExactlyOnceWith("drawings", { action: "delete", id: "salvo", revision: 1 }, expect.any(String), undefined))
            await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
        })
    })
    it("troca de cena, nova publicação e reconexão preservam a ferramenta e as opções", () => {
        const { show } = mount()
        press("KeyD")
        press("Digit4")
        const kept = () => {
            expect(active()).toContain("Desenhar")
            expect(screen.getByRole("button", { name: /Retângulo/ })).toHaveAttribute("aria-pressed", "true")
        }
        kept()
        show({ id: "outra" })
        kept()
        show({ id: "outra", publication: 2 })
        kept()
        show({ id: "outra", publication: 2, paused: true })
        show({ id: "outra", publication: 2 })
        kept()
    })
    it("quem deixa de ser mestre não herda Chamar atenção", async () => {
        const { show } = mount()
        press("KeyC")
        expect(active()).toEqual(["Chamar atenção"])
        show({ id: "outra", role: "player" })
        await screen.findByRole("toolbar", { name: "Ferramentas da mesa" })
        expect(active()).toEqual(["Mover"])
    })
    it("sair e voltar à mesa abre em Mover", () => {
        mount()
        press("KeyD")
        cleanup.pop()!()
        mount()
        expect(active()).toEqual(["Mover"])
    })
})
it("a preparação abre em Selecionar e conserva Mover câmera", async () => {
    m.get.mockImplementation(async () => ({ data: { version: 2, revision: 2, items: [lia], conflicts: [] } }))
    const client = new QueryClient()
    const view = render(
        <QueryClientProvider client={client}>
            <TokenWorkspace campaign={campaign} map={scene} publication={2} draft paused={false} />
        </QueryClientProvider>,
    )
    cleanup.push(() => {
        view.unmount()
        client.clear()
    })
    await waitFor(() => expect(actions().items).toHaveLength(1))
    expect(actions()).toMatchObject({ hand: false, pan: false, inactive: false })
    act(() => actions().select(["a"]))
    fireEvent.click(await screen.findByRole("button", { name: /Mover câmera/ }))
    expect(actions()).toMatchObject({ hand: false, pan: true, selected: [] })
})
