/** @vitest-environment happy-dom */
import { it, expect, vi, afterEach } from "vitest"
import { act, render, fireEvent, screen } from "@testing-library/react"
import { TableToolbar } from "@/features/campaigns/components/tools/TableToolbar"
import { useTableTools } from "@/features/campaigns/hooks/useTableTools"
import { shortcutMode } from "@/features/campaigns/tools/shortcuts"
function Bar({ owner }: { owner: boolean }) {
    const tools = useTableTools(owner, "#ffffff")
    return <TableToolbar tools={tools} pan={false} mode={vi.fn()} open={vi.fn()} disabled={false} />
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
    const space = () => container.style.getPropertyValue("--toolbar-space")
    expect(bar.className).not.toMatch(/overflow|max-h/)
    expect(rows()).toBe(buttons)
    expect(space()).toBe("64px")
    const resize = (value: number) => {
        height = value
        act(() => resized.forEach((run) => run()))
    }
    resize(320)
    expect(rows()).toBe(7)
    expect(rows() * 40 - 4 + 14).toBeLessThanOrEqual(320 - 16)
    expect(space()).toBe("104px")
    resize(200)
    expect(space()).toBe(`${64 + (Math.ceil(buttons / rows()) - 1) * 40}px`)
    expect(Math.ceil(buttons / rows())).toBeGreaterThan(2)
    resize(900)
    expect(space()).toBe("64px")
    unmount()
    expect(space()).toBe("")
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
