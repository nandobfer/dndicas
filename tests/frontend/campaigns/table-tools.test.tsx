/** @vitest-environment happy-dom */
import { readFileSync } from "node:fs"
import { it, expect, vi, afterEach } from "vitest"
import { act, render, fireEvent, screen } from "@testing-library/react"
import { TableToolbar } from "@/features/campaigns/components/tools/TableToolbar"
import { useTableTools } from "@/features/campaigns/hooks/useTableTools"
import { shortcutMode } from "@/features/campaigns/tools/shortcuts"
const chose = vi.fn()
function Bar({ owner }: { owner: boolean }) {
    const tools = useTableTools(owner, "#ffffff", "pan")
    return <TableToolbar tools={tools} onTool={chose} open={vi.fn()} disabled={false} />
}
it("destaca o modo ativo e reserva a câmera ao mestre", () => {
    const view = render(<Bar owner={false} />)
    const btn = screen.getByLabelText("Medir")
    fireEvent.click(btn)
    expect(btn.getAttribute("aria-pressed")).toBe("true")
    expect(screen.queryByLabelText("Chamar atenção")).toBeNull()
    view.rerender(<Bar owner />)
    expect(screen.getByLabelText("Chamar atenção")).toBeTruthy()
})
it("abre em Mover, e clicar na ferramenta ativa a mantém", () => {
    render(<Bar owner />)
    const pressed = () => screen.getAllByRole("button", { pressed: true }).map((b) => b.getAttribute("aria-label"))
    expect(pressed()).toEqual(["Mover"])
    for (const name of ["Mover", "Selecionar", "Medir", "Desenhar"]) {
        fireEvent.click(screen.getByLabelText(name))
        fireEvent.click(screen.getByLabelText(name))
        expect(pressed()).toEqual([name])
    }
    // A escolha repetida também conta: encerra paredes, névoa e posicionamento.
    expect(chose).toHaveBeenCalledTimes(8)
})
afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})
it("quebra em colunas pela altura do mapa, sem rolagem, e informa o espaço ocupado aos painéis", () => {
    const resized: (() => void)[] = []
    vi.stubGlobal(
        "ResizeObserver",
        class {
            constructor(callback: () => void) {
                resized.push(callback)
            }
            observe() {}
            disconnect() {}
        },
    )
    let height = 900
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => height)
    const { container, unmount } = render(<Bar owner />)
    const bar = screen.getByRole("toolbar"),
        buttons = bar.children.length
    const rows = () => Number(/repeat\((\d+)/.exec(bar.style.gridTemplateRows)![1])
    const space = () => container.style.getPropertyValue("--toolbar-space").replace("calc(var(--table-left, 0px) + ", "").replace(")", "")
    expect(bar.className).not.toMatch(/overflow|max-h/)
    expect(rows()).toBe(buttons)
    expect(space()).toBe("4rem")
    const resize = (value: number) => {
        height = value
        act(() => resized.forEach((run) => run()))
    }
    resize(320)
    expect(rows()).toBe(7)
    expect(rows() * 40 - 4 + 14).toBeLessThanOrEqual(320 - 16)
    expect(space()).toBe("6.5rem")
    resize(200)
    expect(space()).toBe(`${4 + (Math.ceil(buttons / rows()) - 1) * 2.5}rem`)
    expect(Math.ceil(buttons / rows())).toBeGreaterThan(2)
    resize(900)
    expect(space()).toBe("4rem")
    unmount()
    expect(space()).toBe("")
})
it("a raiz da mesa também recebe o espaço da barra, para os vídeos começarem depois dela", () => {
    const { container, unmount } = render(
        <section data-campaign-table>
            <div>
                <Bar owner />
            </div>
        </section>,
    )
    const table = container.querySelector<HTMLElement>("[data-campaign-table]")!,
        space = () => table.style.getPropertyValue("--toolbar-space")
    expect(space()).toBe(screen.getByRole("toolbar").parentElement!.style.getPropertyValue("--toolbar-space"))
    expect(space()).toMatch(/^calc\(var\(--table-left, 0px\) \+ [\d.]+rem\)$/)
    // As margens dos vídeos ficam no CSS: abaixo do "Ver como", depois da barra e acima dos botões globais.
    const css = readFileSync("src/app/globals.css", "utf8").split("\n[data-call-overlay] {")[1]!.split("}")[0]!
    expect(css).toContain("left: var(--toolbar-space,")
    expect(css).toMatch(/top: .*--table-top.*--table-watch/)
    expect(css).toContain("--table-floor")
    unmount()
    expect(space()).toBe("")
})
it.each([16, 20, 24])("com fonte padrão de %i px, a barra inteira cabe na altura do mapa", (font) => {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(320)
    document.documentElement.style.fontSize = `${font}px`
    try {
        render(<Bar owner />)
        const bar = screen.getByRole("toolbar"),
            [, rows, cell] = /repeat\((\d+), ([\d.]+)rem/.exec(bar.style.gridTemplateRows)!.map(Number)
        // Classes da barra: 0,5rem abaixo do cabeçalho e folga igual embaixo, p-1.5, gap-1 e borda de 1 px.
        const used = (0.5 * 2 + 0.375 * 2 + rows * cell + (rows - 1) * 0.25) * font + 2
        expect(used).toBeLessThanOrEqual(320)
        expect(used + (cell + 0.25) * font).toBeGreaterThan(320)
    } finally {
        document.documentElement.style.fontSize = ""
    }
})
it("preserva atalhos de editores e diálogos", () => {
    for (const tag of ["textarea", "input", "select", "div", "canvas"]) {
        const el = document.createElement(tag)
        if (tag === "div") el.setAttribute("role", "dialog")
        let mode: string | null = null
        el.onkeydown = (e) => {
            mode = shortcutMode(e, true)
        }
        fireEvent.keyDown(el, { code: "KeyR" })
        expect(mode).toBe(tag === "canvas" ? "measure" : null)
    }
})
