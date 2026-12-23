/** @vitest-environment happy-dom */
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { VisionTools } from "@/features/campaigns/components/vision/VisionTools"
import { DrawingOptions } from "@/features/campaigns/components/tools/DrawingOptions"
import { MeasurementOptions } from "@/features/campaigns/components/tools/MeasurementOptions"
import { initialOptions } from "@/features/campaigns/tools/measurements"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { Board } from "@/features/campaigns/tokens/schema"
import type { Campaign } from "@/features/campaigns/types"
import type { Ambient } from "@/features/campaigns/vision/schema"

const ambient: Ambient = { level: "bright", shared: false, color: "#ffffff", intensity: 1 }
const campaign = {
    members: [
        { id: "a", role: "player", name: "Ana" },
        { id: "m", role: "owner", name: "Mestre" },
    ],
} as unknown as Campaign
const goblin = { id: "g", kind: "npc", name: "Goblin" }
function lighting() {
    const host = document.body.appendChild(document.createElement("div"))
    const save = vi.fn(async (_: Ambient) => {}),
        observe = vi.fn(),
        inspect = vi.fn(),
        add = vi.fn(),
        show = vi.fn()
    const ui = (value: Ambient) => (
        <VisionTools
            {...{ campaign, host, save, observe, inspect, add, show }}
            open
            board={{ items: [goblin], vision: { ambient: value, missing: ["a"] } } as unknown as Board}
        />
    )
    const { rerender } = render(ui(ambient))
    const panel = within(host)
    return { panel, save, observe, inspect, show, update: (value: Partial<Ambient>) => rerender(ui({ ...ambient, ...value })) }
}
it("a iluminação aplica só o que foi mexido sobre o estado mais recente e continua aberta", async () => {
    const { panel, save, show, update } = lighting()
    const apply = panel.getByRole("button", { name: "Aplicar" })
    expect(apply).toBeDisabled()
    fireEvent.click(panel.getByRole("switch", { name: "Visão compartilhada" }))
    expect(save).not.toHaveBeenCalled()
    update({ level: "dark" })
    await act(async () => fireEvent.click(apply))
    expect(save).toHaveBeenCalledExactlyOnceWith({ ...ambient, level: "dark", shared: true })
    expect(show).not.toHaveBeenCalled()
    expect(apply).toBeDisabled()
})
it("a iluminação mantém o rascunho e explica quando aplicar falha", async () => {
    const { panel, save } = lighting()
    save.mockRejectedValueOnce(new Error())
    fireEvent.click(panel.getByRole("switch", { name: "Névoa manual" }))
    await act(async () => fireEvent.click(panel.getByRole("button", { name: "Aplicar" })))
    expect(panel.getByRole("status").textContent).toContain("Não foi possível aplicar")
    expect(panel.getByRole("switch", { name: "Névoa manual" })).toBeChecked()
    fireEvent.click(panel.getByRole("button", { name: "Descartar" }))
    expect(panel.getByRole("switch", { name: "Névoa manual" })).not.toBeChecked()
})
it("com rascunho pendente, as ações que saem do painel ficam bloqueadas com o motivo", () => {
    const { panel, observe, inspect, show } = lighting()
    expect(panel.getByText("Ana está sem visão.")).toBeTruthy()
    const see = panel.getByRole("button", { name: "Ver como Ana" }),
        source = panel.getByRole("button", { name: /Goblin/ })
    fireEvent.click(panel.getByRole("switch", { name: "Visão compartilhada" }))
    for (const button of [see, source, panel.getByRole("button", { name: "Adicionar luz invisível" })]) expect(button).toBeDisabled()
    expect(panel.getAllByText("Aplique ou descarte as alterações antes de usar.")).toHaveLength(2)
    fireEvent.click(panel.getByRole("button", { name: "Descartar" }))
    fireEvent.click(see)
    expect(observe).toHaveBeenCalledWith("a")
    expect(show).toHaveBeenCalledWith(false)
    fireEvent.click(source)
    expect(inspect).toHaveBeenCalledWith("g")
})
it("a medição mostra só as dimensões do modo e valida a largura", () => {
    const onChange = vi.fn()
    const ui = (mode: "ruler" | "beam") => (
        <MeasurementOptions options={{ ...initialOptions, mode }} grid={{ ...initialGrid, unit: "m" }} onChange={onChange} />
    )
    const { rerender } = render(ui("ruler"))
    expect(screen.queryByLabelText("Largura")).toBeNull()
    rerender(ui("beam"))
    const width = screen.getByLabelText("Largura")
    fireEvent.change(width, { target: { value: "0" } })
    fireEvent.blur(width)
    expect(width).toHaveAttribute("aria-invalid", "true")
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "2 m" }))
    expect(onChange).toHaveBeenCalledWith({ width: 2 })
})
it("o que a pessoa desfez sai do rascunho e acompanha a mudança feita em outra aba", async () => {
    const { panel, save, update } = lighting()
    const shared = panel.getByRole("switch", { name: "Visão compartilhada" })
    fireEvent.click(shared)
    fireEvent.click(shared)
    update({ shared: true })
    expect(shared).toBeChecked()
    fireEvent.click(panel.getByRole("switch", { name: "Névoa manual" }))
    await act(async () => fireEvent.click(panel.getByRole("button", { name: "Aplicar" })))
    expect(save).toHaveBeenCalledExactlyOnceWith({ ...ambient, shared: true, manualFog: true })
})
it.each(["antes", "depois"])("aplicar recusado mantém o que foi mexido na espera, com a mudança da outra aba chegando %s da recusa", async (order) => {
    const { panel, save, update } = lighting()
    let refuse = (_: Error) => {}
    save.mockImplementationOnce(() => new Promise<void>((_, reject) => (refuse = reject)))
    const shared = panel.getByRole("switch", { name: "Visão compartilhada" }),
        apply = panel.getByRole("button", { name: "Aplicar" })
    fireEvent.click(shared)
    fireEvent.click(apply)
    expect(save).toHaveBeenCalledExactlyOnceWith({ ...ambient, shared: true })
    fireEvent.click(shared)
    if (order === "antes") update({ shared: true })
    await act(async () => refuse(new Error()))
    if (order === "depois") update({ shared: true })
    expect(shared).not.toBeChecked()
    expect(apply).toBeEnabled()
    await act(async () => fireEvent.click(apply))
    expect(save).toHaveBeenLastCalledWith({ ...ambient, shared: false })
})
it.each([0, 1])("depois da recusa, editar outro campo não perde o que foi mexido na espera (novas recusas antes da atualização: %i)", async (refusals) => {
    const { panel, save, update } = lighting()
    let refuse = (_: Error) => {}
    save.mockImplementationOnce(() => new Promise<void>((_, reject) => (refuse = reject)))
    const shared = panel.getByRole("switch", { name: "Visão compartilhada" }),
        apply = panel.getByRole("button", { name: "Aplicar" })
    fireEvent.click(shared)
    fireEvent.click(apply)
    fireEvent.click(shared)
    await act(async () => refuse(new Error()))
    fireEvent.click(panel.getByRole("switch", { name: "Névoa manual" }))
    for (let i = 0; i < refusals; i++) {
        save.mockRejectedValueOnce(new Error())
        await act(async () => fireEvent.click(apply))
    }
    update({ shared: true })
    expect(shared).not.toBeChecked()
    await act(async () => fireEvent.click(apply))
    expect(save).toHaveBeenLastCalledWith({ ...ambient, shared: false, manualFog: true })
})
it("aplicar recusado porque a outra aba já fez a mesma mudança não deixa rascunho", async () => {
    const { panel, save, update } = lighting()
    let refuse = (_: Error) => {}
    save.mockImplementationOnce(() => new Promise<void>((_, reject) => (refuse = reject)))
    const shared = panel.getByRole("switch", { name: "Visão compartilhada" })
    fireEvent.click(shared)
    fireEvent.click(panel.getByRole("button", { name: "Aplicar" }))
    update({ shared: true })
    await act(async () => refuse(new Error()))
    expect(panel.getByRole("button", { name: "Aplicar" })).toBeDisabled()
    update({ shared: false })
    expect(shared).not.toBeChecked()
})
it("espessura e opacidade aceitam valores exatos entre os passos do controle", () => {
    const onChange = vi.fn()
    render(<DrawingOptions mode="draw" drawKind="line" style={{ color: "#ffffff", stroke: 4, opacity: 1, fill: false, font: 16, rotation: 0 }} onKind={vi.fn()} onChange={onChange} />)
    const set = (name: string, value: string) => {
        const field = screen.getByRole("spinbutton", { name })
        fireEvent.change(field, { target: { value } })
        fireEvent.blur(field)
        return field
    }
    set("Espessura do traço: valor exato", "2.5")
    expect(onChange).toHaveBeenLastCalledWith({ stroke: 2.5 })
    set("Opacidade do desenho: valor exato", "33")
    expect(onChange).toHaveBeenLastCalledWith({ opacity: 0.33 })
    onChange.mockClear()
    expect(set("Opacidade do desenho: valor exato", "5")).toHaveAttribute("aria-invalid", "true")
    expect(onChange).not.toHaveBeenCalled()
})
