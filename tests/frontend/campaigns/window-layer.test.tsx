/** @vitest-environment happy-dom */
import { useState } from "react"
import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import MapEditorWindow from "@/features/campaigns/components/maps/MapEditorWindow"
import { PreparationWindow } from "@/features/campaigns/components/table/PreparationWindow"
import { WindowProvider } from "@/core/context/window-context"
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
        <WindowProvider>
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
        </WindowProvider>
    )
}
const bar = () => screen.getByTestId("glass-windows-taskbar")
const titleOf = (name: string) => screen.getAllByText(name, { selector: "[data-window-title]" }).find((title) => !bar().contains(title))!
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
    // Com as duas minimizadas, o som não oferece nada: elas voltam pela barra.
    icon("Preparação · Cripta", "minus")
    click("Som")
    expect(back()).toBeNull()
    click("Restaurar janela Mapa · Ilha")
    expect(layerOf("Mapa · Ilha").className).toContain("inset-0")
    expect(layerOf("Mapa · Ilha").className).toContain("z-[48]")
    // Fechado, o mapa sai da escolha.
    click("Restaurar janela Preparação · Cripta")
    click("Som")
    icon("Mapa · Ilha", "x")
    expect(back()!.textContent).toBe("Mostrar · Preparação · Cripta")
})

it("o atalho do som some ao ser acionado e, como a barra, deixa o foco na janela que abriu", () => {
    render(<Desk />)
    click("Som")
    const use = (button: HTMLElement) => {
        button.focus()
        fireEvent.click(button)
        expect(button.isConnected).toBe(false)
    }
    use(back()!)
    expect(document.activeElement).toBe(titleOf("Preparação · Torre"))
    // Minimizada, a janela é restaurada antes de receber o foco.
    icon("Preparação · Torre", "minus")
    click("Restaurar janela Preparação · Torre")
    expect(layerOf("Preparação · Torre").hidden).toBe(false)
    expect(document.activeElement).toBe(titleOf("Preparação · Torre"))
})

it("a janela chamada de novo passa à frente do grupo, e o atalho do som a anuncia; uma nova janela vem por cima dela", () => {
    function Stack() {
        const [called, call] = useState(0)
        const [sound, play] = useState(0)
        const [third, open] = useState(false)
        return (
            <WindowProvider>
                <button onClick={() => call(called + 1)}>Chamar</button>
                <button onClick={() => play(sound + 1)}>Som</button>
                <button onClick={() => open(true)}>Terceira</button>
                <PreparationWindow title="Biblioteca" attention={called} close={() => {}}>
                    a
                </PreparationWindow>
                <PreparationWindow title="Cenas" close={() => {}}>
                    b
                </PreparationWindow>
                {third && (
                    <PreparationWindow title="Ficha" close={() => {}}>
                        c
                    </PreparationWindow>
                )}
                {sound > 0 && (
                    <PreparationWindow compact title="Som da mesa" attention={sound} close={() => {}}>
                        d
                    </PreparationWindow>
                )}
            </WindowProvider>
        )
    }
    render(<Stack />)
    const layers = (...names: string[]) => names.map((name) => /z-\[\d+\]/.exec(layerOf(name).className)![0])
    expect(layers("Biblioteca", "Cenas")).toEqual(["z-[48]", "z-[48]"])
    click("Chamar")
    expect(layers("Biblioteca", "Cenas")).toEqual(["z-[48]", "z-[47]"])
    click("Som")
    expect(layers("Som da mesa", "Biblioteca", "Cenas")).toEqual(["z-[48]", "z-[47]", "z-[46]"])
    expect(back()!.textContent).toBe("Mostrar · Biblioteca")
    fireEvent.click(back()!)
    expect(layers("Biblioteca", "Cenas", "Som da mesa")).toEqual(["z-[48]", "z-[47]", "z-[46]"])
    click("Terceira")
    expect(layers("Ficha", "Biblioteca", "Cenas", "Som da mesa")).toEqual(["z-[48]", "z-[48]", "z-[48]", "z-[47]"])
})
