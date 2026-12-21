/** @vitest-environment happy-dom */
import { expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { TokenInspector } from "@/features/campaigns/components/tokens/TokenInspector"
import { newToken } from "@/features/campaigns/tokens/schema"
vi.mock("@/features/campaigns/components/vision/TokenLightSettings", () => ({ TokenLightSettings: () => null }))
vi.mock("@/features/campaigns/components/tokens/TokenFramingEditor", () => ({ TokenFramingEditor: () => null }))
const token = { ...newToken({ kind: "pseudo", name: "Lobo" }, "a", 1, { x: 35, y: 35 }, 1), color: "#ffffff", canMove: true, canFrame: false }
it("aplica rotação e tamanho livres digitados, sem encaixe na grade nem passos de 15°", () => {
    const commit = vi.fn()
    render(<TokenInspector items={[token]} owner commit={commit} remove={vi.fn()} />)
    fireEvent.change(screen.getByLabelText("Rotação °"), { target: { value: "37" } })
    fireEvent.change(screen.getByLabelText("Largura (casas)"), { target: { value: "1.3" } })
    fireEvent.click(screen.getByRole("button", { name: "Aplicar propriedades" }))
    expect(commit).toHaveBeenCalledExactlyOnceWith({
        action: "edit",
        targets: [{ id: "a", revision: 1 }],
        patch: expect.objectContaining({ rotation: 37, size: { width: 1.3, height: 1 } }),
    })
    expect(commit.mock.calls[0][0].patch).not.toHaveProperty("position")
})
