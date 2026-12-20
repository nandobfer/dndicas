/** @vitest-environment happy-dom */
import { it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup } from "@testing-library/react"
import type { ReactNode } from "react"
import BattlemapWindow from "@/features/campaigns/components/battlemaps/BattlemapWindow"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { emptyGraph } from "@/features/campaigns/barriers/schema"
import type { Campaign } from "@/features/campaigns/types"
import type { Draft } from "@/features/campaigns/battlemaps/schema"
const m = vi.hoisted(() => ({
    draft: undefined as Draft | undefined,
    forbidden: false,
    busy: false,
    list: [],
    target: "",
    scenes: [],
    run: vi.fn(),
    edit: vi.fn(),
    capacity: { plan: { remaining: 1, available: true } },
}))
vi.mock("@/features/campaigns/hooks/useCampaignBattlemaps", () => ({ useCampaignBattlemaps: () => m }))
vi.mock("@/components/ui/glass-window", () => ({
    GlassWindow: ({ children, onMinimize }: { children: ReactNode; onMinimize: () => void }) => (
        <>
            <button onClick={onMinimize}>Minimizar</button>
            {children}
        </>
    ),
}))
vi.mock("@/features/campaigns/components/maps/SceneViewport", () => ({
    SceneViewport: ({ map }: { map: { image: string } }) => <span>{map.image}</span>,
}))
const settings = { name: "Cripta", description: "Três câmaras", style: "", rows: 30, columns: 40, unit: "m" as const, distance: 1.5 }
const view = () => <BattlemapWindow campaign={{ id: "c" } as Campaign} close={vi.fn()} />
const click = (label: string) => fireEvent.click(screen.getByText(label))
beforeEach(() => {
    vi.clearAllMocks()
    m.forbidden = false
    m.capacity.plan.remaining = 1
    m.draft = {
        id: "a",
        revision: 2,
        settings,
        upload: false,
        width: 2800,
        height: 2100,
        grid: initialGrid,
        current: {
            graph: emptyGraph(),
            checked: true,
            asset: "art",
            resolved: [],
            rejected: [],
            lights: [],
            issues: [{ a: { x: 100, y: 100 }, b: { x: 100, y: 400 }, message: "Nova parede", doors: [], key: "x" }],
        },
    }
})
afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})
it("retém descrição ao minimizar e envia o padrão de 40 por 30", () => {
    m.draft = undefined
    render(view())
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: settings.name } })
    fireEvent.change(screen.getByLabelText("Descrição"), { target: { value: settings.description } })
    click("Minimizar")
    fireEvent.click(screen.getByText(/Restaurar/))
    click("Criar preparação")
    expect(m.run).toHaveBeenCalledWith("create", settings)
})
it("aprova somente depois de guardar a correção; desfaz e refaz localmente", () => {
    render(view())
    expect(screen.getByText("Aprovar revisão")).toBeDisabled()
    click("Aceitar sugestão")
    click("Desfazer")
    expect(screen.getByText(/Nova parede/)).toBeTruthy()
    click("Refazer")
    click("Guardar ajustes")
    expect(m.edit.mock.calls[0][1].graph.walls).toHaveLength(1)
    expect(m.edit.mock.calls[0][1].resolved).toEqual(["x"])
    expect(m.draft?.current.graph.walls).toHaveLength(0)
})
it("testa passagem localmente e remove interface ao revogar", () => {
    const ui = render(view())
    click("Só imagem")
    click("Ver sobreposição")
    click("Testar passagem")
    expect(screen.getByText("Reposicionar")).toBeTruthy()
    expect(m.run).not.toHaveBeenCalled()
    m.forbidden = true
    ui.rerender(view())
    expect(screen.queryByText(/Cripta/)).toBeNull()
    expect(screen.getByText(/Acesso à preparação/)).toBeTruthy()
})
it("bloqueia geração sem saldo e exige confirmação da aplicação", () => {
    m.capacity.plan.remaining = 0
    const d = m.draft!
    d.saved = 2
    d.accepted = d.current
    render(view())
    click("1. Descrição")
    expect(screen.getByText("Gerar planta")).toBeDisabled()
    const confirm = vi.fn().mockReturnValue(false)
    vi.stubGlobal("confirm", confirm)
    click("Aplicar à cena")
    click("Confirmar aplicação privada")
    expect(m.run).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    click("Confirmar aplicação privada")
    expect(m.run).toHaveBeenCalledWith("apply", expect.objectContaining({ replace: false }))
})
