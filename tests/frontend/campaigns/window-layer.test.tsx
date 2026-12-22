/** @vitest-environment happy-dom */
import { useState } from "react"
import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import MapEditorWindow from "@/features/campaigns/components/maps/MapEditorWindow"
import { PreparationWindow } from "@/features/campaigns/components/table/PreparationWindow"
import { initialGrid } from "@/features/campaigns/maps/schema"

vi.mock("@/features/campaigns/components/maps/MapViewport", () => ({ MapViewport: () => null }))
const map = {
    id: "a",
    name: "Ilha",
    status: "active" as const,
    width: 500,
    height: 500,
    revision: 1,
    version: 1,
    versionId: "v1",
    image: "/img",
    thumbnail: "/thumb",
    updatedAt: "",
    grid: initialGrid,
    calibrated: true,
}
function Desk({ scene = "Torre" }: { scene?: string }) {
    const [sound, call] = useState(0)
    const [editing, edit] = useState(false)
    return (
        <>
            <button onClick={() => call(sound + 1)}>Som</button>
            <PreparationWindow title={`Preparação · ${scene}`} close={() => {}}>
                <button onClick={() => edit(true)}>Editar mapa</button>
                {editing && (
                    <MapEditorWindow map={map} save={vi.fn()} reload={vi.fn()} close={() => edit(false)} paused={false} busy={false} view={false} />
                )}
            </PreparationWindow>
            {sound > 0 && (
                <PreparationWindow compact title="Som da mesa" attention={sound} close={() => call(0)}>
                    <button>Pausar</button>
                </PreparationWindow>
            )}
        </>
    )
}
const titleOf = (name: string) => screen.getByText(name, { selector: "[data-window-title]" })
const layerOf = (name: string) => titleOf(name).closest<HTMLElement>("[data-glass-window]")!.parentElement!
const back = () => screen.queryByRole("button", { name: /^Mostrar · (?!Som)/ })
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
const icon = (name: string, icon: string) => fireEvent.click(layerOf(name).querySelector(`button:has(.lucide-${icon})`)!)

it("o atalho do som anuncia a janela que fica por cima, com Preparação, mapa e som abertos", () => {
    const { rerender } = render(<Desk />)
    click("Editar mapa")
    click("Som")
    expect(back()!.textContent).toBe("Mostrar · Mapa · Ilha")
    // Mudar o título ou minimizar e restaurar a de baixo não a põe por cima.
    rerender(<Desk scene="Cripta" />)
    expect(back()!.textContent).toBe("Mostrar · Mapa · Ilha")
    fireEvent.click(back()!)
    expect(layerOf("Mapa · Ilha").className).toContain("z-[48]")
    expect(layerOf("Som da mesa").className).toContain("z-[47]")
    expect(document.activeElement).toBe(titleOf("Mapa · Ilha"))
    // Com o mapa minimizado, quem aparece é a Preparação.
    icon("Mapa · Ilha", "minus")
    click("Som")
    expect(back()!.textContent).toBe("Mostrar · Preparação · Cripta")
    fireEvent.click(back()!)
    expect(document.activeElement).toBe(titleOf("Preparação · Cripta"))
    // Com as duas minimizadas, a volta restaura a anunciada.
    icon("Preparação · Cripta", "minus")
    click("Som")
    expect(back()!.textContent).toBe("Mostrar · Mapa · Ilha")
    fireEvent.click(back()!)
    expect(layerOf("Mapa · Ilha").className).toContain("inset-0")
    expect(layerOf("Mapa · Ilha").className).toContain("z-[48]")
    // Fechado, o mapa sai da escolha.
    click("Som")
    icon("Mapa · Ilha", "x")
    expect(back()!.textContent).toBe("Mostrar · Preparação · Cripta")
})

it("os atalhos somem ao serem acionados e deixam o foco na janela que abriram", () => {
    render(<Desk />)
    click("Som")
    const use = (button: HTMLElement) => {
        button.focus()
        fireEvent.click(button)
        expect(button.isConnected).toBe(false)
    }
    use(back()!)
    expect(document.activeElement).toBe(titleOf("Preparação · Torre"))
    use(screen.getByRole("button", { name: "Mostrar · Som da mesa" }))
    expect(document.activeElement).toBe(titleOf("Som da mesa"))
    // Minimizada, a janela é restaurada antes de receber o foco.
    icon("Preparação · Torre", "minus")
    use(back()!)
    expect(layerOf("Preparação · Torre").hidden).toBe(false)
    expect(document.activeElement).toBe(titleOf("Preparação · Torre"))
})
