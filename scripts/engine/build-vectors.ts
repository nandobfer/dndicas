import { writeFileSync } from "node:fs"
import { cellAtPoint, gridToWorld, worldToGrid, type Point } from "../../src/features/campaigns/maps/geometry"
import { initialGrid, type Grid } from "../../src/features/campaigns/maps/schema"
import { planRegions } from "../../src/features/campaigns/maps/regions"
import { formatLength, measurePath } from "../../src/features/campaigns/tools/measurements"
import { snapPoint } from "../../src/features/campaigns/tools/snapping"

/**
 * Congela em `tests/fixtures/vtt-engine/geometry.json` o que a implementação TypeScript responde. TypeScript, Rust nativo e WASM são
 * conferidos contra este arquivo e contra `map.json`, das regiões do mapa. Só rode de novo ao acrescentar casos: um valor antigo que
 * mudou é regressão, e não motivo para regravar.
 */
const grid = (patch: Partial<Grid>): Grid => ({ ...initialGrid, ...patch })
const grids: Record<string, Grid> = {
    padrão: grid({}),
    deslocada: grid({ x: 37, y: -49, size: 100, diagonal: "alternating" }),
    fracionária: grid({ x: -12.75, y: 8.125, size: 33.37, distance: 5, unit: "ft", diagonal: "alternating" }),
    rotacionada: grid({ x: 37, y: -49, size: 100, rotation: 32, diagonal: "alternating" }),
    "rotação negativa": grid({ x: 18, y: -10, rotation: -17.35, distance: 5, unit: "ft" }),
    "rotação no limite": grid({ x: 5, y: 5, rotation: 360, diagonal: "alternating" }),
    "rotação no limite negativo": grid({ x: 5, y: 5, rotation: -360 }),
    euclidiana: grid({ rotation: 45, diagonal: "euclidean" }),
    "sem grade": grid({ enabled: false, rotation: 12, size: 64, distance: 2, diagonal: "alternating" }),
    "célula mínima": grid({ size: 0.01, x: 3, y: 4 }),
    "célula máxima": grid({ size: 100_000, x: -1e7, y: 1e7, distance: 1e6 }),
}
/** Em unidades da grade: meio de célula, linhas, cruzamentos, os dois lados de cada fronteira, negativos e empates. */
const spots: Point[] = [
    [0.5, 0.5], [0, 0], [1, 1], [-1, 2], [3, 0.4], [0.4, 3], [-2, -0.6], [1.99, 1.04], [-1.99, 1.04], [-1.66, 0.98], [2.2, 2.2], [2.8, 2.1],
    [-0.25, 0], [0.25, 0], [0.2501, 0.01], [4.001, -7.32], [-13.7, 21.45], [128.33, -64.9], [0.999999, 5.5], [-0.000001, 5.5], [7.13, 7.94],
].map(([x, y]) => ({ x, y }))
const zooms = [0.001, 0.05, 1, 16, 64]
const routes: Record<string, [number, number][]> = {
    "distância zero": [[2, 2], [2, 2]],
    reta: [[0, 0], [5, 0]],
    "uma diagonal": [[0, 0], [1, 1]],
    "duas diagonais": [[0, 0], [2, 2]],
    "diagonais em quatro trechos": [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4]],
    "ida e volta": [[0.5, 0.5], [3.5, 2.5], [0.5, 0.5], [-4.5, 5.5]],
    "vértice repetido": [[0, 0], [3, 3], [3, 3], [4, 4]],
    "fora dos centros": [[0.13, -0.9], [2.71, 3.14], [-1.41, 1.73]],
    "128 pontos": Array.from({ length: 128 }, (_, i) => [i + (i % 3) * 0.5, i - (i % 5)]),
}
const cases = Object.entries(grids).map(([name, g]) => ({
    name,
    grid: g,
    // Vão junto porque o seno da biblioteca do sistema difere do JavaScript no último bit, e ele decide os empates entre arestas.
    cos: Math.cos((g.rotation * Math.PI) / 180),
    sin: Math.sin((g.rotation * Math.PI) / 180),
    points: spots.map((spot) => {
        const world = gridToWorld(g, spot)
        return {
            spot,
            world,
            grid: worldToGrid(g, world),
            cell: cellAtPoint(g, world),
            // Sem grade não há encaixe: o ponto passa direto, antes de chegar ao motor.
            ...(g.enabled ? { center: snapPoint(g, world, "center", 1), edges: zooms.map((zoom) => snapPoint(g, world, "edges", zoom)) } : {}),
        }
    }),
    paths: Object.entries(routes).map(([route, list]) => {
        const points = list.map(([x, y]) => gridToWorld(g, { x, y })),
            { segments, total } = measurePath(g, points)
        return { name: route, points, segments: segments.map((s) => s.length), total, label: formatLength(g, total) }
    }),
}))
writeFileSync("tests/fixtures/vtt-engine/geometry.json", `${JSON.stringify({ zooms, cases })}\n`)

/** Regiões do mapa: `[mapa, tela, câmera, densidade, nível anterior]`. */
const views: Record<string, [[number, number], [number, number], [number, number, number], number, number | null]> = {
    "menor que um bloco": [[300, 200], [800, 600], [0, 0, 1], 1, null],
    "um bloco exato": [[512, 512], [800, 600], [10, 10, 0.25], 1, null],
    "um pixel além do bloco": [[513, 512], [800, 600], [0, 0, 0.5], 1, null],
    "dimensões ímpares": [[4097, 3001], [1280, 720], [-13.5, 7.25, 0.31], 1, null],
    "limite de envio": [[8192, 3906], [1920, 1080], [0, 76.5, 0.234375], 1, null],
    "limite de envio, denso": [[8192, 3906], [1920, 1080], [0, 76.5, 0.234375], 2, null],
    "em pé": [[3000, 8192], [390, 844], [20, 0, 0.1], 3, null],
    "parcialmente fora": [[6000, 4000], [1000, 800], [600, -900.5, 0.4], 1, null],
    "canto oposto": [[6000, 4000], [1000, 800], [-1500, -1100, 0.4], 1.5, null],
    "fora da tela": [[6000, 4000], [1000, 800], [1000, 0, 0.4], 1, null],
    "zoom mínimo": [[8192, 3906], [1920, 1080], [900, 500, 0.001], 1, null],
    "zoom máximo": [[8192, 3906], [1920, 1080], [-200000, -90000, 64], 1, null],
    "nível nativo": [[8192, 3906], [1920, 1080], [-2000, -1000, 1], 1, null],
    "fronteira, sem nível em uso": [[6000, 4000], [1000, 800], [0, 0, 0.25], 1, null],
    "fronteira, vindo do detalhe": [[6000, 4000], [1000, 800], [0, 0, 0.25], 1, 1],
    "abaixo da folga": [[6000, 4000], [1000, 800], [0, 0, 0.19], 1, 1],
    "fronteira, vindo do grosso": [[6000, 4000], [1000, 800], [0, 0, 0.26], 1, 2],
    "tela maior que o teto de regiões": [[60000, 60000], [16000, 16000], [0, 0, 0.6], 1, null],
}
const plans = Object.entries(views).map(([name, [[width, height], [viewWidth, viewHeight], [x, y, zoom], density, previous]]) => {
    const view = { width, height, x, y, zoom, viewWidth, viewHeight, density },
        { level, visible, regions } = planRegions(view, previous)
    return { name, view, previous, level, visible, regions: regions.map((r) => [r.col, r.row, r.x, r.y, r.width, r.height]) }
})
writeFileSync("tests/fixtures/vtt-engine/map.json", `${JSON.stringify(plans)}\n`)
