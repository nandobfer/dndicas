/** @vitest-environment happy-dom */
import { it, expect, vi, afterEach } from "vitest"
import { render, fireEvent, screen } from "@testing-library/react"
import { TokenInspector } from "@/features/campaigns/components/tokens/TokenInspector"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"
import type { Graph } from "@/features/campaigns/barriers/schema"
import { newToken, type View } from "@/features/campaigns/tokens/schema"
import { presets, sightPresets } from "@/features/campaigns/vision/presets"
import { light, sight, normal } from "@/features/campaigns/vision/schema"

const member = "a".repeat(24)
const view = (origin: Parameters<typeof newToken>[0], extra: Partial<View> = {}): View => ({
    ...newToken(origin, "1", 1, { x: 1, y: 1 }, 0),
    canFrame: false,
    canMove: true,
    color: "#ffffff",
    ...extra,
})
const npc = (extra?: Partial<View>) => view({ kind: "npc", npcId: "n", name: "Goblin" }, extra)
function open(item: View, props: Partial<Pick<Parameters<typeof TokenInspector>[0], "unit" | "responsible" | "preview">> = {}) {
    const commit = vi.fn()
    render(<TokenInspector items={[item]} owner commit={commit} remove={vi.fn()} {...props} />)
    return { commit, patch: () => commit.mock.calls.at(-1)![0].patch }
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
const flip = (name: string) => fireEvent.click(screen.getByRole("switch", { name }))
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

it("mantém ajustes locais até aplicar e não concede visão ao criar uma luz", () => {
    const { commit, patch } = open(view({ kind: "pseudo", name: "Brasa" }), { unit: "ft" })
    expect(screen.queryByRole("heading", { name: "Visão" })).toBeNull()
    click("Lanterna direcionada")
    expect(commit).not.toHaveBeenCalled()
    click("Aplicar")
    expect(patch()).toEqual({ light: expect.objectContaining({ angle: 60, bright: 60, enabled: true }) })
})
it("separa luz e visão e esconde os ajustes finos com o recurso desligado", () => {
    open(npc())
    expect(screen.getByRole("heading", { name: "Luz" })).toBeTruthy()
    expect(screen.getByRole("heading", { name: "Visão" })).toBeTruthy()
    for (const label of ["Luz plena", "Alcance", "Intensidade"]) expect(screen.queryByLabelText(label)).toBeNull()
    flip("Emitir luz")
    expect(screen.getByLabelText("Luz plena")).toHaveAccessibleDescription("m")
    expect(screen.getByLabelText("Abertura da luz")).toHaveAccessibleDescription("graus")
    expect(screen.queryByLabelText("Alcance")).toBeNull()
    flip("Visão habilitada")
    expect(screen.getByLabelText("Alcance")).toHaveAccessibleDescription("m")
})
it("o predefinido de visão liga e preenche os alcances sem mexer em autorização nem compartilhamento", () => {
    const { patch } = open(npc({ responsible: member, sight: { ...normal, enabled: false, shared: false, member } }), {
        unit: "ft",
        responsible: "Lia",
    })
    click("Visão no escuro ampliada")
    expect(screen.getByLabelText("No escuro")).toHaveProperty("value", "120")
    click("Aplicar")
    expect(patch()).toEqual({ sight: { ...normal, enabled: true, shared: false, member, range: 120, dark: 120 } })
})
it("todos os predefinidos são aceitos pelo servidor nas duas unidades", () => {
    for (const unit of ["m", "ft"] as const) {
        for (const l of Object.values(presets(unit))) expect(light.safeParse(l).success).toBe(true)
        for (const s of Object.values(sightPresets(unit))) {
            expect(sight.safeParse({ ...normal, ...s }).success).toBe(true)
            expect(s.dark).toBeLessThanOrEqual(s.range)
        }
    }
})
it("explica o campo inválido, bloqueia Aplicar e não deixa erro escondido ao desligar", () => {
    const { commit, patch } = open(npc())
    flip("Emitir luz")
    type("Luz plena", "-1")
    expect(screen.getByLabelText("Luz plena")).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByRole("button", { name: "Aplicar" })).toBeDisabled()
    type("Luz plena", "0")
    type("Penumbra (além da plena)", "0")
    expect(screen.getByText("Informe luz plena ou penumbra maior que zero.")).toBeTruthy()
    type("Luz plena", "")
    expect(screen.getByText("Informe um número.")).toBeTruthy()
    flip("Emitir luz")
    type("Nome", "Goblin chefe")
    click("Aplicar")
    expect(commit).toHaveBeenCalledOnce()
    expect(patch()).toEqual({ name: "Goblin chefe" })
})
it("descarta a autorização de quem não controla mais o NPC ao salvar a visão", () => {
    const { patch } = open(npc({ responsible: "b".repeat(24), sight: { ...normal, member } }), { responsible: "Rui" })
    expect(screen.getByRole("switch", { name: "Autorizar visão de Rui" })).not.toBeChecked()
    flip("Suspender visão")
    click("Aplicar")
    expect(patch().sight.member).toBeUndefined()
    expect(patch().sight.suspended).toBe(true)
})
afterEach(() => vi.unstubAllGlobals())
it("o contorno no mapa segue a rotação e a direção ainda não aplicadas", () => {
    let points: { x: number; y: number }[] = []
    vi.stubGlobal(
        "Path2D",
        class {
            constructor() {
                points = []
            }
            lineTo(x: number, y: number) {
                points.push({ x, y })
            }
            closePath() {}
        },
    )
    const control = { register: vi.fn(() => vi.fn()) } as unknown as Control
    const graph = { vertices: [], walls: [], doors: [], enabled: true } as unknown as Graph
    const { patch } = open(view({ kind: "pseudo", name: "Lanterna" }, { position: { x: 0, y: 0 } }), {
        preview: { control, graph, scale: 1 },
    })
    /** Direção central do feixe desenhado, em graus. */
    const beam = () => {
        const sum = points.reduce((a, p) => ({ x: a.x + p.x, y: a.y + p.y }), { x: 0, y: 0 })
        return Math.round((Math.atan2(sum.y, sum.x) * 180) / Math.PI)
    }
    click("Lanterna direcionada")
    expect(beam()).toBe(0)
    type("Rotação", "90")
    expect(beam()).toBe(90)
    type("Direção da luz", "30")
    expect(beam()).toBe(120)
    type("Rotação", "")
    expect(beam()).toBe(30)
    type("Rotação", "90")
    click("Aplicar")
    expect(patch()).toMatchObject({ rotation: 90, light: { direction: 30 } })
})
it("mantém a aparência do erro e o rótulo sem clique da janela do token", () => {
    open(npc())
    const hidden = screen.getByRole<HTMLInputElement>("switch", { name: "Oculto dos jogadores" }),
        before = hidden.checked
    fireEvent.click(screen.getByText("Oculto dos jogadores"))
    expect(hidden.checked).toBe(before)
    flip("Emitir luz")
    type("Luz plena", "")
    expect(screen.getByLabelText("Luz plena")).toHaveClass("border-destructive")
    expect(screen.getByText("Informe um número.")).toHaveClass("text-destructive")
})
