/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { render, fireEvent, screen } from "@testing-library/react"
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
