/** @vitest-environment happy-dom */
import { readFileSync } from "node:fs"
import { useState, type ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FloorCurtain } from "@/features/campaigns/components/floors/FloorCurtain"
import { FloorRequests, FloorRequestsMenu } from "@/features/campaigns/components/floors/FloorRequests"
import { FloorSwitcher } from "@/features/campaigns/components/floors/FloorSwitcher"
import { PassageBar } from "@/features/campaigns/components/floors/PassageBar"
import { PlaceEditorWindow } from "@/features/campaigns/components/floors/PlaceEditorWindow"
import { ReturnToMaster } from "@/features/campaigns/components/table/ReturnToMaster"
import { TableParticipants } from "@/features/campaigns/components/table/TableParticipants"
import { elevationLabel, type FloorState, type PassageView, type Place } from "@/features/campaigns/floors/schema"
import { crossings, crossLabel } from "@/features/campaigns/floors/view"
import { useCampaignFloors, type CampaignFloors } from "@/features/campaigns/hooks/useCampaignFloors"
import type { CampaignPlaces } from "@/features/campaigns/hooks/useCampaignPlaces"
import type { Scene, Table } from "@/features/campaigns/scenes/schema"
import { useHeaderAlerts } from "@/features/campaigns/table/header-alerts"
import { changes } from "@/features/campaigns/tokens/inspector-draft"
import type { View } from "@/features/campaigns/tokens/schema"
import type { Campaign } from "@/features/campaigns/types"

const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), error: vi.fn(), success: vi.fn(), reduced: false }))
vi.mock("sonner", () => ({ toast: { error: m.error, success: m.success } }))
vi.mock("@/lib/api", () => ({
    api: { get: m.get, post: m.post },
    apiErrorMessage: (_: unknown, fallback: string) => fallback,
    unwrapApi: (x: { data: unknown }) => x.data,
}))
vi.mock("framer-motion", async (original) => ({ ...(await original<object>()), useReducedMotion: () => m.reduced }))
vi.mock("@/features/campaigns/components/table/PreparationWindow", async () => {
    const { createContext } = await import("react")
    return { PreparationCloseGuard: createContext(null), PreparationWindow: ({ children }: { children: ReactNode }) => <div>{children}</div> }
})
vi.mock("@/features/campaigns/components/maps/SceneViewport", async () => {
    const { useEffect } = await import("react")
    return {
        SceneViewport: ({ map, onControl }: { map: Scene; onControl: (c: unknown) => void }) => {
            useEffect(() => {
                const el = document.querySelector(`[data-map="${map.id}"]`)!
                onControl({ element: () => el, register: () => () => {}, invalidate() {}, toWorldClient: (x: number, y: number) => ({ x: x * 2, y: y * 2 }) })
                return () => onControl(null)
            }, [map.id, onControl])
            return <canvas data-map={map.id} />
        },
    }
})
afterEach(cleanup)
beforeEach(() => {
    vi.clearAllMocks()
    m.reduced = false
})

const A = "a".repeat(24),
    B = "b".repeat(24)
const master = { id: "c", accessVersion: 4, me: { id: "gm", role: "owner", userId: "u" }, members: [{ id: "p1", name: "Ana" }] } as unknown as Campaign,
    player = { ...master, me: { id: "p1", role: "player", userId: "u1" } } as unknown as Campaign
const table = (id: string, version = 7, name = "Térreo") =>
    ({ version, activeScene: { id, name, floor: { name, elevation: 0, unit: "m" } } }) as unknown as Table
const passage = (over: Partial<PassageView> = {}): PassageView => ({
    id: "e".repeat(24),
    kind: "stairs",
    name: "Escada norte",
    x: 0,
    y: 0,
    toward: "up",
    mode: "free",
    locked: false,
    reach: ["hero", "pet"],
    ...over,
})
const token = (id: string, self = false) => ({ id, name: id, revision: 3, self }) as unknown as View
const items = [token("hero", true), token("pet"), token("longe")]
const state = (over: Partial<FloorState> = {}): FloorState => ({
    version: 7,
    unit: "m",
    current: A,
    floors: [
        { id: A, name: "Térreo", elevation: 0, members: ["p1"] },
        { id: B, name: "Torre", elevation: 6, members: [] },
    ],
    requests: [],
    ...over,
})
const floorsOf = (s?: FloorState) => ({ state: s, busy: false, visit: vi.fn(), send: vi.fn() }) as unknown as CampaignFloors & Record<"visit" | "send", ReturnType<typeof vi.fn>>

describe("passagens ao alcance", () => {
    it("o rótulo diz a direção e o pedido, sem citar o destino", () => {
        expect(crossLabel(passage(), false)).toBe("Subir por Escada norte")
        expect(crossLabel(passage({ toward: "down", mode: "request" }), false)).toBe("Pedir para descer por Escada norte")
        expect(crossLabel(passage({ mode: "request" }), true)).toBe("Subir por Escada norte")
        expect(crossLabel(passage({ toward: "level", name: "Portal" }), false)).toBe("Atravessar Portal")
    })
    it("o jogador começa pelo próprio personagem e o mestre só pelos tokens selecionados", () => {
        expect(crossings([passage()], items, [], false)[0].chosen).toEqual(["hero"])
        expect(crossings([passage()], items, ["pet"], false)[0].chosen).toEqual(["pet"])
        expect(crossings([passage()], items, [], true)).toEqual([])
        expect(crossings([passage()], items, ["pet", "longe"], true)[0].chosen).toEqual(["pet"])
        expect(crossings([passage({ reach: [] })], items, [], false)).toEqual([])
    })
    const bar = (floors: CampaignFloors, p: PassageView[], props = {}) =>
        render(<PassageBar passages={p} items={items} selection={[]} owner={false} memberId="p1" disabled={false} floors={floors} {...props} />)
    it("com um token só ao alcance, atravessa direto com a revisão dele", () => {
        const floors = floorsOf(state())
        bar(floors, [passage({ reach: ["hero"] })])
        fireEvent.click(screen.getByRole("button", { name: "Subir por Escada norte" }))
        expect(floors.send).toHaveBeenCalledWith({ action: "cross", passage: "e".repeat(24), tokens: [{ id: "hero", revision: 3 }] })
    })
    it("com companheiro por perto, pergunta quem vai junto", () => {
        const floors = floorsOf(state())
        bar(floors, [passage()])
        fireEvent.click(screen.getByRole("button", { name: "Subir por Escada norte" }))
        expect(floors.send).not.toHaveBeenCalled()
        expect(screen.queryByRole("checkbox", { name: "longe" })).toBeNull()
        fireEvent.click(screen.getByRole("checkbox", { name: "pet" }))
        fireEvent.click(screen.getByRole("button", { name: "Atravessar" }))
        expect(floors.send.mock.calls[0][0].tokens).toEqual([
            { id: "hero", revision: 3 },
            { id: "pet", revision: 3 },
        ])
    })
    it("trancada não atravessa, e o pedido feito mostra a espera com cancelamento", () => {
        const view = bar(floorsOf(state()), [passage({ locked: true })])
        expect(screen.getByRole("button", { name: "Escada norte · Trancada" })).toHaveProperty("disabled", true)
        view.unmount()
        const request = { operation: "op", status: "pending" as const, memberId: "p1", tokens: ["hero"], passage: "Escada norte", createdAt: "" }
        const floors = floorsOf(state({ requests: [request] }))
        bar(floors, [passage()])
        expect(screen.getByRole("status").textContent).toContain("Esperando o mestre · Escada norte")
        fireEvent.click(screen.getByRole("button", { name: "Cancelar pedido" }))
        expect(floors.send).toHaveBeenCalledWith({ action: "cancel", target: "op" })
    })
})

it("o mestre visita andares, vê quem está em cada um e traz de volta", async () => {
    const floors = floorsOf(state({ recent: [{ operation: "op", status: "done", memberId: "p1", tokens: ["hero"], from: A, to: B, createdAt: "" }] }))
    render(<FloorSwitcher campaign={master} floors={floors} />)
    const open = () => fireEvent.pointerDown(screen.getByRole("button", { name: /^Andar: Térreo · 0 m/ }), { button: 0, ctrlKey: false })
    open()
    const list = (await screen.findAllByRole("menuitem")).map((i) => i.textContent)
    expect(list).toEqual(["Torre · +6 m", "Térreo · 0 mAna", "heroTorre → Térreo"])
    fireEvent.click(screen.getByRole("menuitem", { name: /Torre · / }))
    expect(floors.visit).toHaveBeenCalledWith(B)
    open()
    fireEvent.click(await screen.findByRole("menuitem", { name: /Torre → Térreo/ }))
    expect(floors.send).toHaveBeenCalledWith({ action: "return", target: "op" })
})
it("mesa de uma cena só não mostra nada de andares, e o jogador de um andar só vê o nome", () => {
    const { container, rerender } = render(<FloorSwitcher campaign={player} floors={floorsOf()} />)
    expect(container.innerHTML).toBe("")
    rerender(<FloorSwitcher campaign={player} floors={floorsOf(state({ floors: [{ id: A, name: "Térreo", elevation: 0 }] }))} />)
    expect(container.textContent).toBe("Térreo · 0 m")
    expect(screen.queryByRole("button")).toBeNull()
})
it("o pedido chega só ao mestre, com origem e destino, e pode ser liberado ou recusado", () => {
    const floors = floorsOf(
        state({ requests: [{ operation: "op", status: "pending", memberId: "p1", tokens: ["hero", "pet"], passage: "Escada", from: A, to: B, createdAt: "" }] }),
    )
    const view = render(<FloorRequests campaign={player} floors={floors} />)
    expect(view.container.innerHTML).toBe("")
    view.rerender(<FloorRequests campaign={master} floors={floors} />)
    const card = screen.getByRole("region", { name: "Pedido de Ana" })
    expect(card.textContent).toContain("Ana quer levar hero, pet por Escada: Térreo → Torre")
    // Encostado à direita, sem coluna do zoom. O desvio do painel de vídeos vem dele (`placeRequests`).
    for (const place of ["right-[calc(var(--table-right,0px)_+_0.5rem_+_var(--requests-right,0px))]", "w-[var(--requests-width,18rem)]", "max-h-[max(var(--requests-least,4rem),"])
        expect(card.parentElement!.className).toContain(place)
    expect(card.parentElement!.className).toMatch(/max-h-\S+var\(--requests-top,0px\)_-_var\(--requests-bottom,0px\)/)
    fireEvent.click(within(card).getByRole("button", { name: "Liberar" }))
    fireEvent.click(within(card).getByRole("button", { name: "Recusar" }))
    expect(floors.send.mock.calls.map(([a]) => a.action)).toEqual(["approve", "refuse"])
})
it("no cabeçalho, um menu conta os pedidos, avisa no ícone e deixa responder a cada um", async () => {
    const request = (operation: string) => ({ operation, status: "pending" as const, memberId: "p1", tokens: ["hero"], from: A, to: B, createdAt: "" })
    const floors = floorsOf(state({ requests: [request("op1"), request("op2")] }))
    const Alerts = () => <output>{useHeaderAlerts().map(({ text }) => text).join()}</output>
    const menu = (campaign: Campaign, on: CampaignFloors) => (
        <>
            <Alerts />
            <FloorRequestsMenu campaign={campaign} floors={on} />
        </>
    )
    const view = render(menu(player, floors))
    expect(screen.queryByRole("button")).toBeNull()
    expect(screen.getByRole("status").textContent).toBe("")
    view.rerender(menu(master, floors))
    expect(screen.getByRole("status").textContent).toBe("Pedidos de travessia: 2")
    for (const [action, name] of [["approve", "Liberar"], ["refuse", "Recusar"]] as const) {
        fireEvent.pointerDown(screen.getByRole("button", { name: "Pedidos de travessia: 2" }), { button: 0, ctrlKey: false })
        const second = (await screen.findAllByRole("group", { name: "Pedido de Ana" }))[1]!
        expect(second.textContent).toContain("Ana quer levar hero por uma passagem: Térreo → Torre")
        fireEvent.click(within(second).getByRole("menuitem", { name }))
        expect(floors.send).toHaveBeenLastCalledWith({ action, target: "op2" })
    }
    view.rerender(menu(master, floorsOf(state())))
    expect(screen.queryByRole("button")).toBeNull()
    expect(screen.getByRole("status").textContent).toBe("")
})
it("o pedido desce para baixo do botão de voltar à visão do mestre", () => {
    const back = vi.fn()
    render(<ReturnToMaster name="Ana" onReturn={back} />)
    const button = screen.getByRole("button", { name: /Voltar à visão do mestre/ })
    fireEvent.click(button)
    expect(back).toHaveBeenCalledOnce()
    const place = button.parentElement!
    expect(place).toHaveAttribute("data-table-watch")
    expect(place.className).toContain("top-[calc(var(--table-top,0px)_+_0.5rem)]")
    // Centralizado entre as duas bordas.
    expect(place.className).toContain("right-[calc(var(--table-right,0px)_+_0.5rem)]")
    const request = { operation: "op", status: "pending" as const, memberId: "p1", tokens: ["hero"], from: A, to: B, createdAt: "" }
    render(<FloorRequests campaign={master} floors={floorsOf(state({ requests: [request] }))} />)
    expect(screen.getByRole("region", { name: "Pedido de Ana" }).parentElement!.className).toContain(
        "top-[calc(var(--table-top,0px)_+_var(--table-watch,0px)_+_0.5rem_+_var(--requests-top,0px))]",
    )
    // Os dois partem do mesmo topo: a reserva precisa caber o botão, que no toque tem 2.75rem.
    const reserve = readFileSync("src/app/globals.css", "utf8").match(/:has\(\[data-table-watch\]\) \{ --table-watch: ([\d.]+)rem/)![1]
    expect(Number(reserve)).toBeGreaterThanOrEqual(2.75 + 0.5)
})
// O happy-dom não calcula leiaute: as contas do CSS são refeitas com as medidas de cada tela.
it.each([
    { tela: "celular deitado", height: 390, compact: "side", windows: 44 },
    { tela: "celular em pé", height: 844, compact: "bottom", windows: 44 },
    { tela: "desktop", height: 768, compact: "", windows: 40 },
    { tela: "desktop com duas linhas de janelas", height: 768, compact: "", windows: 88 },
])("em Ver como, a lista de pedidos termina acima dos controles da base e rola: $tela", ({ height, compact, windows }) => {
    const css = readFileSync("src/app/globals.css", "utf8")
    const requests = ["op1", "op2"].map((operation) => ({ operation, status: "pending" as const, memberId: "p1", tokens: ["hero"], from: A, to: B, createdAt: "" }))
    render(<FloorRequests campaign={master} floors={floorsOf(state({ requests }))} />)
    const list = screen.getAllByRole("region", { name: "Pedido de Ana" })[1]!.parentElement!
    expect(list).toHaveClass("overflow-y-auto", "pointer-events-auto")

    const body = (selector: string) => css.split(`\n${selector} {`)[1]!.split("}")[0]!
    const values: Record<string, string> = { "--safe-top": "0px", "--safe-bottom": "0px", "--safe-left": "0px", "--minimized-windows-height": `${windows}px` }
    const rules = ["[data-campaign-table]", "[data-campaign-table]:has([data-table-watch])"]
    if (compact) rules.unshift("html[data-table-compact]")
    if (compact === "side") rules.splice(1, 0, "html[data-table-compact=side]")
    if (compact) rules.push("html[data-table-compact] [data-campaign-table]")
    for (const rule of rules) for (const [, name, value] of body(rule).matchAll(/(--[\w-]+): ([^;]+);/g)) values[name!] = value!
    const px = (value: string): number => {
        let text = value.replaceAll("_", " ").replaceAll("100%", `${height}px`)
        while (text.includes("var(")) text = text.replace(/var\((--[\w-]+)(?:, ?([\d.]+(?:px|rem)))?\)/, (_, name: string, fallback: string) => `(${values[name] ?? fallback})`)
        const sum = text.replaceAll("calc(", "(").replaceAll("max(", "Math.max(").replace(/([\d.]+)rem/g, "($1*16)").replace(/([\d.]+)px/g, "$1")
        return Number(new Function(`return ${sum}`)())
    }
    const size = (name: string) => px(list.className.match(new RegExp(`(?:^| )${name}-\\[(\\S+)\\]`))![1]!)
    const floating = body(compact ? "html[data-table-compact] .safe-floating" : ".safe-floating").match(/bottom: (.+?);/)![1]!
    const end = size("top") + size("max-h")
    // Botões globais: até 3.25rem de altura.
    expect(end).toBeLessThanOrEqual(height - px(floating) - 52)
    expect(end).toBeLessThanOrEqual(height - px("var(--table-bottom)") - px("var(--table-mode, 3.25rem)"))
    // Sobra lugar para ler o pedido e alcançar os botões.
    expect(size("max-h")).toBeGreaterThanOrEqual(128)
})

describe("cortina da troca", () => {
    it("aparece só na troca de andar, não ao publicar de novo", () => {
        const { rerender } = render(<FloorCurtain table={table(A)} />)
        expect(screen.queryByTestId("floor-curtain")).toBeNull()
        rerender(<FloorCurtain table={table(B, 7, "Torre")} />)
        expect(screen.getByTestId("floor-curtain").textContent).toBe("Torre")
        expect(screen.getByRole("status").textContent).toBe("Você está em Torre.")
        rerender(<FloorCurtain table={table(A, 8)} />)
        expect(screen.getByRole("status").textContent).toBe("")
    })
    it("com movimento reduzido a troca é direta e continua anunciada", () => {
        m.reduced = true
        const { rerender } = render(<FloorCurtain table={table(A)} />)
        rerender(<FloorCurtain table={table(B, 7, "Torre")} />)
        expect(screen.queryByTestId("floor-curtain")).toBeNull()
        expect(screen.getByRole("status").textContent).toBe("Você está em Torre.")
    })
})

describe("envio da travessia", () => {
    const setup = (t = table(A)) => {
        const client = new QueryClient(),
            wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
        return renderHook(() => useCampaignFloors(player, t, false), { wrapper })
    }
    const cross = { action: "cross" as const, passage: "e".repeat(24), tokens: [{ id: "f".repeat(24), revision: 1 }] }
    it("informa andar, versão e acesso, e repete o mesmo identificador quando a resposta se perde", async () => {
        m.get.mockResolvedValue({ data: { data: state() } })
        m.post
            .mockRejectedValueOnce(Object.assign(Error("rede"), { isAxiosError: true }))
            .mockResolvedValue({ data: { data: { operation: "x", status: "pending", sceneId: A } } })
        const { result } = setup()
        await waitFor(() => expect(result.current.state?.current).toBe(A))
        act(() => result.current.send(cross))
        await waitFor(() => expect(m.error).toHaveBeenCalledWith(expect.stringContaining("Confira a posição atual")))
        act(() => result.current.send(cross))
        await waitFor(() => expect(m.success).toHaveBeenCalledWith("Pedido enviado ao mestre."))
        const [first, second] = m.post.mock.calls
        expect(first[2].headers).toEqual({ "If-Match": 7, "X-Access-Version": 4, "X-Scene": A })
        expect(second[1].operation).toBe(first[1].operation)
        act(() => result.current.send(cross))
        await waitFor(() => expect(m.post).toHaveBeenCalledTimes(3))
        expect(m.post.mock.calls[2][1].operation).not.toBe(first[1].operation)
    })
    it("mesa de uma cena só não consulta andares", async () => {
        const { result } = setup({ version: 1, activeScene: { id: A, name: "Vila" } } as unknown as Table)
        await act(async () => {})
        expect(m.get).not.toHaveBeenCalled()
        expect(result.current.state).toBeUndefined()
    })
})

describe("editor do lugar", () => {
    const scenes = [A, B].map((id, i) => ({ id, name: `Cena ${i + 1}`, width: 400, height: 300, thumbnail: "/t" }) as unknown as Scene)
    const place: Place = {
        id: "d".repeat(24),
        revision: 1,
        name: "Torre do mago",
        unit: "m",
        floors: [
            { sceneId: A, name: "Térreo", elevation: 0 },
            { sceneId: B, name: "Topo", elevation: 6 },
        ],
        passages: [],
        repeated: [],
    }
    const open = (save: ReturnType<typeof vi.fn>, published: string[] = []) => {
        function Editor() {
            const [items] = useState([place])
            return (
                <PlaceEditorWindow
                    id={place.id}
                    places={{ items, ready: true, failed: false, busy: false, refetch: vi.fn(), save } as unknown as CampaignPlaces}
                    scenes={scenes}
                    published={published}
                    locked={false}
                    visible
                    close={vi.fn()}
                />
            )
        }
        render(<Editor />)
    }
    it("muda a ordem e a elevação e só então salva, com a revisão aberta", async () => {
        const save = vi.fn(async () => ({ id: place.id, place: { ...place, revision: 2 } }))
        open(save)
        expect(screen.getByRole("button", { name: "Salvar andares" })).toHaveProperty("disabled", true)
        fireEvent.click(screen.getByRole("button", { name: "Descer Topo" }))
        fireEvent.change(screen.getAllByLabelText(/Elevação/, { selector: "input" })[0], { target: { value: "-3" } })
        expect(screen.getByRole("radio", { name: /^Passagens/ })).toHaveProperty("disabled", true)
        fireEvent.click(screen.getByRole("button", { name: "Salvar andares" }))
        await waitFor(() => expect(save).toHaveBeenCalledOnce())
        expect(save.mock.calls[0]).toEqual([
            {
                kind: "place",
                target: place,
                input: {
                    name: place.name,
                    unit: "m",
                    floors: [
                        { sceneId: B, name: "Topo", elevation: -3 },
                        { sceneId: A, name: "Térreo", elevation: 0 },
                    ],
                },
            },
        ])
    })
    it("a passagem só é salva com as duas pontas marcadas no mapa", async () => {
        const save = vi.fn(async () => ({ id: "x", place: { ...place, revision: 2 } }))
        open(save, [A, B])
        fireEvent.click(screen.getByRole("radio", { name: /^Passagens/ }))
        expect(screen.getByText(/uma passagem salva vale na hora/)).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Nova passagem" }))
        const submit = screen.getByRole("button", { name: "Salvar passagem" })
        expect(submit).toHaveProperty("disabled", true)
        const tap = (id: string, x: number, y: number, moved = 0) => {
            const el = document.querySelector(`[data-map="${id}"]`)!,
                at = { button: 0, isPrimary: true, pointerId: 1, clientX: x, clientY: y }
            act(() => {
                el.dispatchEvent(new PointerEvent("pointerdown", at))
                el.dispatchEvent(new PointerEvent("pointerup", { ...at, clientX: x + moved }))
            })
        }
        tap(A, 10, 20)
        tap(B, 30, 40, 50)
        expect(submit).toHaveProperty("disabled", true)
        tap(B, 30, 40)
        fireEvent.click(submit)
        await waitFor(() => expect(save).toHaveBeenCalledOnce())
        expect((save.mock.calls[0] as unknown[])[0]).toMatchObject({
            kind: "passage",
            place: place.id,
            target: undefined,
            input: { kind: "stairs", name: "Escada", a: { sceneId: A, x: 20, y: 40 }, b: { sceneId: B, x: 60, y: 80 } },
        })
    })
})

it("a elevação do token é número com sinal e voltar a zero não vira alteração", () => {
    expect([elevationLabel(3, "m"), elevationLabel(-1.5, "ft"), elevationLabel(0, "m")]).toEqual(["+3 m", "−1,5 pés", "0 m"])
    expect(changes({ elevation: 0 }, items, "m")).toEqual({})
    expect(changes({ elevation: 3 }, items, "m")).toEqual({ elevation: 3 })
})

describe("presença entre andares", () => {
    const people = { ...master, members: [{ id: "gm", userId: "u", name: "Lia" }, { id: "p1", userId: "u1", name: "Ana" }] } as unknown as Campaign,
        room = { ready: true, members: new Map([[1, "gm"]]) } as never,
        presence = { version: 4, online: ["u", "u1"], table: ["u", "u1"] }
    it("mostra na mesa quem está em outro andar", () => {
        render(<TableParticipants campaign={people} room={room} presence={presence} compact={false} floors />)
        expect(screen.getAllByText("Na mesa")).toHaveLength(2)
    })
    it("com uma cena só, a sala decide quem está na mesa", () => {
        render(<TableParticipants campaign={people} room={room} presence={presence} compact={false} />)
        expect(screen.getAllByText("Na mesa")).toHaveLength(1)
        expect(screen.getByText("No lobby")).toBeTruthy()
    })
})
