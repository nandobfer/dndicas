/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { render, fireEvent, screen } from "@testing-library/react"
import { AnnotationEditor } from "@/features/campaigns/components/tools/AnnotationEditor"
import { DrawingInspector } from "@/features/campaigns/components/tools/DrawingInspector"
import { newShape } from "@/features/campaigns/drawings/geometry"
it("mantém o editor interativo sobre a mesa", () => {
    render(<AnnotationEditor editor={{ kind: "text", initial: "" }} onSave={vi.fn()} onCancel={vi.fn()} />)
    expect(screen.getByRole("dialog").classList.contains("pointer-events-auto")).toBe(true)
})
it("digita atalhos e salva texto literal, Esc descarta", () => {
    const onSave = vi.fn(),
        onCancel = vi.fn()
    render(<AnnotationEditor editor={{ kind: "note", initial: "" }} onSave={onSave} onCancel={onCancel} />)
    const field = screen.getByRole("textbox")
    fireEvent.change(field, { target: { value: "V P R D <b>" } })
    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true })
    expect(onSave).toHaveBeenCalledWith("V P R D <b>")
    fireEvent.keyDown(field, { key: "Escape" })
    expect(onCancel).toHaveBeenCalledOnce()
})
it("permite consultar a anotação alheia sem controles de alteração", () => {
    const text = "Texto longo que precisa continuar visível por inteiro na consulta"
    render(
        <DrawingInspector
            items={[
                {
                    id: "a",
                    author: "p",
                    revision: 1,
                    shape: newShape("note", [{ x: 1, y: 2 }], {}, text)!,
                },
            ]}
            selectedId="a"
            memberId="q"
            unit="m"
            owner={false}
            members={[]}
            disabled={false}
            onSelect={vi.fn()}
            onEdit={vi.fn()}
            onEditText={vi.fn()}
            onDelete={vi.fn()}
            onClearOwn={vi.fn()}
            onClearAll={vi.fn()}
        />,
    )
    expect(screen.getByText(text)).toBeTruthy()
    expect(screen.queryByText("Remover desenho")).toBeNull()
})
