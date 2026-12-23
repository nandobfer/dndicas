/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { TokenToolbar } from "@/features/campaigns/components/tokens/TokenToolbar"
import { TokenLibrary } from "@/features/campaigns/components/tokens/TokenLibrary"
import { TokenLayers } from "@/features/campaigns/components/tokens/TokenLayers"
import { TokenFramingEditor } from "@/features/campaigns/components/tokens/TokenFramingEditor"
import { newToken } from "@/features/campaigns/tokens/schema"
import type { Campaign } from "@/features/campaigns/types"
vi.mock("@/features/campaigns/hooks/usePreparation", () => ({
    usePreparation: (_: unknown, k: string) => ({
        query: {},
        rows: k === "characters" ? [{ name: "Lia", _id: "h" }] : [{ id: "n", source: { name: "Orc" }, instanceNumber: 3 }],
    }),
}))
const t = {
    ...newToken({ kind: "pseudo", name: "Oculto" }, "a", 1, { x: 12, y: 3 }, 0),
    image: "/image",
    color: "#fff",
    canMove: true,
    canFrame: true,
}
it("mostra a biblioteca ao mestre e deixa apenas as ferramentas permitidas ao jogador", () => {
    const open = vi.fn(),
        props = { open, pan: false, disabled: false, mode: vi.fn() }
    const view = render(<TokenToolbar {...props} owner={false} />)
    expect(screen.queryByLabelText("Adicionar token")).toBeNull()
    view.rerender(<TokenToolbar {...props} owner />)
    fireEvent.click(screen.getByLabelText("Adicionar token"))
    expect(open).toHaveBeenCalledWith("library")
})
it("diferencia personagem e número da instância", () => {
    const choose = vi.fn()
    render(<TokenLibrary campaign={{ members: [], me: { name: "Mestre", primaryColor: "#fff" } } as unknown as Campaign} choose={choose} />)
    fireEvent.click(screen.getByText("Lia"))
    expect(choose).toHaveBeenCalledWith({ kind: "character", name: "Lia", characterId: "h" })
    fireEvent.click(screen.getByText("NPCs e monstros"))
    fireEvent.click(screen.getByText("Orc #3"))
    expect(choose).toHaveBeenCalledWith({ kind: "npc", name: "Orc #3", npcId: "n" })
})
it("permite localizar token oculto e bloqueado", () => {
    const select = vi.fn()
    render(<TokenLayers owner items={[{ ...t, locked: true }]} select={select} />)
    fireEvent.click(screen.getByRole("button", { name: /Oculto.*Oculto.*Bloqueado/ }))
    expect(select).toHaveBeenCalledWith("a")
})
it.each([
    [100, 300, 240, 720],
    [300, 100, 360, 120],
])("mantém a imagem inteira %i × %i até o recorte", (w, h, width, height) => {
    render(
        <TokenFramingEditor
            item={{ ...t, circle: true, size: { width: 2, height: 1 }, framing: { scale: 2, offsetX: 0.25, offsetY: 0.5 } }}
            save={vi.fn()}
        />,
    )
    const img = screen.getByAltText(t.name)
    Object.defineProperties(img, { naturalWidth: { value: w }, naturalHeight: { value: h } })
    fireEvent.load(img)
    expect(img.style.width).toBe(`${width}px`)
    expect(img.style.height).toBe(`${height}px`)
    expect(img.style.left).toBe(`${90 - width / 2}px`)
    expect(img.style.top).toBe(`${60 - height / 2}px`)
})
it("salva o recorte separado da imagem e restaura os valores", () => {
    const save = vi.fn()
    render(<TokenFramingEditor item={t} save={save} />)
    for (let n = 0; n < 2; n++) fireEvent.keyDown(screen.getByRole("slider"), { key: "PageUp" })
    fireEvent.click(screen.getByText("Salvar enquadramento"))
    expect(save).toHaveBeenCalledWith({ ...t.framing, scale: 2 })
    expect(t.framing.scale).toBe(1)
    fireEvent.click(screen.getByText("Restaurar enquadramento"))
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "1")
})
