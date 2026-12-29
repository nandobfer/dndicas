/** @vitest-environment happy-dom */
import { useLayoutEffect, useState } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { CallContext, type Person } from "@/features/campaigns/components/call/CampaignCallProvider"
import { TableCallOverlay } from "@/features/campaigns/components/call/TableCallOverlay"
import { REQUESTS_LEAST_HEIGHT } from "@/features/campaigns/call/layout"
import { defaults, type Preferences } from "@/features/campaigns/call/preferences"

type State = NonNullable<React.ContextType<typeof CallContext>>
const names: Record<string, string> = { a: "Ana", b: "Bia", c: "Caio", d: "Davi" }
const person = (id: string, speaking = false) =>
    ({ peer: { identity: id, mic: true, local: id === "a", speaking }, member: { id, name: names[id] ?? id, role: id === "a" ? "owner" : "player", primaryColor: "#fff", avatarUrl: null } }) as unknown as Person

let size = { width: 1000, height: 700 },
    resized: (() => void)[] = [],
    prefs: Preferences,
    writes: number,
    setPeople: (people: Person[]) => void,
    setPrefs: (change: (prefs: Preferences) => Preferences) => void
const map = vi.fn(),
    onTight = vi.fn()

function Table({ start, saved }: { start: Person[]; saved: Partial<Preferences> }) {
    const [people, changePeople] = useState(start),
        [value, change] = useState<Preferences>({ ...defaults, ...saved })
    useLayoutEffect(() => {
        prefs = value
        setPeople = changePeople
        setPrefs = change
    }, [value])
    const set = (next: React.SetStateAction<Preferences>) => {
        writes++
        change(next)
    }
    const state = { snapshot: {}, people, prefs: value, set, campaign: { me: { id: "a", role: "owner" } }, mute: vi.fn() }
    return (
        <CallContext.Provider value={state as unknown as State}>
            <section onPointerDown={map} onWheel={map}>
                <canvas aria-label="Mapa" />
            </section>
            <section data-campaign-table data-testid="mesa">
                <TableCallOverlay onTight={onTight} />
            </section>
        </CallContext.Provider>
    )
}
const open = (ids = ["a", "b", "c"], saved: Partial<Preferences> = {}) => render(<Table start={ids.map((id) => person(id))} saved={saved} />)
const panel = () => screen.getByRole("group", { name: "Vídeos da chamada" })
const box = (el: HTMLElement) => ({ x: parseFloat(el.style.left), y: parseFloat(el.style.top), width: parseFloat(el.style.width), height: parseFloat(el.style.height) })
const cards = () => [...document.querySelectorAll<HTMLElement>("[data-call-card]")]
const order = () => cards().map((card) => card.dataset.callCard)
const grip = () => screen.getByTitle("Arrastar painel de vídeos")
const handle = (edge: string) => document.querySelector<HTMLElement>(`[data-window-resize=${edge}]`)
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
function drag(el: HTMLElement, dx: number, dy: number, end: "pointerUp" | "pointerCancel" | null = "pointerUp") {
    const at = { pointerId: 1, isPrimary: true, button: 0 }
    fireEvent.pointerDown(el, { ...at, clientX: 500, clientY: 300 })
    fireEvent.pointerMove(document, { ...at, clientX: 500 + dx, clientY: 300 + dy })
    if (end) fireEvent[end](document, at)
}
/** O `@dnd-kit` mede no quadro seguinte ao início do arraste. */
const settle = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done))))
async function carry(target: Element, dx: number, dy: number) {
    fireEvent.mouseDown(target, { button: 0, clientX: 100, clientY: 100 })
    fireEvent.mouseMove(document, { clientX: 100 + Math.sign(dx) * 7, clientY: 100 + Math.sign(dy) * 7 })
    await settle()
    fireEvent.mouseMove(document, { clientX: 100 + dx, clientY: 100 + dy })
    await settle()
    fireEvent.mouseUp(document)
    // Ao soltar, o `@dnd-kit` engole por um instante o clique que viria do próprio arraste. Espera os cliques voltarem, para não vazar adiante.
    const clicked = vi.fn()
    document.addEventListener("click", clicked)
    await waitFor(() => {
        fireEvent.click(document.body)
        expect(clicked).toHaveBeenCalled()
    })
    document.removeEventListener("click", clicked)
}
const offset = (el: HTMLElement | null, side: "left" | "top"): number => (el ? (parseFloat(el.style[side]) || 0) + offset(el.parentElement, side) : 0)

beforeEach(() => {
    size = { width: 1000, height: 700 }
    resized = []
    writes = 0
    map.mockClear()
    onTight.mockClear()
    vi.stubGlobal(
        "ResizeObserver",
        class {
            constructor(private callback: () => void) {}
            // Só a medida da área: o `@dnd-kit` também observa os cartões.
            observe(el: Element) {
                if (el.matches("[data-call-overlay]")) resized.push(this.callback)
            }
            unobserve() {}
            disconnect() {}
        },
    )
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => size.width)
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => size.height)
    // O happy-dom não mede leiaute: a caixa de cada elemento vem do estilo dele e do de quem o contém.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        return new DOMRect(offset(this, "left"), offset(this, "top"), parseFloat(this.style.width) || 0, parseFloat(this.style.height) || 0)
    })
})
afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

it("sem preferências, é uma coluna à direita com uma alça só, e o resto da área é do mapa", () => {
    open()
    const { x, y, width } = box(panel())
    expect([x + width, y]).toEqual([1000, 0])
    expect(screen.getAllByTitle(/Arrastar/)).toHaveLength(1)
    const [first, second] = cards().map(box)
    expect(second!.x).toBe(first!.x)
    expect(second!.y).toBeGreaterThan(first!.y)
    // O happy-dom não testa o alvo do clique: as classes dizem quem recebe o ponteiro, e o efeito se confere na prévia.
    expect(document.querySelector("[data-call-overlay]")).toHaveClass("pointer-events-none")
    expect(panel()).toHaveClass("pointer-events-auto")
    expect(writes).toBe(0)
})
it("a alça move o grupo ao vivo e guarda uma vez, com o estado mais recente", () => {
    open()
    drag(grip(), -400, 200, null)
    expect(box(panel())).toMatchObject({ x: 402, y: 200 })
    expect(writes).toBe(0)
    // Um volume que muda junto com o fim do gesto, antes de o painel desenhar de novo, não se perde.
    act(() => {
        setPrefs((latest) => ({ ...latest, volume: { b: 20 } }))
        document.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1 }))
    })
    expect(writes).toBe(1)
    expect(prefs).toMatchObject({ volume: { b: 20 }, panel: { x: 402, y: 200 }, order: [] })
    expect(order()).toEqual(["a", "b", "c"])
    // Perto da borda ele gruda, e um novo arraste o solta.
    drag(grip(), -395, 0)
    expect(prefs.panel).toMatchObject({ dockX: "left", x: 0 })
    drag(grip(), 100, 0)
    expect(prefs.panel.dockX).toBeUndefined()
    expect(box(panel()).x).toBe(100)
})
it("ponteiro cancelado encerra o gesto, e um clique na alça não grava nada", () => {
    open()
    drag(grip(), 0, 0)
    expect(writes).toBe(0)
    drag(grip(), -300, 100, "pointerCancel")
    expect(writes).toBe(1)
    const place = box(panel())
    fireEvent.pointerMove(document, { pointerId: 1, clientX: 10, clientY: 10 })
    expect(box(panel())).toEqual(place)
})
it("pela borda, todos mudam juntos durante o gesto, e o lado oposto fica parado", () => {
    open()
    const right = box(panel()).x + box(panel()).width
    drag(handle("w")!, -30, 0, null)
    expect(cards().map((card) => box(card).width)).toEqual([214, 214, 214])
    for (const card of cards()) expect(box(card).width / box(card).height).toBeCloseTo(16 / 9, 1)
    expect(box(panel()).x + box(panel()).width).toBe(right)
    expect(writes).toBe(0)
    fireEvent.pointerUp(document, { pointerId: 1 })
    expect(writes).toBe(1)
    expect(prefs.panel).toMatchObject({ tile: 214, dockX: "right" })
})
it("alterna entre coluna e linha com a mesma ordem, e volta ao mesmo lugar", () => {
    open(["a", "b", "c"], { order: ["c", "a", "b"], panel: { ...defaults.panel, dockX: undefined, dockY: undefined, x: 780, y: 60 } })
    const before = box(panel())
    click("Mostrar vídeos em linha")
    const [first, second] = cards().map(box)
    expect(second!.y).toBe(first!.y)
    expect(second!.x).toBeGreaterThan(first!.x)
    expect(box(panel()).x + box(panel()).width).toBe(1000)
    expect(order()).toEqual(["c", "a", "b"])
    click("Mostrar vídeos em coluna")
    expect(box(panel())).toEqual(before)
})
it("arrastar um cartão muda a ordem, sem mover o painel", async () => {
    open()
    const place = box(panel()),
        step = box(cards()[1]!).y - box(cards()[0]!).y
    await carry(cards()[0]!, 0, 2 * step)
    expect(order()).toEqual(["b", "c", "a"])
    expect(prefs.order).toEqual(["b", "c", "a"])
    expect(box(panel())).toEqual(place)
    expect(prefs.panel).toEqual(defaults.panel)
    click("Mostrar vídeos em linha")
    await carry(cards()[2]!, -2 * (box(cards()[1]!).x - box(cards()[0]!).x), 0)
    expect(order()).toEqual(["a", "b", "c"])
})
/** Um dedo no cartão. O relógio do teste diz quanto tempo ele ficou parado. */
function finger(target: Element) {
    const at = (x: number, y: number) => ({ touches: [{ identifier: 1, target, clientX: x, clientY: y }] })
    return {
        down: () => fireEvent.touchStart(target, at(100, 100)),
        move: (dx: number, dy: number) => fireEvent.touchMove(target, at(100 + dx, 100 + dy)),
        up: () => fireEvent.touchEnd(target, { touches: [], changedTouches: at(0, 0).touches }),
        wait: (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms)),
    }
}
it("no toque, deslizar rola a lista: não muda a ordem nem move o painel, por mais que o dedo demore", async () => {
    vi.useFakeTimers()
    open()
    const place = box(panel()),
        step = box(cards()[1]!).y - box(cards()[0]!).y,
        touch = finger(cards()[0]!)
    touch.down()
    await touch.wait(100)
    // O navegador só rola se ninguém recusar o movimento.
    expect(touch.move(0, 20)).toBe(true)
    await touch.wait(400)
    expect(touch.move(0, 2 * step)).toBe(true)
    await touch.wait(100)
    touch.up()
    await touch.wait(100)
    expect(order()).toEqual(["a", "b", "c"])
    expect(prefs.order).toEqual([])
    expect(box(panel())).toEqual(place)
    expect(writes).toBe(0)
})
it("no toque, segurar parado pega o cartão, e arrastar muda a ordem sem mover o painel", async () => {
    vi.useFakeTimers()
    open()
    const place = box(panel()),
        step = box(cards()[1]!).y - box(cards()[0]!).y,
        touch = finger(cards()[0]!)
    touch.down()
    // O dedo nunca fica imóvel: uma tremida não desfaz a espera.
    await touch.wait(100)
    touch.move(1, 2)
    await touch.wait(150)
    // Agora o movimento é do cartão, e a lista não rola junto.
    expect(touch.move(0, 10)).toBe(false)
    await touch.wait(50)
    touch.move(0, 2 * step)
    await touch.wait(50)
    touch.up()
    await touch.wait(100)
    expect(order()).toEqual(["b", "c", "a"])
    expect(prefs.order).toEqual(["b", "c", "a"])
    expect(box(panel())).toEqual(place)
    expect(prefs.panel).toEqual(defaults.panel)
    expect(writes).toBe(1)
})
it("com a lista rolando, puxar a base para fora amplia os vídeos", () => {
    open(Array.from({ length: 12 }, (_, i) => `p${i}`))
    const before = box(cards()[0]!).width
    drag(handle("s")!, 0, 45)
    expect(box(cards()[0]!).width).toBe(before + 80)
    expect(box(panel())).toMatchObject({ y: 0, height: 700 })
    expect(prefs.panel.tile).toBe(before + 80)
})
it("no celular deitado a barra vai para o lado da lista, e a alça e os dois botões funcionam", () => {
    // Dedo como ponteiro principal: alvos de 44 px.
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("coarse"), addEventListener() {}, removeEventListener() {} }))
    size = { width: 468, height: 75 }
    open()
    const bar = () => document.querySelector<HTMLElement>("[data-call-bar]")!
    expect(bar().parentElement).not.toHaveClass("flex-col")
    // 8 px de recuo e três alvos de 44: a alça fica com o que sobra dos botões.
    expect(box(bar()).width).toBeGreaterThanOrEqual(8 + 3 * 44)
    expect(box(panel()).width).toBeGreaterThan(box(bar()).width + 100)
    expect(box(panel()).height).toBeLessThanOrEqual(75)
    expect(grip()).toHaveClass("flex-1", "h-full")
    drag(grip(), -60, 0)
    expect(prefs.panel.dockX).toBeUndefined()
    click("Mostrar vídeos em linha")
    expect(prefs.panel.orientation).toBe("horizontal")
    click("Recolher painel")
    expect(prefs.panel.collapsed).toBe(true)
    click("Expandir painel")
    expect(cards()).toHaveLength(3)
})
it("avisa a mesa onde os pedidos de travessia cabem, só ao fim do gesto, e limpa o aviso ao sair", async () => {
    const view = open(),
        spot = (side: string) => screen.getByTestId("mesa").style.getPropertyValue(`--requests-${side}`)
    // À esquerda do painel, com 8 px entre os dois.
    expect([spot("right"), spot("top"), spot("bottom"), spot("width")]).toEqual([`${1000 - box(panel()).x + 8}px`, "0px", "0px", "288px"])
    const before = spot("right")
    drag(grip(), -600, 0, null)
    expect(spot("right")).toBe(before)
    fireEvent.pointerUp(document, { pointerId: 1 })
    expect(spot("right")).toBe("0px")
    act(() => setPrefs((latest) => ({ ...latest, hidden: true })))
    await waitFor(() => expect(spot("width")).toBe(""))
    view.unmount()
})
it("em 440 × 75 px, com a barra no meio da base, avisa que só cabe o botão dos pedidos", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("coarse"), addEventListener() {}, removeEventListener() {} }))
    size = { width: 440, height: 75 }
    open(["a", "b"], { panel: { ...defaults.panel, collapsed: true, dockX: undefined, dockY: "bottom", x: 128 } })
    const spot = (side: string) => parseFloat(screen.getByTestId("mesa").style.getPropertyValue(`--requests-${side}`))
    expect(box(panel())).toEqual({ x: 128, y: 29, width: 184, height: 46 })
    expect(onTight).toHaveBeenLastCalledWith(true)
    // No canto direito: de 396 a 440 px, com a barra terminando em 312.
    expect([spot("width"), spot("right"), spot("top")]).toEqual([44, 0, 0])
    expect(spot("least")).toBe(REQUESTS_LEAST_HEIGHT)
    // Encostado, sobra lugar para a lista.
    drag(grip(), -128, 0)
    expect(onTight).toHaveBeenLastCalledWith(false)
    expect(spot("width")).toBeGreaterThan(200)
    drag(grip(), 128, 0)
    expect(onTight).toHaveBeenLastCalledWith(true)
    // Sem o painel, a lista volta ao lugar dela.
    act(() => setPrefs((latest) => ({ ...latest, hidden: true })))
    await waitFor(() => expect(onTight).toHaveBeenLastCalledWith(false))
    expect(spot("least")).toBeNaN()
})
it("arrastar a partir de um botão ou do menu do participante não muda a ordem", async () => {
    open()
    const step = box(cards()[1]!).y - box(cards()[0]!).y
    await carry(within(cards()[1]!).getByRole("button", { name: "Recolher vídeo de Bia" }), 0, step)
    click("Opções de Bia")
    // O menu está em portal: fora do cartão no DOM, mas os eventos do React sobem até ele.
    const slider = screen.getByRole("slider", { name: "Volume de Bia" })
    expect(cards()[1]).not.toContainElement(slider)
    await carry(slider, 0, step)
    expect(order()).toEqual(["a", "b", "c"])
    expect(prefs.order).toEqual([])
})
it("quem entra vai para o fim, e quem volta recupera a vaga, sem mover o painel", async () => {
    open(["a", "b", "c"], { order: ["c", "b", "a"], panel: { ...defaults.panel, dockX: undefined, dockY: undefined, x: 200, y: 50 } })
    act(() => setPeople(["a", "b", "c", "d"].map((id) => person(id))))
    expect(order()).toEqual(["c", "b", "a", "d"])
    act(() => setPeople(["a", "c", "d"].map((id) => person(id))))
    await waitFor(() => expect(order()).toEqual(["c", "a", "d"]))
    act(() => setPeople(["a", "b", "c", "d"].map((id) => person(id))))
    expect(order()).toEqual(["c", "b", "a", "d"])
    expect(box(panel())).toMatchObject({ x: 200, y: 50 })
    expect(writes).toBe(0)
})
it("recolher o grupo deixa a barra, e expandir devolve o estado de cada um", () => {
    open()
    click("Recolher vídeo de Bia")
    expect(prefs.small).toEqual({ b: true })
    const heights = cards().map((card) => box(card).height)
    expect(heights[1]).toBeLessThan(heights[0]!)
    click("Recolher painel")
    expect(cards()).toEqual([])
    expect(handle("se")).toBeNull()
    expect(panel()).toHaveTextContent("3 na chamada")
    expect(screen.queryByLabelText("Alguém está falando")).toBeNull()
    act(() => setPeople([person("a"), person("b", true), person("c")]))
    expect(screen.getByLabelText("Alguém está falando")).toBeTruthy()
    // Recolhido, ele ainda se move.
    drag(grip(), -300, 100)
    expect(prefs.panel).toMatchObject({ collapsed: true, y: 100 })
    click("Expandir painel")
    expect(cards().map((card) => box(card).height)).toEqual(heights)
    expect(prefs.small).toEqual({ b: true })
    for (const name of ["Ana", "Caio"]) click(`Recolher vídeo de ${name}`)
    // Sem vídeo aberto não há o que redimensionar.
    expect(handle("se")).toBeNull()
})
it("com gente demais, a lista rola por dentro nos dois sentidos", () => {
    const ids = Array.from({ length: 12 }, (_, i) => `p${i}`)
    open(ids)
    const list = () => document.querySelector<HTMLElement>("[data-call-list]")!
    expect(cards()).toHaveLength(12)
    expect(box(panel()).height).toBe(700)
    expect(list()).toHaveClass("overflow-y-auto", "overscroll-contain", "touch-pan-y")
    click("Mostrar vídeos em linha")
    expect(box(panel()).width).toBe(1000)
    expect(list()).toHaveClass("overflow-x-auto", "overscroll-contain", "touch-pan-x")
    fireEvent.wheel(list(), { deltaY: 120 })
    expect(list().scrollLeft).toBe(120)
    // Rolar o menu do participante não rola a lista.
    click("Opções de p1")
    fireEvent.wheel(screen.getByRole("slider", { name: "Volume de p1" }), { deltaY: 120 })
    expect(list().scrollLeft).toBe(120)
    expect(map).not.toHaveBeenCalled()
})
it("a tela que encolhe ajusta o painel sem gravar, e ele volta com o espaço", async () => {
    open(["a", "b"], { panel: { ...defaults.panel, dockX: undefined, dockY: undefined, x: 700, y: 400 } })
    const before = box(panel())
    const resize = (next: typeof size) => {
        size = next
        act(() => resized.forEach((run) => run()))
    }
    resize({ width: 700, height: 320 })
    const { x, y, width, height } = box(panel())
    expect(x + width).toBeLessThanOrEqual(700)
    expect(y + height).toBeLessThanOrEqual(320)
    // Quem muda é a tela: o painel não desliza atrás dela.
    expect(panel().style.transition).toBe("none")
    await waitFor(() => expect(panel().style.transition).toContain("left"))
    resize({ width: 1000, height: 700 })
    expect(box(panel())).toEqual(before)
    expect(writes).toBe(0)
})
it("em tela pequena cada um começa recolhido, e a escolha da pessoa vale mais", () => {
    size = { width: 374, height: 500 }
    open(["a", "b"], { small: { b: false } })
    expect(screen.getByRole("button", { name: "Expandir vídeo de Ana" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Recolher vídeo de Bia" })).toBeTruthy()
})
