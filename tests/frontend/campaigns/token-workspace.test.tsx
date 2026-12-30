/** @vitest-environment happy-dom */
import { toast } from "sonner"
import { useLayoutEffect, type RefObject } from "react"
import { readFileSync } from 'node:fs'
import { onlineManager, QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, it, expect, vi } from "vitest"
import { WindowProvider } from "@/core/context/window-context"
import { SceneEditorWindow } from "@/features/campaigns/components/scenes/SceneEditorWindow"
import { CampaignScenes } from "@/features/campaigns/components/scenes/CampaignScenes"
import CampaignTable from "@/features/campaigns/components/table/CampaignTable"
import { TokenWorkspace } from "@/features/campaigns/components/tokens/TokenWorkspace"
import { TableContext, TableSession } from "@/features/campaigns/table/realtime/session"
import { fragments } from "@/features/campaigns/vision/reconciliation"
import { DrawnTokens } from "@/features/campaigns/tokens/reconciliation"
import { useTokenInteraction } from "@/features/campaigns/hooks/useTokenInteraction"
import type { Glimpse } from "@/features/campaigns/vision/scene"
import type { Board } from "@/features/campaigns/tokens/schema"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { emptyGraph } from "@/features/campaigns/barriers/schema"
import { toolScope } from "@/features/campaigns/table/extensions"
import { corridor } from "../../backend/campaigns/barrier-fixture"
import { newToken } from "@/features/campaigns/tokens/schema"
import type { Campaign } from "@/features/campaigns/types"

const campaign = { id: "c", me: { id: "m", role: "owner", userId: "u" }, members: [] } as unknown as Campaign
const scene = {
    id: "s",
    name: "Torre",
    revision: 2,
    width: 600,
    height: 400,
    mapId: "a",
    mapName: "Planta",
    mapVersion: 1,
    mapVersionId: "v1",
    grid: initialGrid,
    thumbnail: "/thumb",
    image: "/map",
    imageRevision: 1,
    state: "ready" as const,
    missing: [],
    pending: null,
    live: null,
}
/** A biblioteca como o servidor a devolve. */
const shelf = (...items: object[]) => ({ items, broken: [], published: [], active: null, version: 2 })
const table = { version: 2, activeScene: scene }
const get = vi.hoisted(() => vi.fn())
const post = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: { get, post }, unwrapApi: (x: unknown) => x }))
vi.mock("@/features/campaigns/hooks/usePreparation", () => ({ usePreparation: () => ({ rows: [], query: {} }) }))
const library = vi.hoisted(() => vi.fn())
vi.mock("@/features/campaigns/hooks/useCampaignTable", () => ({
    denied: () => false,
    useCampaignResource: (_: Campaign, section: string) => section === "scenes" ? library() : { data: table },
}))
vi.mock("@/features/campaigns/hooks/useCampaignPlaces", () => ({ useCampaignPlaces: () => ({ items: [], ready: true }) }))
vi.mock("@/features/campaigns/hooks/useCampaignMaps", () => ({ useCampaignMaps: () => ({ q: "", list: { data: { items: [] } } }) }))
vi.mock("@/features/campaigns/components/preparation/CampaignPreparation", () => ({ CampaignPreparation: () => null }))
vi.mock("@/features/campaigns/components/preparation/CampaignSheetEditor", () => ({ CampaignSheetEditor: ({ card }: { card: { name: string } }) => <p>Ficha aberta: {card.name}</p> }))
vi.mock("@/features/campaigns/hooks/useTokenRealtime", () => ({ useTokenRealtime: () => ({ frames: [] }) }))
vi.mock("@/features/campaigns/hooks/useTokenInteraction", () => ({ useTokenInteraction: vi.fn() }))
const cameras: RefObject<unknown>[] = []
const elements: HTMLCanvasElement[] = []
const tools = toolScope()
const interrupt = vi.fn()
vi.mock("@/features/campaigns/components/maps/MapViewport", () => ({
    MapViewport: ({ camera, onControl, map }: { camera: RefObject<unknown>; onControl: (c: object) => void; map: typeof scene }) => {
        useLayoutEffect(() => {
            const still = document.createElement("img")
            cameras.push(camera)
            const element = document.createElement("canvas")
            element.tabIndex = 0
            elements.push(element)
            onControl({
                element: () => element,
                addTool: tools.add,
                camera: () => ({ zoom: 1 }),
                toScreen: () => ({ x: 10, y: 10 }),
                toWorldClient: () => ({ x: 0, y: 0 }),
                focus: () => element.focus(), cancel: vi.fn(), interrupt, invalidate: vi.fn(), register: () => vi.fn(),
                source: () => still, still: () => still,
            })
        }, [camera, onControl])
        return <canvas aria-label={map.image} data-cell={map.grid.size} />
    },
}))
/** O canvas do controle entra na tela ao lado do mapa: é nele que o botão direito abre o menu. */
function mapCanvas(label: string) {
    const canvas = elements.at(-1)!
    screen.getByLabelText(label).after(canvas)
    return canvas
}
const board = (version: number) => ({ data: { version, revision: version, items: [], conflicts: [] } })
it.each(["sem arraste", "novo arraste", "cancelar", "porta aberta"])("troca quadro, arraste, luz e revelados juntos no Canvas: %s", async (scenario) => {
    const client = new QueryClient()
    const observer = { ...campaign, me: { ...campaign.me, role: "player" as const } }
    const room = new TableSession(observer, scene.id, 1, client, vi.fn())
    room.ready = true
    room.bindCanvas(vi.fn())
    const receive = (m: object) => room.receive(m as Parameters<TableSession["receive"]>[0])
    const token = (id: string, x: number, revision = 1): Board["items"][number] => ({
        ...newToken({ kind: "character", characterId: id, name: id }, id, revision, { x, y: 35 }, 1),
        color: "#ffffff", canFrame: false, canMove: false,
    })
    let generation = 0
    const publish = (revision: number, x: number, walls: [number, number, number, number][], glimpse?: Glimpse) => {
        const board: Board = { version: 1, revision, conflicts: [], items: [token("a", x, revision)], vision: { shared: true, empty: false, walls } }
        fragments({ board, revision, glimpse }, ++generation).forEach(receive)
    }
    const drag = (revision: number, x: number, light: number) => receive({
        type: "frame", member: "p", session: `drag-${revision}`, sequence: 1,
        items: [{ id: "a", revision, position: { x, y: 35 } }], sources: [{ key: "tocha", position: { x: light, y: 35 } }],
    })
    // O que o Canvas pinta: os tokens que o React já entregou a ele, com os arrastes e os revelados da sessão.
    const painted = () => {
        const later = Date.now() + 1000
        room.beginFrame(later)
        const { items } = vi.mocked(useTokenInteraction).mock.lastCall![1]
        return {
            tokens: Object.fromEntries(new DrawnTokens().compose(items, room.motion(), [], room.glimpse).map((t) => [t.id, t.position.x])),
            light: room.movedSources().get("tocha")?.x,
        }
    }
    const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        drawImage: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D)
    publish(1, 35, [])
    try {
        const view = render(
            <QueryClientProvider client={client}>
                <TableContext.Provider value={room}>
                    <TokenWorkspace campaign={observer} map={scene} publication={1} paused={false} />
                </TableContext.Provider>
            </QueryClientProvider>,
        )
        drag(1, 99, 120)
        receive({ type: "glimpse", first: true, last: true, chunk: JSON.stringify({ items: [token("b", 200)], drawings: [] }) })
        const before = { tokens: { a: 99, b: 200 }, light: 120 }
        expect(painted()).toEqual(before)
        const door = scenario === "porta aberta"
        // Uma porta aberta não muda a revisão dos tokens, e o que já estava revelado continua.
        if (door) publish(1, 35, [[0, 0, 0, 70]], { items: [token("b", 200)], drawings: [] })
        else publish(2, 105, [])
        if (scenario === "novo arraste" || scenario === "cancelar") drag(2, 161, 180)
        if (scenario === "cancelar") receive({ type: "frame", member: "p", session: "drag-2", sequence: 2 })
        // O React ainda não entregou o quadro novo: nada do anterior pode sair antes.
        expect(painted()).toEqual(before)
        await act(async () => {
            await vi.waitFor(() => expect(vi.mocked(useTokenInteraction).mock.lastCall![1].items[0]).toMatchObject(door ? { revision: 1 } : { revision: 2 }))
        })
        await waitFor(() => expect(painted()).toEqual(
            door ? before : scenario === "novo arraste" ? { tokens: { a: 161 }, light: 180 } : { tokens: { a: 105 }, light: undefined },
        ))
        if (door) await waitFor(() => expect(room.frames()).toHaveLength(1))
        view.unmount()
    } finally {
        context.mockRestore()
        room.disconnect()
        client.clear()
    }
})
describe("menu de contexto da porta na mesa publicada (DND-119)", () => {
    // Ícone da porta no ponto (0, 0), onde o MapViewport falso projeta o botão direito.
    const door = { id: "porta", a: { x: 0, y: -35 }, b: { x: 0, y: 35 }, open: false, locked: false, revision: 0 }
    const lia = () => ({
        ...newToken({ kind: "character", characterId: "a", name: "Lia" }, "a".repeat(24), 1, { x: -35, y: 0 }, 1),
        color: "#ffffff",
        canFrame: true,
        canMove: true,
    })
    function mount(role: "owner" | "player") {
        const client = new QueryClient(),
            who = { ...campaign, me: { ...campaign.me, role } }
        const room = new TableSession(who, scene.id, 1, client, vi.fn())
        room.ready = true
        room.bindCanvas(vi.fn())
        let revision = 0
        const publish = (barriers: Board["barriers"], items: Board["items"] = [lia()]) => {
            revision++
            const board: Board = { version: 1, revision, conflicts: [], items, vision: { shared: true, empty: false }, barriers }
            for (const m of fragments({ board, revision, replace: true }, revision))
                act(() => room.receive(m as unknown as Parameters<TableSession["receive"]>[0]))
        }
        const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
            drawImage: vi.fn(),
            clearRect: vi.fn(),
            fillRect: vi.fn(),
        } as unknown as CanvasRenderingContext2D)
        return { client, room, publish, context, who }
    }
    function show(env: ReturnType<typeof mount>) {
        const view = render(
            <QueryClientProvider client={env.client}>
                <TableContext.Provider value={env.room}>
                    <TokenWorkspace campaign={env.who} map={scene} publication={1} paused={false} />
                </TableContext.Provider>
            </QueryClientProvider>,
        )
        const canvas = elements.at(-1)!
        view.container.firstElementChild!.append(canvas)
        return { view, right: () => fireEvent.contextMenu(canvas, { clientX: 1, clientY: 1 }) }
    }
    afterEach(() => vi.restoreAllMocks())
    it("fecha o menu e some com a porta quando o mestre desliga a operação, e volta ao religar, na mesma conexão", async () => {
        const env = mount("player")
        get.mockResolvedValue({ data: { data: { items: [], more: false } } })
        try {
            env.publish({ stamp: "s1", enabled: true, doors: [{ ...door, reach: ["a".repeat(24)] }] })
            const { view, right } = show(env)
            right()
            expect(await screen.findByRole("menuitem", { name: "Abrir" })).not.toHaveAttribute("aria-disabled", "true")
            env.publish({ stamp: "s2", enabled: false, doors: [] })
            await waitFor(() => expect(screen.queryByRole("menuitem", { name: /Abrir/ })).toBeNull())
            right()
            expect(screen.queryByRole("menuitem", { name: /Abrir/ })).toBeNull()
            env.publish({ stamp: "s3", enabled: true, doors: [{ ...door, reach: [] }] })
            right()
            const item = await screen.findByRole("menuitem", { name: /Abrir/ })
            expect(item).toHaveAttribute("aria-disabled", "true")
            expect(item.textContent).toContain("Nenhum personagem perto da porta")
            view.unmount()
        } finally {
            env.context.mockRestore()
            env.room.disconnect()
            env.client.clear()
        }
    })
    it("mostra em Propriedades com quem o token está agrupado (DND-122)", async () => {
        const env = mount("owner")
        try {
            const tocha = { ...lia(), id: "b".repeat(24), name: "Tocha", position: { x: 300, y: 0 } }
            env.publish(undefined, [{ ...lia(), groupId: "g" }, { ...tocha, groupId: "g" }])
            const { view, right } = show(env)
            right()
            fireEvent.click(await screen.findByRole("menuitem", { name: "Propriedades" }))
            expect(await screen.findByText("Agrupados, movem-se juntos: Lia, Tocha")).toBeTruthy()
            env.publish(undefined, [lia(), tocha].map((t) => ({ ...t, revision: 2 })))
            await waitFor(() => expect(screen.queryByText(/Agrupados/)).toBeNull())
            view.unmount()
        } finally {
            env.context.mockRestore()
            env.room.disconnect()
            env.client.clear()
        }
    })
    it("ajusta os PV pelo menu: campo focado, sinal obrigatório, Enter aplica uma vez e fecha (DND-184)", async () => {
        const env = mount("owner")
        const sent = vi.spyOn(env.room, "send").mockImplementation(() => undefined as never)
        const adjustments = () => sent.mock.calls.map(([m]) => m as { type: string; cmd?: object; revision?: number }).filter((m) => m.type === "combat")
        const key = `character:${"a".repeat(24)}`
        const actor = { id: key, key, revision: 4, name: "Lia", kind: "character", tokens: [lia().id], public: true, edit: true, hp: { current: 12, max: 20, temp: 3 }, conditions: [], focus: false, active: false }
        const combat = (sequence: number, extra: object = {}) =>
            act(() => env.room.receive({ type: "combat-state", snapshot: { sequence, revision: 1, encounter: "", status: "ended", round: 0, actors: [{ ...actor, ...extra }] } } as never))
        try {
            env.publish(undefined)
            const { view, right } = show(env)
            combat(1)
            const open = async () => {
                right()
                fireEvent.click(await screen.findByRole("menuitem", { name: "Ajustar PV" }))
                return screen.findByRole("textbox", { name: "Ajuste de PV de Lia" })
            }
            let field = await open()
            await waitFor(() => expect(document.activeElement).toBe(field))
            const popover = screen.getByRole("dialog", { name: "Ajustar PV de Lia" })
            expect(popover.textContent).toContain("12/20 · 3 temp.")
            // Fora da mesa: o `transform` das janelas e o recorte do mapa não o alcançam.
            expect(view.container.contains(popover)).toBe(false)
            const type = (value: string) => fireEvent.change(field, { target: { value } })
            const enter = (extra: object = {}) => fireEvent.keyDown(field, { key: "Enter", ...extra })
            for (const value of ["", "5", "+", "0", "-0", "1.5"]) {
                type(value)
                enter()
                expect(field).toHaveValue(value)
                expect(screen.getByRole("alert").textContent).toContain("Use o sinal")
            }
            type("-5")
            expect(screen.queryByRole("alert")).toBeNull()
            enter({ repeat: true })
            expect(adjustments()).toEqual([])
            const warned = vi.spyOn(toast, "warning")
            act(() => {
                enter()
                enter()
            })
            // O segundo Enter é ignorado: nem repete o ajuste, nem avisa que ele não foi enviado.
            expect(warned).not.toHaveBeenCalled()
            warned.mockRestore()
            expect(adjustments()).toEqual([expect.objectContaining({ revision: 4, cmd: { action: "state", key, change: { action: "damage", amount: 5 } } })])
            await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
            // A anterior ainda espera confirmação: nada é enviado e o texto fica.
            field = await open()
            type("+3")
            enter()
            expect(adjustments()).toHaveLength(1)
            expect(field).toHaveValue("+3")
            act(() => env.room.receive({ type: "combat-ack", operation: (adjustments()[0] as unknown as { operation: string }).operation, revision: 5 } as never))
            fireEvent.keyDown(field, { key: "Escape" })
            await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
            expect(adjustments()).toHaveLength(1)
            // Sem permissão, o campo aberto some.
            field = await open()
            combat(2, { edit: false })
            await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
            // Com a permissão de volta, ele não reabre sozinho.
            combat(3)
            expect(screen.queryByRole("dialog")).toBeNull()
            view.unmount()
        } finally {
            env.context.mockRestore()
            env.room.disconnect()
            env.client.clear()
        }
    })
    /** Mesa do mestre com Lia e, na frente dela, Bia: as duas com PV e na mesma posição. */
    function pair() {
        const env = mount("owner")
        const sent = vi.spyOn(env.room, "send").mockImplementation(() => undefined as never)
        const bia = { ...lia(), id: "b".repeat(24), name: "Bia", order: 2 }
        const actors = [lia(), bia].map((t, i) => ({ id: t.id, key: `character:${t.id}`, revision: 4 + i, name: t.name, kind: "character", tokens: [t.id], public: true, edit: true, hp: { current: 12, max: 20, temp: 0 }, conditions: [], focus: false, active: false }))
        return {
            ...env,
            bia,
            combat: () => act(() => env.room.receive({ type: "combat-state", snapshot: { sequence: 1, revision: 1, encounter: "e", status: "preparing", round: 0, actors } } as never)),
            adjustments: () => sent.mock.calls.map(([m]) => m as { type: string; operation: string; cmd?: object; revision?: number }).filter((m) => m.type === "combat"),
        }
    }
    it("com tokens sobrepostos, as ações rápidas valem para o da frente, e ficha e combate seguem no selecionado (DND-184)", async () => {
        const env = pair()
        try {
            env.publish(undefined, [lia()])
            const { view, right } = show(env)
            env.combat()
            // Seleciona Lia, e só depois Bia para na frente dela.
            right()
            fireEvent.keyDown(await screen.findByRole("menu"), { key: "Escape" })
            await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
            env.publish(undefined, [lia(), env.bia])
            await waitFor(() => expect(vi.mocked(useTokenInteraction).mock.lastCall![1].items).toHaveLength(2))
            right()
            // A seleção continua em Lia, e só as ações rápidas dizem que são de Bia.
            expect((await screen.findByRole("menu")).textContent).toContain("Lia · Visível")
            expect(screen.getByRole("menuitem", { name: /^Rolar iniciativa · Bia/ })).toBeTruthy()
            for (const label of ["Abrir ficha · Bia", "Combate · Bia", "Ajustar PV"]) expect(screen.queryByRole("menuitem", { name: label })).toBeNull()
            fireEvent.click(screen.getByRole("menuitem", { name: "Ajustar PV · Bia" }))
            const field = await screen.findByRole("textbox", { name: "Ajuste de PV de Bia" })
            fireEvent.change(field, { target: { value: "-5" } })
            fireEvent.keyDown(field, { key: "Enter" })
            expect(env.adjustments()).toEqual([expect.objectContaining({ revision: 5, cmd: { action: "state", key: `character:${env.bia.id}`, change: { action: "damage", amount: 5 } } })])
            await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
            act(() => env.room.receive({ type: "combat-ack", operation: env.adjustments()[0].operation, revision: 1 } as never))
            // Escolher Lia sob o ponteiro passa a ação para ela.
            right()
            fireEvent.click(await screen.findByRole("menuitem", { name: "Selecionar sob o ponteiro" }))
            fireEvent.click(await screen.findByRole("menuitem", { name: /Token · Lia/ }))
            fireEvent.click(await screen.findByRole("menuitem", { name: "Ajustar PV" }))
            fireEvent.keyDown(await screen.findByRole("textbox", { name: "Ajuste de PV de Lia" }), { key: "Escape" })
            await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
            // Com Bia na frente, combate e ficha continuam sendo de Lia.
            right()
            fireEvent.click(await screen.findByRole("menuitem", { name: "Combate" }))
            fireEvent.click(await screen.findByRole("menuitem", { name: "Adicionar ao combate" }))
            expect(env.adjustments().at(-1)).toMatchObject({ cmd: { action: "add", key: `character:${lia().id}` } })
            right()
            fireEvent.click(await screen.findByRole("menuitem", { name: "Abrir ficha" }))
            expect(await screen.findByText("Ficha aberta: Lia")).toBeTruthy()
            view.unmount()
        } finally {
            env.context.mockRestore()
            env.room.disconnect()
            env.client.clear()
        }
    })
    it("uma imagem sem ficha na frente não esconde a ficha do selecionado nem empresta as ações rápidas dele (DND-184)", async () => {
        const env = pair()
        try {
            env.publish(undefined, [lia()])
            const { view, right } = show(env)
            env.combat()
            right()
            fireEvent.keyDown(await screen.findByRole("menu"), { key: "Escape" })
            await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
            env.publish(undefined, [lia(), { ...env.bia, id: "c".repeat(24), name: "Estátua" }])
            await waitFor(() => expect(vi.mocked(useTokenInteraction).mock.lastCall![1].items).toHaveLength(2))
            right()
            expect(await screen.findByRole("menuitem", { name: "Abrir ficha" })).toBeTruthy()
            expect(screen.getByRole("menuitem", { name: "Combate" })).toBeTruthy()
            expect(screen.queryByRole("menuitem", { name: /Rolar iniciativa|Ajustar PV/ })).toBeNull()
            view.unmount()
        } finally {
            env.context.mockRestore()
            env.room.disconnect()
            env.client.clear()
        }
    })
    it("ao fechar o ajuste de PV, devolve o foco ao mapa mesmo com uma janela aberta, sem tomá-lo de outro controle (DND-184)", async () => {
        const env = pair()
        const other = document.createElement("input")
        // Janela da mesa com o papel de diálogo, aberta enquanto o mapa é usado.
        const table = document.createElement("div")
        table.setAttribute("role", "dialog")
        table.append(other)
        document.body.append(table)
        try {
            env.publish(undefined, [lia()])
            const { view, right } = show(env)
            env.combat()
            const canvas = elements.at(-1)!
            const open = async () => {
                right()
                fireEvent.click(await screen.findByRole("menuitem", { name: "Ajustar PV" }))
                const field = await screen.findByRole("textbox", { name: "Ajuste de PV de Lia" })
                await waitFor(() => expect(document.activeElement).toBe(field))
                return field
            }
            const closed = () => waitFor(() => expect(screen.queryByRole("textbox", { name: /Ajuste de PV/ })).toBeNull())
            fireEvent.keyDown(await open(), { key: "Escape" })
            await closed()
            await waitFor(() => expect(document.activeElement).toBe(canvas))
            const field = await open()
            fireEvent.change(field, { target: { value: "+5" } })
            fireEvent.keyDown(field, { key: "Enter" })
            await closed()
            await waitFor(() => expect(document.activeElement).toBe(canvas))
            expect(env.adjustments()).toHaveLength(1)
            // Outro controle tomou o foco no fechamento: ele fica lá.
            const focus = vi.spyOn(canvas, "focus")
            const last = await open()
            focus.mockClear()
            // O Radix avisa o popover, já fora da tela, na hora de devolver o foco: é aí que `onCloseAutoFocus` decide.
            const returned = vi.fn()
            last.closest('[role="dialog"]')!.addEventListener("focusScope.autoFocusOnUnmount", returned)
            fireEvent.keyDown(last, { key: "Escape" })
            other.focus()
            await closed()
            await waitFor(() => expect(returned).toHaveBeenCalledOnce())
            expect(focus).not.toHaveBeenCalled()
            expect(document.activeElement).toBe(other)
            view.unmount()
        } finally {
            table.remove()
            env.context.mockRestore()
            env.room.disconnect()
            env.client.clear()
        }
    })
    it("o pedido de teste abre sobre a mesa, sai durante a pausa da conexão e volta depois dela (DND-187)", async () => {
        const env = mount("player")
        const check = {
            id: "c".repeat(24),
            revision: 1,
            createdAt: "2026-01-01T00:00:00.000Z",
            kind: "skill",
            choice: "Percepção",
            mode: "normal",
            modifierParts: [],
            visibility: "public",
            targets: [{ operation: "11111111-1111-4111-8111-111111111111", memberId: "m", name: "Lia", status: "pending" }],
        }
        get.mockImplementation(async (url: string) => ({ data: { data: { items: url.endsWith("/checks") ? [check] : [], more: false } } }))
        try {
            env.publish(undefined)
            const ui = (paused: boolean) => (
                <QueryClientProvider client={env.client}>
                    <TableContext.Provider value={env.room}>
                        <TokenWorkspace campaign={env.who} map={scene} publication={1} paused={paused} />
                    </TableContext.Provider>
                </QueryClientProvider>
            )
            interrupt.mockClear()
            const view = render(ui(false))
            const dialog = await screen.findByRole("alertdialog", { name: "Teste de Percepção" })
            // Fora do mapa e acima de janelas, menus e chat.
            expect(view.container.contains(dialog)).toBe(false)
            expect(dialog.className).toContain("z-[10010]")
            expect(interrupt).toHaveBeenCalled()
            view.rerender(ui(true))
            await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
            view.rerender(ui(false))
            expect(await screen.findByRole("alertdialog", { name: "Teste de Percepção" })).toBeTruthy()
            view.unmount()
        } finally {
            get.mockReset()
            env.context.mockRestore()
            env.room.disconnect()
            env.client.clear()
        }
    })
    it("abre as ações da porta com o editor de paredes aberto e não usa a autoria antiga da sala", async () => {
        const env = mount("owner")
        const graph = corridor()
        try {
            env.publish({ stamp: "s1", enabled: false, graph, doors: [{ ...door, id: graph.doors[0].id }] })
            const { view, right } = show(env)
            fireEvent.click(screen.getByLabelText("Paredes e portas"))
            expect(screen.getByLabelText("Paredes e portas")).toHaveAttribute("aria-pressed", "true")
            const command = vi.spyOn(env.room, "command").mockResolvedValue(undefined as never)
            // Autoria ainda presa ao token de antes (ex.: seleção limpa por Medir): o menu segue a seleção vazia.
            env.room.setActing("a".repeat(24))
            right()
            fireEvent.click(await screen.findByRole("menuitem", { name: "Trancar" }))
            expect(screen.getByLabelText("Paredes e portas")).toHaveAttribute("aria-pressed", "true")
            await waitFor(() => expect(command).toHaveBeenCalledOnce())
            const [kind, cmd] = command.mock.calls[0] as unknown as [string, { action: string; graph: typeof graph; as?: string }]
            expect(kind).toBe("barriers")
            expect(cmd.action).toBe("replace")
            expect(cmd.graph.doors[0]).toMatchObject({ locked: true, open: false })
            expect(cmd).not.toHaveProperty("as")
            view.unmount()
        } finally {
            env.context.mockRestore()
            env.room.disconnect()
            env.client.clear()
        }
    })
})
it.each(["normal", "desconexão", "confirmação", "timeout"])("protege a reabertura durante a recarga iniciada online: %s", async (scenario) => {
    const client = new QueryClient()
    const posted = Promise.withResolvers<void>()
    const pending = Promise.withResolvers<void>()
    const restored = { ...scene, revision: 3, image: "/original", mapVersionId: "v2", grid: { ...initialGrid, size: 90 } }
    const reading = vi.fn(async () => {
        await pending.promise
        return shelf(restored)
    })
    library.mockImplementation(function useLibrary() {
        return useQuery({ queryKey: ["scenes"], queryFn: reading, initialData: shelf(scene), staleTime: Infinity })
    })
    get.mockResolvedValue({ data: { ...board(2).data, barriers: { graph: emptyGraph(), doors: [], stamp: "b", pendingMap: true } } })
    post.mockImplementationOnce(async () => {
        await posted.promise
        get.mockResolvedValue(board(3))
        return { data: { data: { sceneRevision: 3 } } }
    })
    vi.stubGlobal("confirm", () => true)
    const windows = (main: boolean) => (
        <QueryClientProvider client={client}>
            {main && <CampaignScenes key="main" campaign={{ ...campaign, status: "active" }} paused={false} maps={vi.fn()} visible />}
            {scenario === "timeout" && (
                <CampaignScenes key="combat" campaign={{ ...campaign, status: "active" }} paused={false} maps={vi.fn()} visible />
            )}
        </QueryClientProvider>
    )
    const view = render(windows(true))
    try {
        fireEvent.click(screen.getAllByText("Preparar")[0])
        if (scenario === "confirmação") fireEvent.change(screen.getByLabelText("Nome da cena"), { target: { value: "Local" } })
        fireEvent.click(await screen.findByLabelText("Paredes e portas"))
        fireEvent.click(screen.getByText("Descartar rascunho"))
        fireEvent.click(screen.getByText("Confirmar descarte"))
        if (scenario === "confirmação") {
            fireEvent.click(screen.getByText("Cancelar"))
            expect(await screen.findByText("Descartar")).toBeEnabled()
            expect(reading).not.toHaveBeenCalled()
        }
        if (scenario === "timeout") vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
        await act(async () => posted.resolve())
        if (scenario === "timeout") {
            expect(reading).toHaveBeenCalledOnce()
            await act(async () => vi.advanceTimersByTimeAsync(10001))
            vi.useRealTimers()
            expect(screen.getByText("Recarregar sem perder rascunho")).toBeTruthy()
            fireEvent.click(screen.getByText("Cancelar"))
            expect(screen.queryByLabelText("Nome da cena")).toBeNull()
            view.rerender(windows(false))
            expect(screen.getByText("Preparar")).toBeDisabled()
            view.rerender(windows(true))
            expect(screen.getAllByText("Preparar")).toHaveLength(2)
            for (const button of screen.getAllByText("Preparar")) expect(button).toBeDisabled()
            reading.mockResolvedValueOnce(shelf(scene))
            fireEvent.click(screen.getAllByText("Atualizar cena")[0])
            await waitFor(() => expect(client.isFetching({ queryKey: ["scenes"] })).toBe(0))
            for (const button of screen.getAllByText("Preparar")) expect(button).toBeDisabled()
            fireEvent.click(screen.getAllByText("Atualizar cena")[1])
            await act(async () => pending.resolve())
            await waitFor(() => {
                for (const button of screen.getAllByText("Preparar")) expect(button).toBeEnabled()
            })
            fireEvent.click(screen.getAllByText("Preparar")[0])
            expect(screen.getByLabelText("/original")).toHaveAttribute("data-cell", "90")
            return
        }
        await waitFor(() => expect(reading).toHaveBeenCalledOnce())
        expect(onlineManager.isOnline()).toBe(true)
        if (scenario === "confirmação") {
            expect(screen.getByText("Descartar")).toBeDisabled()
            fireEvent.click(screen.getByText("Descartar"))
            expect(screen.getByDisplayValue("Local")).toBeTruthy()
            await act(async () => pending.resolve())
            await waitFor(() => expect(screen.getByText("Descartar")).toBeEnabled())
            fireEvent.click(screen.getByText("Descartar"))
            expect(screen.queryByLabelText("Nome da cena")).toBeNull()
            return
        }
        if (scenario === "desconexão") {
            act(() => onlineManager.setOnline(false))
            expect(await screen.findByText(/Sem conexão/)).toBeTruthy()
            expect(screen.getByText("Recarregar sem perder rascunho")).toBeTruthy()
            fireEvent.click(screen.getByText("Cancelar"))
            expect(screen.queryByLabelText("Nome da cena")).toBeNull()
            return
        }
        fireEvent.click(screen.getByText("Preparando: Torre").closest("[data-glass-window]")!.querySelector("button:has(.lucide-x)")!)
        expect(screen.getByText("Cancelar")).toBeDisabled()
        expect(screen.getByText("Preparar")).toBeDisabled()
        await act(async () => pending.resolve())
        await screen.findByLabelText("/original")
        fireEvent.click(screen.getByText("Cancelar"))
        fireEvent.click(screen.getByText("Preparar"))
        expect(screen.getByLabelText("/original")).toHaveAttribute("data-cell", "90")
        expect(screen.queryByLabelText("/map")).toBeNull()
    } finally {
        vi.useRealTimers()
        posted.resolve()
        view.unmount()
        pending.resolve()
        onlineManager.setOnline(true)
        client.clear()
        vi.unstubAllGlobals()
    }
})
it.each([false, true])("permite sair durante a consulta pausada após o descarte (nome alterado: %s)", async (dirty) => {
    const client = new QueryClient(), close = vi.fn()
    const key = ["restaurar-cena"]
    const reload = () => client.fetchQuery({ queryKey: key, queryFn: async () => ({ ...scene, revision: 3 }) })
    get.mockResolvedValue({ data: { ...board(2).data, barriers: { graph: emptyGraph(), doors: [], stamp: "b", pendingMap: true } } })
    post.mockImplementationOnce(async () => {
        onlineManager.setOnline(false)
        return { data: { data: { sceneRevision: 3 } } }
    })
    vi.stubGlobal("confirm", () => true)
    const view = render(<QueryClientProvider client={client}>
        <SceneEditorWindow campaign={campaign} initial={scene} close={close} save={vi.fn()} locked={false} busy={false}
            maps={vi.fn()} reload={reload} visible />
    </QueryClientProvider>)
    try {
        if (dirty) fireEvent.change(screen.getByLabelText("Nome da cena"), { target: { value: "Local" } })
        fireEvent.click(await screen.findByLabelText("Paredes e portas"))
        fireEvent.click(screen.getByText("Descartar rascunho"))
        fireEvent.click(screen.getByText("Confirmar descarte"))
        await waitFor(() => expect(client.getQueryState(key)?.fetchStatus).toBe("paused"))
        expect(await screen.findByText(/Recarregar sem perder rascunho/)).toBeTruthy()
        expect(screen.getByText("Salvar preparação")).toBeDisabled()
        expect(screen.getByText("Descartar rascunho")).toBeDisabled()
        if (dirty) {
            fireEvent.click(screen.getByText("Preparando: Local").closest("[data-glass-window]")!.querySelector("button:has(.lucide-x)")!)
            expect(close).not.toHaveBeenCalled()
            fireEvent.click(await screen.findByText("Descartar"))
        } else fireEvent.click(screen.getByText("Cancelar"))
        expect(close).toHaveBeenCalledOnce()
    } finally {
        view.unmount()
        onlineManager.setOnline(true)
        client.clear()
        vi.unstubAllGlobals()
    }
})
it.each([false, true])("sincroniza mapa, grade e porta ao descartar a troca sem sair do editor (falha inicial: %s)", async (failure) => {
    const restored = { ...scene, revision: 3, image: "/original", mapName: "Original", mapId: "b", mapVersionId: "v2", grid: { ...initialGrid, size: 90 } }
    const pending = Promise.withResolvers<typeof restored | undefined>()
    const reload = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(restored)
    const graph = corridor(false, true)
    get.mockResolvedValue({ data: { ...board(2).data, barriers: { graph: emptyGraph(), doors: [], stamp: "b", pendingMap: true } } })
    post.mockImplementationOnce(async () => {
        get.mockResolvedValue({ data: { ...board(3).data, barriers: { graph, stamp: "a", enabled: true, doors: [
            { ...graph.doors[0], a: { x: 105, y: 0 }, b: { x: 105, y: 70 } },
        ] } } })
        return { data: { data: { sceneRevision: 3 } } }
    })
    vi.stubGlobal("confirm", () => true)
    try {
        render(<QueryClientProvider client={new QueryClient()}>
            <SceneEditorWindow campaign={campaign} initial={scene} close={vi.fn()} save={vi.fn()} locked={false} busy={false}
                maps={vi.fn()} reload={reload} visible />
        </QueryClientProvider>)
        fireEvent.change(screen.getByLabelText("Nome da cena"), { target: { value: "Local" } })
        fireEvent.click(await screen.findByLabelText("Paredes e portas"))
        fireEvent.click(screen.getByText("Descartar rascunho"))
        fireEvent.click(screen.getByText("Confirmar descarte"))
        await waitFor(() => expect(reload).toHaveBeenCalledOnce())
        expect(screen.getByText("Descartar rascunho")).toBeDisabled()
        await act(async () => pending.resolve(failure ? undefined : restored))
        if (failure) {
            expect(screen.getByText("Salvar preparação")).toBeDisabled()
            fireEvent.click(await screen.findByText("Recarregar sem perder rascunho"))
            fireEvent.click(await screen.findByText(/Usar revisão atual/))
        }
        expect(await screen.findByLabelText("/original")).toHaveAttribute("data-cell", "90")
        expect(screen.queryByLabelText("/map")).toBeNull()
        expect(screen.getByText(/Original · v1/)).toBeTruthy()
        expect(screen.getByDisplayValue("Local")).toBeTruthy()
        await waitFor(() => expect(screen.getByLabelText("Paredes e portas")).toBeEnabled())
        act(() => {
            for (const type of ["pointerdown", "pointerup"]) tools.dispatch(new PointerEvent(type), { x: 105, y: 15 })
        })
        expect(screen.getByLabelText("Largura do vão")).toBeTruthy()
        expect(screen.queryByText("Descartar rascunho")).toBeNull()
    } finally {
        vi.unstubAllGlobals()
    }
})
it("preserva o campo local ao sincronizar a grade e oculta o portal ao minimizar a preparação", async () => {
    const client = new QueryClient()
    const pet = { ...newToken({ kind: "npc", name: "Lobo", npcId: "n" }, "a", 1, { x: 0, y: 0 }, 1), canFrame: true, image: "/pet" }
    get.mockResolvedValue({ data: { ...board(3).data, items: [pet] } })
    const remote = { ...scene, revision: 3, mapVersionId: "v2", image: "/novo", grid: { ...initialGrid, size: 90 } }
    render(
        <QueryClientProvider client={client}>
            <WindowProvider>
                <SceneEditorWindow
                    campaign={campaign}
                    initial={scene}
                    close={vi.fn()}
                    save={vi.fn()}
                    locked={false}
                    busy={false}
                    maps={vi.fn()}
                    reload={async () => remote}
                    visible
                />
            </WindowProvider>
        </QueryClientProvider>,
    )
    fireEvent.change(screen.getByLabelText("Nome da cena"), { target: { value: "Local" } })
    fireEvent.click(await screen.findByText(/Cena alterada/))
    expect(screen.getByLabelText("Camadas")).toHaveProperty("disabled", true)
    fireEvent.click(await screen.findByText(/Usar revisão atual/))
    await waitFor(() => expect(screen.getByLabelText("Camadas")).toHaveProperty("disabled", false))
    expect(screen.getByLabelText("/novo")).toBeTruthy()
    expect(screen.getByDisplayValue("Local")).toBeTruthy()
    fireEvent.click(screen.getByLabelText("Camadas"))
    expect(screen.getByText("Decoração")).toBeTruthy()
    const style = document.createElement('style')
    const css = readFileSync('src/app/globals.css', 'utf8')
    style.textContent = `:root { --safe-left: 44px; --safe-right: 8px; } ${css.match(/\.safe-window-layer\s*\{[^}]+\}/)?.[0]}`
    document.head.append(style)
    try {
        for (const title of ['Preparando: Local', 'Decoração']) {
            const portal = screen.getByText(title).closest('[data-glass-window]')!.closest('.fixed')!
            expect(getComputedStyle(portal).left).toBe('44px')
            expect(getComputedStyle(portal).right).toBe('8px')
        }
    } finally { style.remove() }
    fireEvent.click(screen.getByText("Preparando: Local").closest("[data-glass-window]")!.querySelector("button:has(.lucide-minus)")!)
    expect(screen.getByText("Decoração").closest("[hidden][inert]")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /^Restaurar janela Preparando/ }))
    expect(screen.getByText("Decoração").closest("[hidden]")).toBeNull()
    fireEvent.click(screen.getByText("Lobo"))
    // Sem botão flutuante no token: as propriedades abrem pelo menu do botão direito.
    expect(screen.queryByRole("button", { name: /^(Propriedades|Enquadrar)$/ })).toBeNull()
    fireEvent.contextMenu(mapCanvas("/novo"))
    fireEvent.click(await screen.findByRole("menuitem", { name: "Propriedades" }))
    await screen.findByRole("slider")
    for (let n = 0; n < 2; n++) fireEvent.keyDown(screen.getByRole("slider"), { key: "PageUp" })
    fireEvent.change(screen.getByDisplayValue("Lobo"), { target: { value: "Lobo cinza" } })
    fireEvent.click(screen.getByText("Preparando: Local").closest("[data-glass-window]")!.querySelector("button:has(.lucide-minus)")!)
    expect(screen.getByDisplayValue("Lobo cinza").closest("fieldset:disabled")).toBeTruthy()
    expect(screen.queryByRole("slider")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /^Restaurar janela Preparando/ }))
    expect(screen.getByDisplayValue("Lobo cinza").closest("[hidden]")).toBeNull()
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "2")
})
it("remove o token da preparação sem confirmação e fecha as propriedades", async () => {
    const pet = { ...newToken({ kind: "npc", name: "Lobo", npcId: "n" }, "a", 1, { x: 0, y: 0 }, 1), canFrame: false, canMove: true }
    get.mockResolvedValue({ data: { ...board(2).data, items: [pet] } })
    post.mockClear()
    post.mockResolvedValue({ data: { data: {} } })
    render(
        <QueryClientProvider client={new QueryClient()}>
            <SceneEditorWindow
                campaign={campaign}
                initial={scene}
                close={vi.fn()}
                save={vi.fn()}
                locked={false}
                busy={false}
                maps={vi.fn()}
                reload={async () => scene}
                visible
            />
        </QueryClientProvider>,
    )
    await waitFor(() => expect(screen.getByLabelText("Camadas")).toBeEnabled())
    fireEvent.click(screen.getByLabelText("Camadas"))
    fireEvent.click(screen.getByText("Lobo"))
    fireEvent.contextMenu(mapCanvas("/map"))
    fireEvent.click(await screen.findByRole("menuitem", { name: "Propriedades" }))
    fireEvent.click(await screen.findByRole("button", { name: "Remover" }))
    expect(screen.queryByRole("alertdialog")).toBeNull()
    await waitFor(() => expect(post).toHaveBeenCalledOnce())
    expect(JSON.stringify(post.mock.calls[0])).toContain('"action":"delete"')
    expect(screen.queryByRole("heading", { name: "Ações" })).toBeNull()
})
it("guarda o GIF enviado com a preparação minimizada até o mestre pedir para posicionar", async () => {
    get.mockResolvedValue(board(2))
    let finish!: (value: unknown) => void
    post.mockImplementationOnce(
        () =>
            new Promise((resolve) => {
                finish = resolve
            }),
    )
    render(
        <QueryClientProvider client={new QueryClient()}>
            <WindowProvider>
                <SceneEditorWindow
                    campaign={campaign}
                    initial={scene}
                    close={vi.fn()}
                    save={vi.fn()}
                    locked={false}
                    busy={false}
                    maps={vi.fn()}
                    reload={async () => scene}
                    visible
                />
            </WindowProvider>
        </QueryClientProvider>,
    )
    await waitFor(() => expect(screen.getByLabelText("Adicionar token")).toHaveProperty("disabled", false))
    fireEvent.click(screen.getByLabelText("Adicionar token"))
    fireEvent.click(screen.getByText("Imagem"))
    const input = screen.getByLabelText("Enviar imagem")
    Object.defineProperty(input, "files", { value: [new File(["gif"], "lobo.gif", { type: "image/gif" })] })
    fireEvent.change(input)
    expect(screen.getByText("Enviando…")).toBeTruthy()
    fireEvent.click(screen.getByText("Preparando: Torre").closest("[data-glass-window]")!.querySelector("button:has(.lucide-minus)")!)
    post.mockResolvedValueOnce({ data: { id: "token-gif" } })
    await act(async () => finish({ data: { id: "gif" } }))
    expect(post).toHaveBeenCalledWith(expect.stringMatching(/\/media\/gif\/token-asset$/), null, expect.anything())
    expect(screen.getByText("Posicionar na mesa · lobo.gif").closest("[hidden]")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /^Restaurar janela Preparando/ }))
    expect(screen.queryByText(/lobo.gif · Cancelar/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Posicionar na mesa · lobo.gif" }))
    expect(screen.getByText(/lobo.gif · Cancelar/)).toBeTruthy()
})
it("a mesa ocupa a tela de borda a borda, e o mapa abre preenchendo-a", () => {
    get.mockResolvedValue(board(2))
    render(
        <QueryClientProvider client={new QueryClient()}>
            <CampaignTable campaign={campaign} paused={false} presence={null} />
        </QueryClientProvider>,
    )
    expect(document.querySelector("[data-campaign-table]")).toHaveClass("fixed", "inset-0")
    expect(mapCanvas("/map").parentElement!.className).not.toContain("rounded")
})
it("reinicia a sessão de gestos conservando a câmera apenas na mesma imagem", () => {
    get.mockResolvedValue(board(2))
    const client = new QueryClient()
    const view = () => (
        <QueryClientProvider client={client}>
            <CampaignTable campaign={campaign} paused={false} presence={undefined as never} />
        </QueryClientProvider>
    )
    const { rerender } = render(view())
    const first = cameras.at(-1)!
    first.current = { x: 12, y: 100, zoom: 3 }
    const count = cameras.length
    table.version++
    rerender(view())
    expect(cameras.length).toBeGreaterThan(count)
    expect(cameras.at(-1)?.current).toEqual(first.current)
    table.activeScene = { ...scene, imageRevision: 2 }
    rerender(view())
    expect(cameras.at(-1)?.current).toBeNull()
})
