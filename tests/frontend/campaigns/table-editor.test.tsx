/** @vitest-environment happy-dom */
import { render, screen, fireEvent } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { commands, shortcut } from "@/features/campaigns/table/editor/commands"
import { TableContextMenu } from "@/features/campaigns/components/tools/TableContextMenu"
import { shortcutMode } from "@/features/campaigns/tools/shortcuts"
import { MeasurementOptions } from "@/features/campaigns/components/tools/MeasurementOptions"
import { initialOptions } from "@/features/campaigns/tools/measurements"
import { initialGrid } from "@/features/campaigns/maps/schema"
it("ações do menu e do teclado têm as mesmas permissões", async () => {
    const copy = vi.fn(),
        redo = vi.fn(),
        duplicate = vi.fn(),
        common = commands(copy, undefined, duplicate, undefined, undefined, redo)
    for (const code of ["KeyC", "KeyD", "KeyY"]) {
        const e = new KeyboardEvent("keydown", { code, ctrlKey: true })
        expect(shortcutMode(e, true)).toBeNull()
        expect(shortcut(common, e)).toBe(true)
    }
    expect(redo).toHaveBeenCalledOnce()
    expect(duplicate).toHaveBeenCalledOnce()
    expect(shortcut(common, new KeyboardEvent("keydown", { code: "Delete" }))).toBe(false)
    expect(shortcut(common, new KeyboardEvent("keydown", { code: "KeyC", metaKey: true, isComposing: true }))).toBe(false)
    render(<TableContextMenu point={{ x: 5, y: 5 }} actions={[]} common={common} close={vi.fn()} focus={vi.fn()} />)
    expect((await screen.findByRole("menuitem", { name: /Excluir/ })).getAttribute("aria-disabled")).toBe("true")
    fireEvent.click(screen.getByRole("menuitem", { name: /Copiar/ }))
    expect(copy).toHaveBeenCalledTimes(2)
})
it("mantém a régua temporária por padrão e oferece os três encaixes", () => {
    const change = vi.fn(),
        pin = vi.fn()
    render(
        <MeasurementOptions
            options={initialOptions}
            grid={initialGrid}
            onChange={vi.fn()}
            onPin={pin}
            snap={{ value: "center", enabled: true, change }}
        />,
    )
    fireEvent.click(screen.getByText("Arestas"))
    expect(change).toHaveBeenCalledWith("edges")
    fireEvent.click(screen.getByText("Manter como desenho"))
    expect(pin).toHaveBeenCalledWith(true)
})
