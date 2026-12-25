/** @vitest-environment happy-dom */
import { useEffect, useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SheetRoll, SheetRollContext } from "@/features/campaign-shared/components/sheet-roll"
import { CharacterSheetWindow } from "@/features/campaigns/components/combat/CharacterSheetWindow"
import { CampaignSheetEditor } from "@/features/campaigns/components/preparation/CampaignSheetEditor"
import { PreparationWindow } from "@/features/campaigns/components/table/PreparationWindow"
import { COMPACT_QUERY } from "@/features/campaigns/hooks/useTableLayout"
import type { Campaign } from "@/features/campaigns/types"
import { useSheetConfig } from "@/features/character-sheets/api/character-sheet-client-config"
import { TOOLBAR, installLayout, layout, resized } from "./sheet-stage"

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
    it("sobre o cabeçalho, Ctrl + roda não amplia nada", () => {
        render(tree())
        const from = scale()
        expect(wheel(document.querySelector("[data-window-handle]")!, { deltaY: -10, ctrlKey: true }).defaultPrevented).toBe(true)
        expect(scale()).toBe(from)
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
        render(tree())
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
        click("Restaurar · Ana")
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
