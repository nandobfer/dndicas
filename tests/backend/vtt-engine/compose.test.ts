import { describe, expect, it } from "vitest"
import { classicCore } from "@/features/campaigns/engine/classic"
import type { ComposeRect, ComposeView } from "@/features/vtt-engine/contracts"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { checkCompose, composes } from "./compose-vectors"
import { fakeExports } from "./fake-wasm"

const result = expect.objectContaining({ reason: "result" })
const view: ComposeView = { width: 40, height: 30, x: 0, y: 0, zoom: 1, density: 1 }
/** Quantas vezes cada pixel é refeito. */
function cover({ width, height }: ComposeView, rects: readonly ComposeRect[]) {
    const grid = new Uint8Array(width * height)
    for (const [x, y, w, h] of rects) for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) grid[row * width + col]++
    return grid
}

describe("planejador da composição", () => {
    it("o TypeScript responde exatamente o que está nos vetores", () => checkCompose(classicCore))
    it("refaz uma vez só cada pixel descoberto ou alterado, e nenhum fica de fora", () => {
        for (const { name, now, dirty, plan } of composes) {
            const drawn = cover(now, plan.rects)
            expect(drawn.some((times) => times > 1), name).toBe(false)
            for (let y = 0; y < now.height; y++)
                for (let x = 0; x < now.width; x++) {
                    const exposed = x - plan.dx < 0 || y - plan.dy < 0 || x - plan.dx >= now.width || y - plan.dy >= now.height,
                        changed = dirty.some(([a, b, w, h]) => w > 0 && h > 0 && x + 1 > a && x < a + w && y + 1 > b && y < b + h)
                    if ((exposed || changed) && !drawn[y * now.width + x]) throw new Error(`${name}: ${x},${y} ficou de fora`)
                }
        }
    })
    it("recusa vista e região inválidas", () => {
        for (const bad of [{ width: 0 }, { height: 1.5 }, { width: 40000 }, { zoom: 0 }, { density: NaN }, { x: Infinity }]) {
            expect(() => classicCore.compose.plan(null, { ...view, ...bad }, [])).toThrow(result)
            expect(() => classicCore.compose.plan({ ...view, ...bad }, view, [])).toThrow(result)
        }
        for (const bad of [[NaN, 0, 1, 1], [0, 0, -1, 1]] as const) expect(() => classicCore.compose.plan(view, view, [bad])).toThrow(result)
        expect(() => classicCore.compose.plan(view, view, Array.from({ length: 129 }, () => [0, 0, 1, 1] as const))).toThrow(result)
    })
})

describe("adaptador da composição", () => {
    /** Um binário que passa na conferência de carga e depois responde isto. */
    const answering = (values: number[]) => {
        let after = false
        const base = fakeExports() as unknown as Record<string, (n: number) => number> & { memory: WebAssembly.Memory }
        const core = createWasmCore({
            ...base,
            meridiano_compose_plan: (count: number) => {
                if (!after) return base.meridiano_compose_plan(count)
                new Float64Array(base.memory.buffer, 1024, 1024).set(values)
                return 1
            },
        } as unknown as WebAssembly.Exports)
        after = true
        return core.compose
    }
    it("entrega o mesmo que a referência", () => checkCompose(createWasmCore(fakeExports())))
    it("recusa resposta fora do Canvas, incompleta ou de um deslocamento que a câmera não fez", () => {
        const moved = { ...view, x: 10 }
        const good = [0, 10, 0, 1, 0, 0, 10, 30]
        expect(answering(good).plan(view, moved, [])).toEqual({ full: false, dx: 10, dy: 0, rects: [[0, 0, 10, 30]] })
        const wrong: Record<string, number[]> = {
            "fora do Canvas": [0, 10, 0, 1, 35, 0, 10, 30],
            "canto negativo": [0, 10, 0, 1, -1, 0, 10, 30],
            "não finito": [0, 10, 0, 1, NaN, 0, 10, 30],
            "fração de pixel": [0, 10, 0, 1, 0.5, 0, 10, 30],
            "faixa descoberta de menos": [0, 10, 0, 1, 0, 0, 5, 30],
            "nenhuma faixa": [0, 10, 0, 0],
            "outro deslocamento": [0, 9, 0, 1, 0, 0, 10, 30],
            "retângulos demais": [0, 10, 0, 65, 0, 0, 10, 30],
            "completo pela metade": [1, 0, 0, 1, 0, 0, 10, 30],
            "sinal desconhecido": [2, 10, 0, 1, 0, 0, 10, 30],
        }
        for (const [name, values] of Object.entries(wrong)) expect(() => answering(values).plan(view, moved, []), name).toThrow(result)
        // Sem quadro anterior, ou com outra escala, não há o que aproveitar.
        for (const before of [null, { ...view, zoom: 2 }, { ...view, density: 2 }, { ...view, width: 41 }]) expect(() => answering(good).plan(before, moved, [])).toThrow(result)
    })
    it("recusa o plano que não refaz o que foi descoberto ou alterado, ou que refaz algo duas vezes", () => {
        const right = { ...view, x: 10 },
            down = { ...view, x: 10, y: 5 },
            dirty: ComposeRect[] = [[20.5, 10, 4, 4]]
        const cases: [string, ComposeView, ComposeRect[], number[]][] = [
            ["faixa do lado errado, com a área certa", right, [], [0, 10, 0, 1, 30, 0, 10, 30]],
            ["parado, com algo alterado e nenhuma região", view, dirty, [0, 0, 0, 0]],
            ["alteração coberta pela metade", view, dirty, [0, 0, 0, 1, 21, 10, 4, 4]],
            ["alteração esquecida ao andar", right, dirty, [0, 10, 0, 1, 0, 0, 10, 30]],
            ["só uma das duas faixas, com área de sobra", down, [], [0, 10, 5, 2, 0, 0, 10, 30, 10, 10, 30, 5]],
            ["regiões sobrepostas longe do que mudou", view, [], [0, 0, 0, 2, 5, 5, 4, 4, 6, 6, 4, 4]],
            ["faixas sobrepostas no canto", down, [], [0, 10, 5, 2, 0, 0, 10, 30, 0, 0, 40, 5]],
        ]
        for (const [name, now, changed, values] of cases) expect(() => answering(values).plan(view, now, changed), name).toThrow(result)
        expect(answering([0, 0, 0, 1, 20, 10, 5, 4]).plan(view, view, dirty).rects).toEqual([[20, 10, 5, 4]])
        // Fora do Canvas, não há o que refazer.
        expect(answering([0, 0, 0, 0]).plan(view, view, [[50, 0, 5, 5], [3, 3, 0, 5]]).rects).toEqual([])
    })
    it("recusa entrada que o binário não aceita", () => {
        const { compose } = createWasmCore(fakeExports({ meridiano_compose_plan: () => 0 }))
        expect(() => compose.plan(view, view, [])).toThrow(result)
        expect(() => compose.plan(view, view, Array.from({ length: 129 }, () => [0, 0, 1, 1] as const))).toThrow(result)
    })
    it("binário anterior, sem composição, continua servindo ao resto; plano errado reprova no teste curto", () => {
        const old = createWasmCore(fakeExports({ meridiano_capability: (code: number) => Number(code < 8), meridiano_compose_plan: undefined }))
        expect([old.problem("fog"), old.problem("compose")]).toEqual([null, "capability"])
        const wrong = createWasmCore(fakeExports({ meridiano_compose_plan: () => 0 }))
        expect([wrong.problem("compose"), wrong.problem("fog")]).toEqual(["artifact", null])
    })
})
