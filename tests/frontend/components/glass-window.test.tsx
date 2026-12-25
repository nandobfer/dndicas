/** @vitest-environment happy-dom */
import * as React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MotionGlobalConfig } from "framer-motion"
import { GlassWindow } from "@/components/ui/glass-window"
import type { WindowEdge, WindowLayout } from "@/components/ui/glass-window-bounds"
import { WindowProvider, useWindows } from "@/core/context/window-context"

type Position = { x: number, y: number }

let mounts = 0
function Content() {
    React.useEffect(() => { mounts++ }, [])
    return <><p>conteúdo</p><input aria-label="campo" /></>
}

function Opener({ initialPosition }: { initialPosition?: Position }) {
    const { addWindow } = useWindows()
    return (
        <button type="button" onClick={() => addWindow({ id: "w1", title: "Janela teste", content: <Content />, initialPosition })}>
            abrir
        </button>
    )
}

/** O happy-dom não mede: o header informa onde termina. */
function Header({ bottom = 64 }: { bottom?: number }) {
    return <header data-app-header ref={(node) => { if (node) node.getBoundingClientRect = () => ({ bottom }) as DOMRect }}>header</header>
}

/** Abre a janela pelo `WindowProvider`; `header` nulo é a página sem header. */
async function openWindow(initialPosition?: Position, header: number | null = 64) {
    const page = (bottom: number | null) => (
        <WindowProvider>
            {bottom !== null && <Header bottom={bottom} />}
            <Opener initialPosition={initialPosition} />
        </WindowProvider>
    )
    const view = render(page(header))
    fireEvent.click(screen.getByRole("button", { name: "abrir" }))
    await settle()
    return { setHeader: (bottom: number | null) => view.rerender(page(bottom)) }
}

/** Passa os quadros em que o Framer Motion aplica o estilo. */
const settle = () => act(async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
})

function windowElement() {
    const element = screen.getByRole("group", { name: "Janela teste" })
    if (!element.matches("[data-glass-window]")) throw new Error("janela não renderizada")
    return element
}

function rectOf(element = windowElement()) {
    const { transform, width, height } = element.style
    const axis = (name: string) => Number(new RegExp(`translate${name}\\((-?[\\d.]+)px\\)`).exec(transform)?.[1] ?? 0)
    const px = (value: string, natural: number) => (/^[\d.]+px$/.test(value) ? Number.parseFloat(value) : natural)
    return { x: axis("X"), y: axis("Y"), width: px(width, natural.width), height: px(height, natural.height) }
}

/** Tamanho da janela antes de qualquer redimensionamento, que em produção vem de `min(...)`. */
let natural = { width: 400, height: 300 }

const handle = () => windowElement().querySelector<HTMLElement>("[data-window-handle]")!
const edgeHandle = (edge: WindowEdge) => windowElement().querySelector<HTMLElement>(`[data-window-resize="${edge}"]`)!
const button = (name: string) => screen.getByRole("button", { name })
const maximize = "Maximizar janela Janela teste"
const restoreSize = "Restaurar tamanho da janela Janela teste"

const press = (target: Element, init: PointerEventInit = {}) =>
    fireEvent.pointerDown(target, { pointerId: 1, isPrimary: true, button: 0, clientX: 500, clientY: 500, ...init })
const moveBy = (dx: number, dy: number, init: PointerEventInit = {}) =>
    fireEvent.pointerMove(document, { pointerId: 1, isPrimary: true, clientX: 500 + dx, clientY: 500 + dy, ...init })
const lift = () => fireEvent.pointerUp(document, { pointerId: 1, isPrimary: true })

async function pull(target: Element, dx: number, dy: number) {
    press(target)
    moveBy(dx, dy)
    lift()
    await settle()
}
const drag = (dx: number, dy: number) => pull(handle(), dx, dy)
const resize = (edge: WindowEdge, dx: number, dy: number) => pull(edgeHandle(edge), dx, dy)

async function resizeScreen(width: number, height = 768) {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width })
    Object.defineProperty(window, "innerHeight", { configurable: true, value: height })
    act(() => void window.dispatchEvent(new Event("resize")))
}

async function reopen() {
    fireEvent.click(button("Minimizar janela Janela teste"))
    await waitFor(() => expect(screen.getByTestId("glass-windows-layer").querySelector("[data-glass-window]")).toBeNull())
    fireEvent.click(button("Restaurar janela Janela teste"))
    // A versão da barra sai com transição: espera sobrar uma janela só.
    await waitFor(() => expect(document.querySelectorAll("[data-glass-window]")).toHaveLength(1))
    await settle()
}

const originalSize = { width: window.innerWidth, height: window.innerHeight }

beforeEach(() => {
    mounts = 0
    natural = { width: 400, height: 300 }
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 })
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 768 })
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => natural.width)
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => natural.height)
})

afterEach(async () => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    MotionGlobalConfig.skipAnimations = true
    await act(async () => document.documentElement.removeAttribute("data-table-keyboard"))
    document.documentElement.style.removeProperty("--keyboard")
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalSize.width })
    Object.defineProperty(window, "innerHeight", { configurable: true, value: originalSize.height })
})

describe("GlassWindow no WindowProvider", () => {
    it("põe as janelas numa camada acima do header e dos FABs, sem bloquear cliques nem recortar a janela", () => {
        render(<WindowProvider><Opener /></WindowProvider>)

        const layer = screen.getByTestId("glass-windows-layer")
        expect(layer.className).toContain("z-[48]")
        expect(layer.className).toContain("pointer-events-none")
        expect((layer.firstElementChild as HTMLElement).className).not.toContain("overflow-hidden")

        const taskbar = screen.getByTestId("glass-windows-taskbar")
        expect(taskbar.className).toContain("z-[48]")
        expect(taskbar.className).not.toContain("md:left-20")
    })

    it("abre dentro da área útil, abaixo do header medido", async () => {
        await openWindow({ x: -40, y: 10 }, 80)
        expect(rectOf()).toMatchObject({ x: 0, y: 80 })
        expect(windowElement().style.pointerEvents).toBe("auto")
    })

    it("a altura de abertura cabe abaixo do header, para telas baixas não a empurrarem para cima dele", async () => {
        const height = vi.spyOn(CSSStyleDeclaration.prototype, "setProperty")
        await openWindow({ x: 300, y: 200 }, 80)
        const measured = height.mock.calls.filter(([name]) => name === "height").map(([, value]) => value)
        expect(measured).toContain("min(min(400px, 40vh), calc(100dvh - 80px - var(--safe-bottom)))")
    })
    it("não abre passando da borda direita nem da de baixo", async () => {
        await openWindow({ x: 5000, y: 5000 })
        expect(rectOf()).toMatchObject({ x: 880, y: 468 })
    })

    it("sem posição pedida, abre em 64 px mesmo sem header", async () => {
        await openWindow(undefined, null)
        expect(rectOf()).toMatchObject({ x: 50, y: 64 })
    })

    it("fecha a janela pelo X", async () => {
        await openWindow()
        fireEvent.click(button("Fechar janela Janela teste"))
        await waitFor(() => expect(screen.queryByText("conteúdo")).not.toBeInTheDocument())
    })
})

describe("mover", () => {
    it("com header, alcança as quatro bordas da tela, por cima dele", async () => {
        await openWindow({ x: 300, y: 200 })
        await drag(-5000, -5000)
        expect(rectOf()).toMatchObject({ x: 0, y: 0 })
        await drag(5000, 5000)
        expect(rectOf()).toMatchObject({ x: 880, y: 468 })
        await drag(-80, -68)
        expect(rectOf()).toMatchObject({ x: 800, y: 400 })
    })

    it("solta sobre parte do header, fica ali (DND-163)", async () => {
        await openWindow({ x: 300, y: 200 })
        await drag(0, -170)
        expect(rectOf()).toMatchObject({ x: 300, y: 30 })
        await resizeScreen(1270)
        await settle()
        expect(rectOf()).toMatchObject({ x: 300, y: 30 })
    })

    it("sem header, chega ao topo da tela", async () => {
        await openWindow({ x: 300, y: 200 }, null)
        await drag(0, -5000)
        expect(rectOf()).toMatchObject({ x: 300, y: 0 })
    })

    it("alcança as bordas depois de redimensionar, maximizar e reabrir", async () => {
        await openWindow({ x: 300, y: 200 })
        await resize("sw", 100, 0)
        fireEvent.click(button(maximize))
        await settle()
        fireEvent.click(button(restoreSize))
        await settle()
        await reopen()
        expect(rectOf()).toEqual({ x: 400, y: 200, width: 300, height: 300 })
        await drag(5000, 5000)
        expect(rectOf()).toMatchObject({ x: 980, y: 468 })
        await drag(-5000, -5000)
        expect(rectOf()).toMatchObject({ x: 0, y: 0 })
    })

    it("clicar no título não tira a janela do lugar, nem depois de estreitar encostada na borda", async () => {
        await openWindow({ x: 300, y: 200 })
        await drag(5000, 0)
        await resize("sw", 40, 0)
        expect(rectOf()).toMatchObject({ x: 920, width: 360 })
        press(handle())
        moveBy(1, 1)
        lift()
        await settle()
        expect(rectOf()).toMatchObject({ x: 920, y: 200, width: 360 })
    })

    it("arrastar no meio de uma transição parte de onde a janela está e fica onde foi solta", async () => {
        await openWindow({ x: 300, y: 200 })
        // Tamanho em px: o happy-dom ignora `min(...)`, o tamanho de abertura.
        await resize("e", 20, 0)
        MotionGlobalConfig.skipAnimations = false
        fireEvent.click(button(maximize))
        await waitFor(() => expect(rectOf()).toMatchObject({ x: 0, y: 0 }))
        fireEvent.click(button(restoreSize))
        await waitFor(() => expect(rectOf().x).toBeGreaterThan(5))

        const from = rectOf()
        expect(from.x).toBeLessThan(299)
        press(handle())
        moveBy(50, 40)
        await settle()
        const held = rectOf()
        expect(held.x).toBeCloseTo(from.x + 50, 0)
        expect(held.y).toBeCloseTo(from.y + 40, 0)
        lift()
        await settle()
        expect(rectOf()).toMatchObject({ x: held.x, y: held.y })
    })

    it("só o botão principal do ponteiro que começou move a janela", async () => {
        await openWindow({ x: 300, y: 200 })
        press(handle(), { button: 2 })
        moveBy(50, 50)
        press(handle(), { isPrimary: false, pointerId: 2 })
        moveBy(50, 50, { pointerId: 2 })
        press(button(maximize))
        moveBy(50, 50)
        lift()
        await settle()
        expect(rectOf()).toMatchObject({ x: 300, y: 200 })

        press(handle())
        moveBy(500, 0, { pointerId: 2 })
        moveBy(20, 10)
        lift()
        await settle()
        expect(rectOf()).toMatchObject({ x: 320, y: 210 })
    })
})

describe("redimensionar", () => {
    it.each<[WindowEdge, object]>([
        ["n", { x: 300, y: 170, width: 400, height: 330 }],
        ["s", { x: 300, y: 200, width: 400, height: 270 }],
        ["e", { x: 300, y: 200, width: 380, height: 300 }],
        ["w", { x: 280, y: 200, width: 420, height: 300 }],
        ["ne", { x: 300, y: 170, width: 380, height: 330 }],
        ["nw", { x: 280, y: 170, width: 420, height: 330 }],
        ["se", { x: 300, y: 200, width: 380, height: 270 }],
        ["sw", { x: 280, y: 200, width: 420, height: 270 }],
    ])("a alça %s move só a própria borda, e o tamanho volta ao reabrir", async (edge, expected) => {
        await openWindow({ x: 300, y: 200 })
        await resize(edge, -20, -30)
        expect(rectOf()).toEqual(expected)
        await reopen()
        expect(rectOf()).toEqual(expected)
    })

    it("alarga além de 90% da tela sem recuar a borda oposta", async () => {
        await openWindow({ x: 880, y: 200 })
        await resize("w", -5000, 0)
        await settle()
        expect(rectOf()).toMatchObject({ x: 0, width: 1280 })
        expect(windowElement().style.maxWidth).toBe("100%")
    })

    it("pela borda de cima, cobre o header até o topo da tela sem mover a de baixo (DND-163)", async () => {
        await openWindow({ x: 300, y: 200 })
        await resize("n", 0, -5000)
        expect(rectOf()).toEqual({ x: 300, y: 0, width: 400, height: 500 })
    })
    it("as alças ficam fora do título e do card, que recorta o conteúdo", async () => {
        await openWindow()
        const edges = [...windowElement().querySelectorAll("[data-window-resize]")]
        expect(edges).toHaveLength(8)
        edges.forEach((edge) => expect(edge.parentElement).toBe(windowElement()))
    })
})

describe("redimensionar durante a transição de restaurar", () => {
    it.each<[WindowEdge, "right" | "bottom"]>([["w", "right"], ["n", "bottom"]])("a alça %s não move a borda oposta", async (edge, opposite) => {
        await openWindow({ x: 300, y: 200 })
        await resize("se", 20, 20)
        MotionGlobalConfig.skipAnimations = false
        fireEvent.click(button(maximize))
        await waitFor(() => expect(rectOf()).toMatchObject({ x: 0, y: 0, width: 1280 }))
        fireEvent.click(button(restoreSize))
        await waitFor(() => expect(rectOf().x).toBeGreaterThan(5))

        const far = () => {
            const rect = rectOf()
            return opposite === "right" ? rect.x + rect.width : rect.y + rect.height
        }
        const from = rectOf()
        const before = far()
        expect(from.width).toBeGreaterThan(421)
        press(edgeHandle(edge))
        moveBy(10, 10)
        await settle()
        expect(far()).toBeCloseTo(before, 0)
        expect(rectOf()).toMatchObject(opposite === "right" ? { y: from.y, height: from.height } : { x: from.x, width: from.width })
        lift()
        await settle()
        expect(far()).toBeCloseTo(before, 0)
    })
})

describe("teclado virtual aberto", () => {
    const openKeyboard = () => {
        document.documentElement.setAttribute("data-table-keyboard", "")
        document.documentElement.style.setProperty("--keyboard", "320px")
    }
    const closeKeyboard = () => {
        document.documentElement.removeAttribute("data-table-keyboard")
        document.documentElement.style.setProperty("--keyboard", "0px")
    }
    const lifted = () => {
        const { style } = windowElement()
        return ["--window-lift-y", "--window-lift-height"].map((name) => style.getPropertyValue(name))
    }

    it("coberta pelo teclado, o gesto parte de onde a janela aparece e não muda o topo nem a altura gravados", async () => {
        await openWindow({ x: 300, y: 400 }, null)
        openKeyboard()
        // Acima do teclado (768 - 320 = 448) a janela de 300 px aparece em y = 148.
        await resize("s", 0, 60)
        expect(windowElement()).toHaveAttribute("data-window-lifted")
        expect(lifted()).toEqual(["148px", "300px"])
        await resize("n", 0, -40)
        expect(lifted()[0]).toBe("108px")
        await drag(-60, -30)
        expect(lifted()[0]).toBe("78px")
        expect(rectOf()).toEqual({ x: 240, y: 400, width: 400, height: 300 })
    })

    it("fechar o teclado encerra o topo temporário: reabrir não o reaplica", async () => {
        await openWindow({ x: 300, y: 400 }, null)
        openKeyboard()
        await drag(0, -40)
        expect(windowElement()).toHaveAttribute("data-window-lifted")
        closeKeyboard()
        await waitFor(() => expect(windowElement()).not.toHaveAttribute("data-window-lifted"))
        openKeyboard()
        await settle()
        expect(windowElement()).not.toHaveAttribute("data-window-lifted")
        // O gesto seguinte parte de onde o teclado põe a janela (148), e não do topo anterior (108).
        await drag(0, -10)
        expect(lifted()[0]).toBe("138px")
    })

    it("maximizar e restaurar com o teclado aberto devolve o retângulo que estava visível", async () => {
        await openWindow({ x: 300, y: 400 }, null)
        openKeyboard()
        await resize("n", 0, -40)
        expect(lifted()).toEqual(["108px", "340px"])

        fireEvent.click(button(maximize))
        await settle()
        expect(windowElement()).not.toHaveAttribute("data-window-lifted")
        fireEvent.click(button(restoreSize))
        await settle()
        expect(windowElement()).toHaveAttribute("data-window-lifted")
        expect(lifted()).toEqual(["108px", "340px"])

        closeKeyboard()
        await waitFor(() => expect(windowElement()).not.toHaveAttribute("data-window-lifted"))
        expect(rectOf()).toEqual({ x: 300, y: 400, width: 400, height: 300 })
    })

    it("se o teclado fecha com a janela maximizada, restaurar devolve o retângulo gravado", async () => {
        await openWindow({ x: 300, y: 400 }, null)
        openKeyboard()
        await resize("n", 0, -40)
        fireEvent.click(button(maximize))
        await settle()
        closeKeyboard()
        await settle()
        openKeyboard()
        fireEvent.click(button(restoreSize))
        await settle()
        expect(windowElement()).not.toHaveAttribute("data-window-lifted")
        expect(rectOf()).toEqual({ x: 300, y: 400, width: 400, height: 300 })
    })

    it("fora do alcance do teclado, o gesto vale normalmente e para acima dele", async () => {
        await openWindow({ x: 300, y: 50 }, null)
        openKeyboard()
        await resize("s", 0, 5000)
        expect(windowElement()).not.toHaveAttribute("data-window-lifted")
        expect(rectOf()).toEqual({ x: 300, y: 50, width: 400, height: 398 })
    })
})

describe("fim do gesto", () => {
    function renderWindow(props: Partial<React.ComponentProps<typeof GlassWindow>> = {}) {
        const onLayoutChange = vi.fn<(layout: WindowLayout) => void>()
        const page = (over: typeof props = {}) => (
            <GlassWindow id="w" title="Janela teste" zIndex={1} onClose={() => {}} onFocus={() => {}} onMinimize={() => {}}
                onLayoutChange={onLayoutChange} initialPosition={{ x: 300, y: 200 }} {...props} {...over}>
                <Content />
            </GlassWindow>
        )
        const view = render(page())
        return { ...view, onLayoutChange, update: (over: typeof props) => view.rerender(page(over)) }
    }

    it("grava uma vez quando o sistema interrompe o gesto, e limpa o cursor e a seleção", async () => {
        const { onLayoutChange } = renderWindow()
        await settle()
        press(edgeHandle("w"))
        moveBy(-20, 0)
        expect(document.body.style).toMatchObject({ cursor: "ew-resize", userSelect: "none" })
        expect(onLayoutChange).not.toHaveBeenCalled()

        fireEvent(document, new PointerEvent("pointercancel", { pointerId: 1, bubbles: true }))
        fireEvent(document, new PointerEvent("lostpointercapture", { pointerId: 1, bubbles: true }))
        lift()
        moveBy(-200, 0)
        expect(onLayoutChange).toHaveBeenCalledExactlyOnceWith({
            position: { x: 280, y: 200 }, size: { width: 420, height: 300 }, maximized: false,
        })
        expect(document.body.style).toMatchObject({ cursor: "", userSelect: "" })
        await settle()
        expect(rectOf()).toMatchObject({ x: 280, width: 420 })
    })

    it("fechar a janela durante o gesto devolve o cursor da página", async () => {
        const { unmount } = renderWindow()
        await settle()
        press(handle())
        moveBy(20, 20)
        expect(document.body.style.cursor).toBe("grabbing")
        unmount()
        expect(document.body.style).toMatchObject({ cursor: "", userSelect: "" })
    })

    it("um novo render com a posição de mesmo valor não tira a janela do lugar; outro valor, sim", async () => {
        const { update } = renderWindow()
        await settle()
        press(handle())
        moveBy(50, 50)
        update({ initialPosition: { x: 300, y: 200 } })
        await settle()
        expect(rectOf()).toMatchObject({ x: 350, y: 250 })
        lift()
        update({ initialPosition: { x: 300, y: 200 } })
        await settle()
        expect(rectOf()).toMatchObject({ x: 350, y: 250 })

        update({ initialPosition: { x: 100, y: 100 } })
        await settle()
        expect(rectOf()).toMatchObject({ x: 100, y: 100 })
    })
})

describe("maximizar", () => {
    it("ocupa a área útil, sem alças nem arraste, e devolve o tamanho e a posição exatos", async () => {
        await openWindow({ x: 300, y: 200 })
        await resize("se", 33, 21)
        const before = rectOf()
        const labels = [...handle().querySelectorAll("button")].map((node) => node.getAttribute("aria-label"))
        expect(labels).toEqual(["Minimizar janela Janela teste", maximize, "Fechar janela Janela teste"])
        fireEvent.change(screen.getByLabelText("campo"), { target: { value: "rascunho" } })
        const mounted = mounts

        const toggle = button(maximize)
        toggle.focus()
        fireEvent.click(toggle)
        await settle()
        expect(rectOf()).toEqual({ x: 0, y: 0, width: 1280, height: 768 })
        expect(windowElement().querySelector("[data-window-resize]")).toBeNull()
        await drag(100, 100)
        expect(rectOf()).toMatchObject({ x: 0, y: 0 })
        expect(document.activeElement).toBe(button(restoreSize))

        fireEvent.click(button(restoreSize))
        await settle()
        expect(rectOf()).toEqual(before)
        expect(document.activeElement).toBe(button(maximize))
        expect(screen.getByLabelText("campo")).toHaveValue("rascunho")
        expect(mounts).toBe(mounted)
    })

    it("sem redimensionamento manual, volta ao tamanho que tinha mesmo se a tela mudou", async () => {
        natural = { width: 350, height: 300 }
        await resizeScreen(1000)
        await openWindow({ x: 300, y: 200 })
        fireEvent.click(button(maximize))
        await settle()
        natural = { width: 448, height: 300 }
        await resizeScreen(1280)
        await settle()
        fireEvent.click(button(restoreSize))
        await settle()
        expect(rectOf()).toEqual({ x: 300, y: 200, width: 350, height: 300 })
    })

    it("repõe a rolagem só quando a largura chega ao destino, mesmo que a altura não mude", async () => {
        natural = { width: 400, height: 768 }
        await openWindow({ x: 300, y: 0 }, null)
        await resize("e", 20, 0)
        const scroller = windowElement().querySelector("[data-window-scroll]")!
        let top = 300
        const widths: number[] = []
        Object.defineProperty(scroller, "scrollTop", {
            configurable: true,
            get: () => top,
            set: (value: number) => { top = value; widths.push(rectOf().width) },
        })
        MotionGlobalConfig.skipAnimations = false
        fireEvent.click(button(maximize))
        await waitFor(() => expect(rectOf().width).toBe(1280))
        // Na largura maior o texto cabe inteiro, e o navegador zera a rolagem.
        top = 0
        fireEvent.click(button(restoreSize))
        await waitFor(() => expect(top).toBe(300))
        expect(widths).toEqual([420])
    })

    it.each([["com", 64], ["sem", null]])("%s header ocupa a tela inteira, e acompanha o tamanho dela", async (_, header) => {
        await openWindow({ x: 300, y: 200 }, header)
        fireEvent.click(button(maximize))
        await settle()
        expect(rectOf()).toEqual({ x: 0, y: 0, width: 1280, height: 768 })
        await resizeScreen(1000, 600)
        await settle()
        expect(rectOf()).toEqual({ x: 0, y: 0, width: 1000, height: 600 })
    })

    it("minimizada e reaberta, volta maximizada e ainda sabe o tamanho de antes", async () => {
        await openWindow({ x: 300, y: 200 })
        await resize("e", 50, 0)
        fireEvent.click(button(maximize))
        await settle()
        await reopen()
        expect(rectOf()).toEqual({ x: 0, y: 0, width: 1280, height: 768 })
        fireEvent.click(button(restoreSize))
        await settle()
        expect(rectOf()).toEqual({ x: 300, y: 200, width: 450, height: 300 })
    })

    it.each([0, 30])("sobre o header, em y = %i, restaurar devolve a posição e o tamanho exatos (DND-163)", async (top) => {
        await openWindow({ x: 300, y: 200 })
        await drag(0, top - 200)
        await resize("e", 50, 0)
        const before = { x: 300, y: top, width: 450, height: 300 }
        expect(rectOf()).toEqual(before)

        fireEvent.click(button(maximize))
        await settle()
        fireEvent.click(button(restoreSize))
        await settle()
        expect(rectOf()).toEqual(before)

        await reopen()
        expect(rectOf()).toEqual(before)
        fireEvent.click(button(maximize))
        await settle()
        await reopen()
        fireEvent.click(button(restoreSize))
        await settle()
        expect(rectOf()).toEqual(before)
    })
})

describe("mudança de tela", () => {
    it("tela menor traz a janela de volta para dentro, e a posição corrigida fica gravada", async () => {
        await openWindow({ x: 800, y: 400 })
        await resizeScreen(1000, 600)
        await settle()
        expect(rectOf()).toMatchObject({ x: 600, y: 300 })
        await reopen()
        expect(rectOf()).toMatchObject({ x: 600, y: 300 })
    })

    it("corrige a posição quando a própria janela cresce (ResizeObserver)", async () => {
        const observers: Array<() => void> = []
        vi.stubGlobal("ResizeObserver", class {
            constructor(callback: () => void) { observers.push(callback) }
            observe() {}
            unobserve() {}
            disconnect() {}
        })
        await openWindow({ x: 880, y: 200 })
        natural = { width: 600, height: 300 }
        act(() => observers.forEach((notify) => notify()))
        await settle()
        expect(rectOf()).toMatchObject({ x: 680, y: 200 })
    })

    it("o header que entra na página não empurra a janela (DND-163)", async () => {
        const { setHeader } = await openWindow({ x: 300, y: 64 }, null)
        await drag(0, -5000)
        expect(rectOf().y).toBe(0)
        setHeader(64)
        await resizeScreen(1270)
        await settle()
        expect(rectOf()).toMatchObject({ x: 300, y: 0 })
    })
})

describe("tela pequena", () => {
    it("ocupa a largura abaixo do header, sem arraste, alças nem botão de maximizar", async () => {
        Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 })
        await openWindow({ x: 300, y: 0 })
        const { style } = windowElement()
        expect(rectOf()).toMatchObject({ x: 12, y: 76 })
        expect(style.top).toBe("var(--safe-top)")
        expect(style.maxHeight).toContain("var(--safe-height)")
        expect(style.maxWidth).toContain("var(--safe-width)")
        expect(windowElement().querySelector("[data-window-resize], .cursor-grab")).toBeNull()
        expect(screen.queryByRole("button", { name: maximize })).toBeNull()
        await drag(100, 100)
        expect(rectOf()).toMatchObject({ x: 12, y: 76 })
    })
})
