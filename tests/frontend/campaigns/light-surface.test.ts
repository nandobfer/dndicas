/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { lightSurface } from "@/features/campaigns/vision/light-surface"
import type { Rect } from "@/features/campaigns/vision/light-channels"

let created = 0
const frame = { camera: { x: 0, y: 0, zoom: 1 }, view: { width: 1024, height: 1024 } }
beforeEach(() => {
    created = 0
    vi.stubGlobal("ImageData", class {})
    const create = document.createElement.bind(document)
    vi.spyOn(document, "createElement").mockImplementation(((name: string) => {
        if (name === "canvas") created++
        return create(name)
    }) as typeof document.createElement)
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        fillRect() {},
        clearRect() {},
        drawImage() {},
        putImageData() {},
    } as never)
})
afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})
/** Superfície de 1024 × 1024 com duas camadas, em que cada quadro de cálculo custa `cost()` milissegundos. */
function mount(cost: () => number) {
    let now = 0,
        version = 0
    vi.spyOn(performance, "now").mockImplementation(() => now)
    const steps: number[] = []
    const surface = lightSurface({
        width: 1024,
        height: 1024,
        layers: [{ fill: "#000" }, { alpha: true }],
        budget: 1024 * 1024,
        limit: 8,
        single: true,
        key: () => `v${version}`,
        render: ([, , w, h]: Rect, step) => {
            steps.push(step)
            now += cost()
            const data = new Uint8ClampedArray(4)
            return { width: Math.ceil(w / step), height: Math.ceil(h / step), layers: [data, data] }
        },
    })
    return {
        steps,
        /** Quadro com a luz em outra posição. */
        move: () => (version++, surface.update(frame)!),
        rest: () => surface.update(frame)!,
    }
}

it("reduz a resolução no quadro seguinte ao que passou do limite, até o mínimo, e volta ao total ao parar", () => {
    let cost = 20
    const { steps, move, rest } = mount(() => cost)
    for (let i = 0; i < 12; i++) expect(move().pending).toBe(i > 0)
    expect(steps[0]).toBe(1)
    expect(steps[1]).toBe(2)
    expect(steps.every((step, i) => !i || step >= steps[i - 1])).toBe(true)
    expect(Math.max(...steps)).toBe(8)
    cost = 1
    steps.length = 0
    for (let i = 0; i < 40 && rest().pending; i++);
    expect(rest().pending).toBe(false)
    expect(new Set(steps)).toEqual(new Set([1]))
    // Com folga, o próximo movimento já sai na resolução total.
    steps.length = 0
    move()
    expect(steps).toEqual([1])
})

it("calcula o quadro em uma passada, com um só rascunho reutilizado", () => {
    const { steps, move } = mount(() => 20)
    move()
    move()
    const before = created
    for (let i = 0; i < 20; i++) move()
    expect(steps).toHaveLength(22)
    // Duas camadas e um rascunho, sem Canvas novo por bloco ou por quadro.
    expect(before).toBe(3)
    expect(created).toBe(before)
})

it("diz quantos blocos saíram reduzidos e quantos foram refinados com a luz parada", () => {
    const { move, rest } = mount(() => 20)
    expect(move()).toMatchObject({ reduced: 0, refined: 0 })
    expect(move()).toMatchObject({ reduced: 16, refined: 0, pending: true })
    let refined = 0
    for (let i = 0, area = rest(); i < 40; i++, area = rest()) {
        expect(area.reduced).toBe(0)
        refined += area.refined
        if (!area.pending) break
    }
    expect(refined).toBe(16)
    expect(rest()).toMatchObject({ reduced: 0, refined: 0 })
})
