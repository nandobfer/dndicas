/** @vitest-environment happy-dom */
import { expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { TokenInspector } from "@/features/campaigns/components/tokens/TokenInspector"
import { newToken, type View } from "@/features/campaigns/tokens/schema"
const token = { ...newToken({ kind: "pseudo", name: "Lobo" }, "a", 1, { x: 35, y: 35 }, 1), color: "#ffffff", canMove: true, canFrame: false }
const image = (id: string, extra: Partial<View> = {}): View => ({
    ...newToken({ kind: "image", assetId: "f".repeat(24), name: id }, id, 1, { x: 0, y: 0 }, 1),
    color: "#ffffff",
    canMove: true,
    canFrame: true,
    image: "/selo",
    ...extra,
})
function open(items: View[], owner = true) {
    const commit = vi.fn(),
        remove = vi.fn()
    render(<TokenInspector items={items} owner={owner} commit={commit} remove={remove} />)
    return { commit, remove }
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
const flip = (name: string) => fireEvent.click(screen.getByRole("switch", { name }))

it("aplica rotação e tamanho livres digitados, sem encaixe na grade nem passos de 15°", () => {
    const { commit } = open([token])
    fireEvent.change(screen.getByLabelText("Rotação"), { target: { value: "37" } })
    fireEvent.change(screen.getByLabelText("Largura"), { target: { value: "1.3" } })
    click("Aplicar")
    expect(commit).toHaveBeenCalledExactlyOnceWith({
        action: "edit",
        targets: [{ id: "a", revision: 1 }],
        patch: { rotation: 37, size: { width: 1.3, height: 1 } },
    })
})
it("grava todos os grupos num único comando, só com o que mudou", () => {
    const t = image("a")
    const { commit } = open([t])
    expect(screen.getByRole("button", { name: "Aplicar" })).toBeDisabled()
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Selo real" } })
    fireEvent.change(screen.getByLabelText("Anel"), { target: { value: "4" } })
    fireEvent.click(screen.getByRole("radio", { name: "Mestre" }))
    flip("Espelhar")
    flip("Oculto dos jogadores")
    flip("Bloqueado")
    flip("Bloqueado")
    click("Tocha")
    click("Aplicar")
    expect(commit).toHaveBeenCalledOnce()
    expect(commit.mock.calls[0][0].patch).toEqual({
        name: "Selo real",
        ring: 4,
        layer: "master",
        flipX: !t.flipX,
        hidden: !t.hidden,
        light: expect.objectContaining({ enabled: true, bright: 6 }),
    })
})
it("segura as ações imediatas com alterações pendentes, explica o motivo e as libera ao descartar", () => {
    const { commit, remove } = open([image("a")])
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Outro" } })
    for (const name of ["Duplicar", "Avançar", "Salvar enquadramento"]) expect(screen.getByRole("button", { name })).toBeDisabled()
    expect(screen.getAllByText(/Aplique ou descarte/).length).toBeGreaterThan(0)
    click("Remover")
    expect(remove).toHaveBeenCalledOnce()
    click("Descartar")
    expect(screen.getByLabelText("Nome")).toHaveProperty("value", "a")
    expect(screen.queryByText(/Aplique ou descarte/)).toBeNull()
    click("Avançar")
    expect(commit).toHaveBeenCalledExactlyOnceWith({ action: "order", target: { id: "a", revision: 1 }, direction: "up" })
})
it("na seleção múltipla oferece só o que vale para todos e avisa valores diferentes", () => {
    const { commit } = open([image("a", { locked: true }), image("b", { locked: false })])
    for (const label of ["Nome", "Largura", "Anel"]) expect(screen.queryByLabelText(label)).toBeNull()
    for (const name of ["Luz", "Visão"]) expect(screen.queryByRole("heading", { name })).toBeNull()
    expect(screen.queryByRole("button", { name: "Avançar" })).toBeNull()
    expect(screen.getByRole("switch", { name: "Bloqueado" })).toHaveAccessibleDescription("Valores diferentes na seleção.")
    flip("Bloqueado")
    click("Aplicar")
    expect(commit).toHaveBeenCalledExactlyOnceWith({
        action: "edit",
        targets: [
            { id: "a", revision: 1 },
            { id: "b", revision: 1 },
        ],
        patch: { locked: true },
    })
})
it("o jogador vê apenas o enquadramento", () => {
    const { commit } = open([image("a")], false)
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(["Imagem"])
    for (const name of ["Aplicar", "Remover", "Duplicar"]) expect(screen.queryByRole("button", { name })).toBeNull()
    click("Salvar enquadramento")
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({ action: "frame" }))
})
