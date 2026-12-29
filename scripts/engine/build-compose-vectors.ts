import { writeFileSync } from "node:fs"
import type { ComposeRect, ComposeView } from "../../src/features/vtt-engine/contracts"
import { classicCompose } from "../../src/features/campaigns/engine/classic-compose"

/** Congela em `tests/fixtures/vtt-engine/compose.json` o que o planejador em TypeScript responde. Um valor existente que mude é regressão. */
let seed = 11
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const view = (patch: Partial<ComposeView> = {}): ComposeView => ({ width: 400, height: 300, x: 12.25, y: -40, zoom: 1.5, density: 1, ...patch })
const cases: [string, ComposeView | null, ComposeView, ComposeRect[]][] = [
    ["primeiro quadro", null, view(), []],
    ["nada mudou", view(), view(), []],
    ["para a direita", view(), view({ x: 22.25 }), []],
    ["para a esquerda", view(), view({ x: 2.25 }), []],
    ["para baixo", view(), view({ y: -25 }), []],
    ["para cima", view(), view({ y: -55 }), []],
    ["na diagonal", view(), view({ x: 19.25, y: -49 }), []],
    ["na outra diagonal", view(), view({ x: 5.25, y: -31 }), [[0, 0, 30, 30]]],
    ["fração de pixel", view(), view({ x: 12.75 }), []],
    ["fração que a densidade completa", view({ density: 2 }), view({ density: 2, x: 12.75 }), []],
    ["densidade fracionária", view({ density: 1.25 }), view({ density: 1.25, x: 16.25 }), []],
    ["densidade fracionária sem pixel inteiro", view({ density: 1.25 }), view({ density: 1.25, x: 13.25 }), []],
    ["erro de soma da câmera", view({ x: 0.1 + 0.2 }), view({ x: 10.3 }), []],
    ["maior que a tela", view(), view({ x: 412.25 }), []],
    ["quase a tela inteira", view(), view({ x: 402.25 }), []],
    ["zoom", view(), view({ zoom: 1.6 }), []],
    ["resolução", view(), view({ density: 2, width: 800, height: 600 }), []],
    ["tamanho", view(), view({ width: 401 }), []],
    ["região parada", view(), view(), [[10.2, 20.7, 30.1, 9.9]]],
    ["regiões fora da tela e vazias", view(), view(), [[-50, 10, 20, 20], [400, 0, 10, 10], [5, 5, 0, 0], [20, 310, 9, 9]]],
    ["região que sai pela borda", view(), view(), [[-10, -10, 40, 30], [380, 290, 60, 60]]],
    ["regiões sobrepostas", view(), view(), [[10, 10, 50, 50], [30, 30, 50, 50], [20, 0, 10, 200]]],
    ["região contida e repetida", view(), view(), [[10, 10, 90, 90], [20, 20, 5, 5], [10, 10, 90, 90]]],
    ["região que envolve outra", view(), view(), [[50, 50, 20, 20], [30, 30, 80, 80]]],
    ["câmera e regiões", view(), view({ x: 20.25, y: -60 }), [[0, 100, 50, 20], [100, 270, 40, 30], [200, 100, 32, 32]]],
    ["área grande demais", view(), view(), [[0, 0, 400, 230]]],
    ["pedaços demais", view(), view(), Array.from({ length: 70 }, (_, i): ComposeRect => [(i % 20) * 20, Math.floor(i / 20) * 20, 8, 8])],
    ...Array.from({ length: 24 }, (_, i): (typeof cases)[number] => [
        `sorteio ${i + 1}`,
        view(),
        view({ x: 12.25 + Math.floor(random() * 81 - 40), y: -40 + Math.floor(random() * 81 - 40) }),
        Array.from({ length: 1 + Math.floor(random() * 9) }, (): ComposeRect => [random() * 440 - 30, random() * 340 - 30, random() * 70, random() * 60]),
    ]),
]
const list = cases.map(([name, before, now, dirty]) => ({ name, before, now, dirty, plan: classicCompose.plan(before, now, dirty) }))
writeFileSync("tests/fixtures/vtt-engine/compose.json", `[\n${list.map((c) => JSON.stringify(c)).join(",\n")}\n]\n`)
console.log(`${list.length} casos`)
