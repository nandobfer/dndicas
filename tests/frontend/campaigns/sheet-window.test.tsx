/** @vitest-environment happy-dom */
import { useEffect, useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { WindowProvider } from "@/core/context/window-context"
import { SheetRoll, SheetRollContext, SheetRollSet } from "@/features/campaign-shared/components/sheet-roll"
import { CharacterSheetWindow } from "@/features/campaigns/components/combat/CharacterSheetWindow"
import { CampaignSheetEditor } from "@/features/campaigns/components/preparation/CampaignSheetEditor"
import { PreparationWindow } from "@/features/campaigns/components/table/PreparationWindow"
import { COMPACT_QUERY } from "@/features/campaigns/hooks/useTableLayout"
import type { Campaign } from "@/features/campaigns/types"
import { getSuggestionConfig } from "@/features/rules/utils/suggestion"
import { useSheetConfig } from "@/features/character-sheets/api/character-sheet-client-config"
import { TOOLBAR, installLayout, layout, resized } from "./sheet-stage"

vi.mock("@tiptap/react", async (original) => ({
    ...(await original<typeof import("@tiptap/react")>()),
    ReactRenderer: class {
        element = document.createElement("div")
        updateProps() {}
        destroy() {}
    },
}))
const sheet = vi.hoisted(() => ({ canEdit: true, renders: 0, mounts: 0 }))
vi.mock("@/features/character-sheets/api/character-sheets-queries", () => ({ useSheet: () => ({ data: { _id: "x", name: "Ana", canEdit: sheet.canEdit }, refetch: vi.fn() }) }))
vi.mock("@/features/campaigns/components/media/ImageSourcePicker", () => ({ ImageSourcePicker: () => <button>Alterar retrato</button> }))
vi.mock("@/features/character-sheets/components/sheet-form", () => ({
    SheetForm: function Form({ layoutMode, editMode }: { layoutMode: string; editMode: string }) {
        const { adjustHp } = useSheetConfig()
        const [name, setName] = useState("Ana")
        sheet.renders++
        useEffect(() => void sheet.mounts++, [])
        return (
            <div data-testid="ficha" data-layout={layoutMode} data-edit={editMode}>
                <input aria-label="Nome" value={name} onChange={(event) => setName(event.target.value)} readOnly={editMode === "read-only"} />
                <SheetRoll label="Furtividade" roll="skill" choice="Furtividade" />
                <button onClick={() => void adjustHp?.("damage", 3)}>Tirar</button>
            </div>
        )
    },
}))

const campaign = { id: "c", name: "Sal", status: "active", me: { userId: "u" } } as unknown as Campaign
const card = { _id: "x", name: "Ana", revision: 1 }
const apply = vi.fn(async () => 2)
const roll = vi.fn()
let phone = false

const tree = (props: Partial<Parameters<typeof CharacterSheetWindow>[0]> = {}) => (
    <QueryClientProvider client={client}>
        <SheetRollContext.Provider value={roll}>
            <CharacterSheetWindow campaign={campaign} card={card} apply={apply} toolbar={<p>Barra de ações</p>} close={vi.fn()} {...props} />
        </SheetRollContext.Provider>
    </QueryClientProvider>
)
let client: QueryClient

beforeEach(() => {
    client = new QueryClient()
    Object.assign(sheet, { canEdit: true, renders: 0, mounts: 0 })
    phone = false
    installLayout()
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: phone && query === COMPACT_QUERY, addEventListener() {}, removeEventListener() {} }))
})
afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

const button = (name: string | RegExp) => screen.getByRole("button", { name })
const click = (name: string | RegExp) => fireEvent.click(button(name))
const stage = () => document.querySelector<HTMLElement>("[data-sheet-stage]")!
const holder = () => document.querySelector<HTMLElement>("[data-sheet-scale]")!
const scroller = () => document.querySelector<HTMLElement>("[data-window-scroll]")!
const percent = () => document.querySelector("[data-sheet-percent]")!.textContent
const scale = () => Number(/scale\(([\d.]+)\)/.exec(stage().style.transform)![1])
const scrollTo = (top: number, left = 0) => {
    scroller().scrollTop = top
    scroller().scrollLeft = left
    fireEvent.scroll(scroller())
}
const field = () => screen.getByLabelText<HTMLInputElement>("Nome")

describe("layout", () => {
    it.each([
        ["na abertura", 1920, 1200, false],
        ["em janela estreita", 1920, 400, false],
        ["no celular", 390, 374, true],
    ])("é o desktop da página %s", (_, screenWidth, frame, compact) => {
        phone = compact
        Object.assign(layout, { screen: screenWidth, frame })
        render(tree())
        expect(screen.getByTestId("ficha")).toHaveAttribute("data-layout", "desktop")
        expect(holder()).toHaveAttribute("data-sheet-scale", "auto")
    })
    it("não depende de como a ficha é salva: sem `apply` também é desktop, e fora da mesa segue a tela", () => {
        const view = render(tree({ apply: undefined }))
        expect(screen.getByTestId("ficha")).toHaveAttribute("data-layout", "desktop")
        view.rerender(
            <QueryClientProvider client={client}>
                <CampaignSheetEditor campaign={campaign} card={card} close={vi.fn()} />
            </QueryClientProvider>,
        )
        expect(screen.getByTestId("ficha")).toHaveAttribute("data-layout", "responsive")
    })
    it("só a ficha entra na escala: barra de ações e retrato ficam no tamanho normal", () => {
        render(tree())
        for (const outside of [screen.getByText("Barra de ações"), button("Alterar retrato")]) {
            expect(stage()).not.toContainElement(outside)
            expect(outside.closest("[data-sheet-aside]")).not.toBeNull()
        }
    })
    it("somente leitura tem o mesmo layout, com os campos bloqueados e o zoom funcionando", () => {
        sheet.canEdit = false
        render(tree())
        expect(screen.getByTestId("ficha").dataset).toMatchObject({ layout: "desktop", edit: "read-only" })
        click("Aumentar zoom da ficha")
        expect(percent()).toBe("72%")
    })
    it("as outras janelas da preparação não ganham os controles", () => {
        render(<PreparationWindow title="NPC" close={vi.fn()}>npc</PreparationWindow>)
        expect(screen.queryByRole("group", { name: "Zoom da ficha" })).toBeNull()
    })
})

describe("escala automática", () => {
    it("acompanha a largura, até 100% com a janela maximizada, sem renderizar a ficha de novo", () => {
        render(tree())
        expect(stage().style.width).toBe("1912px")
        expect(percent()).toBe("62%")
        expect(Number.parseFloat(holder().style.height)).toBeCloseTo(2000 * scale(), 2)
        const renders = sheet.renders
        resized({ frame: 956 + 8 })
        expect(percent()).toBe("50%")
        resized({ frame: 1920 })
        expect(percent()).toBe("100%")
        resized({ frame: 1200 })
        expect(percent()).toBe("62%")
        expect(stage().style.width).toBe("1912px")
        expect(sheet.renders).toBe(renders)
    })
    /** Usa o botão da janela e espera a largura chegar à ficha. */
    const maximize = async (name: RegExp, expected: string) => {
        click(name)
        await vi.waitFor(() => {
            resized()
            expect(percent()).toBe(expected)
        })
    }
    it("Maximizar leva a 100% e Restaurar volta ao tamanho anterior, no mesmo trecho da ficha", async () => {
        render(tree())
        const opened = scale()
        const reading = () => (scroller().scrollTop - TOOLBAR) / scale()
        scrollTo(TOOLBAR + 1000 * opened)
        await maximize(/^Maximizar janela/, "100%")
        expect(document.querySelector("[data-glass-window]")).toHaveAttribute("data-maximized")
        expect(reading()).toBeCloseTo(1000, 0)
        await maximize(/^Restaurar tamanho/, "62%")
        expect(document.querySelector("[data-glass-window]")).not.toHaveAttribute("data-maximized")
        expect(scale()).toBeCloseTo(opened)
        expect(reading()).toBeCloseTo(1000, 0)
    })
    it("maximizada em tela menor que o desktop da página, para no piso de 976 px do plano", async () => {
        Object.assign(layout, { screen: 900, frame: 810 })
        render(tree())
        await maximize(/^Maximizar janela/, "91%")
        expect(stage().style.width).toBe("976px")
    })
    // O happy-dom não calcula a área rolável: isto só garante que a contenção do tamanho sem escala continua no invólucro.
    it("o tamanho sem escala não vira espaço rolável", () => {
        render(tree())
        expect(stage().parentElement).toBe(holder())
        expect(holder()).toHaveClass("contain-layout")
    })
    it("outra tela recalcula a referência", () => {
        render(tree())
        resized({ screen: 1440 })
        expect(stage().style.width).toBe("1432px")
        expect(percent()).toBe("83%")
    })
    it("mais conteúdo muda a altura, e não a escala", () => {
        render(tree())
        const before = scale()
        resized({ sheet: 3000 })
        expect(scale()).toBe(before)
        expect(Number.parseFloat(holder().style.height)).toBeCloseTo(3000 * before, 2)
    })
    it("no celular a ficha inteira cabe na largura", () => {
        phone = true
        Object.assign(layout, { screen: 390, frame: 374 })
        render(tree())
        expect(Number.parseFloat(holder().style.width)).toBeCloseTo(366)
        expect(stage().style.width).toBe("976px")
    })
})

describe("zoom manual", () => {
    it("fica ao redimensionar, e Ajustar à janela volta na hora ao automático", () => {
        render(tree())
        click("Aumentar zoom da ficha")
        expect(percent()).toBe("72%")
        expect(holder()).toHaveAttribute("data-sheet-scale", "manual")
        resized({ frame: 800 })
        expect(percent()).toBe("72%")
        expect(button("Ajustar à janela")).toHaveAttribute("aria-pressed", "false")
        click("Ajustar à janela")
        expect(percent()).toBe("41%")
        expect(holder()).toHaveAttribute("data-sheet-scale", "auto")
        resized({ frame: 1920 })
        expect(percent()).toBe("100%")
    })
    it("para nos limites sem tirar o botão do teclado", () => {
        render(tree())
        for (let i = 0; i < 20; i++) click("Aumentar zoom da ficha")
        expect(percent()).toBe("200%")
        expect(button("Aumentar zoom da ficha")).toHaveAttribute("aria-disabled", "true")
        expect(button("Aumentar zoom da ficha")).not.toBeDisabled()
        for (let i = 0; i < 25; i++) click("Diminuir zoom da ficha")
        expect(percent()).toBe("25%")
    })
    it("em tela estreita, diminuir e aumentar continuam no cabeçalho e no teclado", () => {
        Object.assign(layout, { screen: 320, frame: 304 })
        phone = true
        render(tree())
        for (const name of ["Diminuir zoom da ficha", "Aumentar zoom da ficha", "Ajustar à janela"]) {
            expect(button(name).className).not.toMatch(/hidden/)
            act(() => button(name).focus())
            expect(document.activeElement).toBe(button(name))
        }
    })
    it("o percentual só é anunciado quando a pessoa o muda", () => {
        render(tree())
        const status = screen.getAllByRole("status").find((node) => node.textContent?.includes("Ficha"))!
        resized({ frame: 900 })
        expect(status).toHaveTextContent("Ficha ajustada à janela")
        click("Aumentar zoom da ficha")
        expect(status).toHaveTextContent(`Zoom da ficha em ${percent()}`)
    })
    it("os botões não arrastam a janela nem tiram o foco do campo", () => {
        render(tree())
        const group = screen.getByRole("group", { name: "Zoom da ficha" })
        for (const control of group.querySelectorAll("button")) {
            expect(control).toHaveAttribute("data-window-action")
            expect(fireEvent.mouseDown(control)).toBe(false)
        }
    })
    it("cada abertura começa ajustada à janela", () => {
        const view = render(tree())
        click("Aumentar zoom da ficha")
        view.unmount()
        render(tree())
        expect(percent()).toBe("62%")
    })
})

describe("gestos", () => {
    const wheel = (target: Element, init: WheelEventInit) => {
        // O happy-dom não repassa o `ctrlKey` do WheelEvent.
        const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init })
        for (const [name, value] of Object.entries(init)) Object.defineProperty(event, name, { value })
        act(() => void target.dispatchEvent(event))
        return event
    }
    const touch = (name: string, ...points: Array<[number, number]>) => {
        const event = new Event(name, { bubbles: true, cancelable: true })
        Object.defineProperty(event, "touches", { value: points.map(([clientX, clientY]) => ({ clientX, clientY, target: stage() })) })
        act(() => void stage().dispatchEvent(event))
        return event
    }
    /** Trecho da ficha, sem escala, que está neste ponto da tela. */
    const under = (x: number, y: number) => ({ x: (x + scroller().scrollLeft) / scale(), y: (y - TOOLBAR + scroller().scrollTop) / scale() })

    it("a pinça amplia a partir do ponto entre os dedos e leva o trecho com eles", () => {
        render(tree())
        const before = under(300, 400)
        expect(touch("touchstart", [200, 400], [400, 400]).defaultPrevented).toBe(true)
        const from = scale()
        expect(touch("touchmove", [100, 400], [500, 400]).defaultPrevented).toBe(true)
        expect(scale()).toBeCloseTo(from * 2)
        expect(under(300, 400).x).toBeCloseTo(before.x, 0)
        expect(under(300, 400).y).toBeCloseTo(before.y, 0)
        touch("touchmove", [50, 350], [450, 350])
        expect(under(250, 350).x).toBeCloseTo(before.x, 0)
        expect(under(250, 350).y).toBeCloseTo(before.y, 0)
    })
    it("um dedo só rola: não é zoom e o navegador segue com ele", () => {
        render(tree())
        expect(touch("touchstart", [200, 400]).defaultPrevented).toBe(false)
        expect(touch("touchmove", [200, 300]).defaultPrevented).toBe(false)
        expect(holder()).toHaveAttribute("data-sheet-scale", "auto")
    })
    it("Ctrl + roda amplia a ficha, e não a página; a roda sozinha rola", () => {
        render(tree())
        const from = scale(),
            before = under(300, 400)
        expect(wheel(stage(), { deltaY: -10, ctrlKey: true, clientX: 300, clientY: 400 }).defaultPrevented).toBe(true)
        expect(scale()).toBeGreaterThan(from)
        expect(under(300, 400).y).toBeCloseTo(before.y, 0)
        const zoomed = scale()
        expect(wheel(stage(), { deltaY: -10, ctrlKey: false }).defaultPrevented).toBe(false)
        expect(scale()).toBe(zoomed)
    })
    it.each(["Ctrl + roda", "pinça do touchpad no Safari"])("%s sobre o botão de vantagem amplia a ficha em torno do ponteiro, e não a página", (kind) => {
        // O construtor do happy-dom também não repassa o que é do mouse.
        const Native = WheelEvent
        vi.stubGlobal("WheelEvent", class extends Native {
            constructor(type: string, init: WheelEventInit = {}) {
                super(type, init)
                for (const name of ["ctrlKey", "metaKey", "clientX", "clientY"] as const) Object.defineProperty(this, name, { value: init[name] })
            }
        })
        const measured = vi.mocked(HTMLElement.prototype.getBoundingClientRect).getMockImplementation()!
        vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
            return this.getAttribute("aria-label") === "Rolar Furtividade" ? new DOMRect(270, 390, 24, 24) : this.matches("[data-window-group]") ? new DOMRect(0, 0, 1920, 1080) : measured.call(this)
        })
        render(<SheetRollSet.Provider value={{ waiting: false }}>{tree()}</SheetRollSet.Provider>)
        fireEvent.pointerOver(button("Rolar Furtividade"), { pointerType: "mouse", relatedTarget: document.body })
        const side = button("Vantagem: rolar Furtividade")
        expect(scroller()).not.toContainElement(side)
        const from = scale(),
            before = under(300, 400),
            at = { clientX: 300, clientY: 400 }
        const gesture = (name: string, scale: number) => {
            const event = Object.assign(new Event(name, { bubbles: true, cancelable: true }), { scale, ...at })
            act(() => void side.dispatchEvent(event))
            return event
        }
        const events = kind === "Ctrl + roda" ? [wheel(side, { deltaY: -10, ctrlKey: true, ...at })] : [gesture("gesturestart", 1), gesture("gesturechange", 1.2)]
        for (const event of events) expect(event.defaultPrevented).toBe(true)
        expect(scale() / from).toBeCloseTo(kind === "Ctrl + roda" ? Math.exp(0.1) : 1.2, 3)
        expect(under(300, 400).y).toBeCloseTo(before.y, 0)
        expect(button("Vantagem: rolar Furtividade")).toBe(side)
    })
    it("sobre o cabeçalho, Ctrl + roda não amplia nada", () => {
        render(tree())
        const from = scale()
        expect(wheel(document.querySelector("[data-window-handle]")!, { deltaY: -10, ctrlKey: true }).defaultPrevented).toBe(true)
        expect(scale()).toBe(from)
    })
})

describe("lista de @ já aberta", () => {
    /** Abre a lista em um ponto da ficha, sem escala, e devolve a posição dela na tela. */
    async function openMentions(at: { x: number; y: number }) {
        const rect = () => new DOMRect(at.x * scale() - scroller().scrollLeft, at.y * scale() + TOOLBAR - scroller().scrollTop, 0, 0)
        const list = getSuggestionConfig().render()
        type Start = Parameters<typeof list.onStart>[0]
        list.onStart({ editor: {}, items: [], query: "", command: vi.fn(), clientRect: rect } as unknown as Start)
        const position = () => /translate(?:3d)?\(([-\d.]+)px, ([-\d.]+)px/.exec(document.querySelector<HTMLElement>("[data-tippy-root]")!.style.transform)!.slice(1).map(Number)
        const follows = () =>
            vi.waitFor(() => {
                expect(position()[0]).toBeCloseTo(rect().left, -1)
                // A lista abre a uma distância fixa do cursor.
                expect(Math.abs(position()[1] - rect().bottom)).toBeLessThan(15)
            })
        await follows()
        return { follows, position, close: () => list.onExit() }
    }

    it("acompanha o cursor no zoom, ao redimensionar a janela e ao rolar, sem nova digitação", async () => {
        render(tree())
        const list = await openMentions({ x: 600, y: 700 })
        const opened = list.position()
        click("Aumentar zoom da ficha")
        await list.follows()
        expect(list.position()).not.toEqual(opened)
        click("Ajustar à janela")
        resized({ frame: 800 })
        await list.follows()
        scrollTo(150)
        await list.follows()
        list.close()
        expect(document.querySelector("[data-tippy-root]")).toBeNull()
    })
})

describe("continuidade", () => {
    it("digitar enquanto a escala muda mantém o rascunho, o foco e o mesmo campo", () => {
        render(tree())
        // O `GlassCard` remonta o conteúdo uma vez ao abrir qualquer janela: a conta começa depois disso.
        const input = field(),
            mounts = sheet.mounts
        input.focus()
        fireEvent.change(input, { target: { value: "Ana B" } })
        resized({ frame: 700 })
        click("Aumentar zoom da ficha")
        click("Ajustar à janela")
        resized({ frame: 1920 })
        expect(field()).toBe(input)
        expect(document.activeElement).toBe(input)
        expect(input.value).toBe("Ana B")
        expect(sheet.mounts).toBe(mounts)
    })
    it("o mesmo trecho da ficha continua no topo quando a escala muda", () => {
        render(tree())
        scrollTo(TOOLBAR + 1000 * scale())
        for (const frame of [1920, 900, 1500]) {
            resized({ frame })
            expect((scroller().scrollTop - TOOLBAR) / scale()).toBeCloseTo(1000, 0)
        }
    })
    it("com a barra de ações à vista, a rolagem não muda", () => {
        render(tree())
        scrollTo(40)
        resized({ frame: 1920 })
        expect(scroller().scrollTop).toBe(40)
    })
    it("ao voltar de minimizada, repõe a escala, a rolagem e o foco do campo", () => {
        render(<WindowProvider>{tree()}</WindowProvider>)
        const input = field(),
            mounts = sheet.mounts
        act(() => input.focus())
        const top = TOOLBAR + 500 * scale()
        scrollTo(top)
        const minimize = button("Minimizar janela Ana")
        fireEvent.pointerDown(minimize)
        act(() => minimize.focus())
        fireEvent.click(minimize)
        resized()
        // O navegador pode zerar a rolagem de uma área sem tamanho.
        scroller().scrollTop = 0
        click("Restaurar janela Ana")
        resized()
        expect(percent()).toBe("62%")
        expect(scroller().scrollTop).toBeCloseTo(top, 0)
        expect(document.activeElement).toBe(input)
        expect(sheet.mounts).toBe(mounts)
    })
    it("não toma o foco de quem foi para outro lugar", () => {
        const view = render(<>{tree()}<input aria-label="Conversa" /></>)
        act(() => field().focus())
        act(() => screen.getByLabelText("Conversa").focus())
        view.rerender(<>{tree({ hidden: true })}<input aria-label="Conversa" /></>)
        resized()
        view.rerender(<>{tree()}<input aria-label="Conversa" /></>)
        resized()
        expect(document.activeElement).toBe(screen.getByLabelText("Conversa"))
    })
})

it("com zoom, rolagem e ajuste de PV disparam uma única vez", async () => {
    render(tree())
    click("Aumentar zoom da ficha")
    click(/Rolar Furtividade/)
    expect(roll).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ roll: "skill", choice: "Furtividade" }))
    await act(async () => click("Tirar"))
    expect(apply).toHaveBeenCalledExactlyOnceWith({ action: "damage", amount: 3 }, 1)
})
