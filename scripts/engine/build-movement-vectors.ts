import { writeFileSync } from "node:fs"
import { classicMovement } from "../../src/features/campaigns/engine/classic-movement"
import { initialGrid } from "../../src/features/campaigns/maps/schema"
import { interpolate } from "../../src/features/campaigns/table/realtime/motion"
import { newToken, type View } from "../../src/features/campaigns/tokens/schema"

/**
 * Congela em `tests/fixtures/vtt-engine/movement.json` o que a movimentação em TypeScript responde, pela conta direta da mesa e não pelo
 * estado incremental. Só rode de novo ao acrescentar casos.
 */
type Mover = [key: number, group: number, x: number, y: number, width: number, height: number]
const view = ([key, group, x, y, width, height]: Mover): View => ({
    ...newToken({ kind: "pseudo", name: "t" }, String(key), 1, { x, y }, key),
    size: { width, height },
    ...(group ? { groupId: String(group) } : {}),
    color: "#fff",
    canFrame: false,
    canMove: true,
})
const scene: Mover[] = [
    [1, 1, 35, 35, 1, 1],
    [2, 1, 105.25, 34.9, 1, 1],
    [3, 1, 0.1, 0.2, 2, 2],
    [4, 0, 300, 300, 1, 1],
    [5, 2, 700.7, -70.3, 3, 1],
    [6, 2, 770, -70, 0.5, 0.5],
    [7, 3, 10, 10, 1, 1],
]
const deltas = [[0, 0], [0.1, 0.2], [70, -70], [-1234.567, 987.654], [1e-9, -1e-9], [33.333333333333336, 1e6]]
const carries = [[1], [2], [4], [7], [1, 5], [6, 3, 4]].flatMap((leaders) =>
    deltas.map(([x, y]) => {
        const items = scene.map(view),
            group = leaders.map((key) => items.find((t) => t.id === String(key))!),
            moved = classicMovement.carry(items, group, { x, y })
        const mates = moved.slice(leaders.length).sort((a, b) => Number(a.id) - Number(b.id))
        return { leaders, delta: [x, y], held: [...moved.slice(0, leaders.length), ...mates].map((t) => [Number(t.id), t.position.x, t.position.y]) }
    }),
)
const grids = [
    { x: 0, y: 0, size: 70, rotation: 0 },
    { x: 13.5, y: -7.25, size: 64, rotation: 0 },
    { x: 5, y: 9, size: 70, rotation: 30 },
    { x: -3, y: 2, size: 48.5, rotation: -17.5 },
    { x: 0, y: 0, size: 70, rotation: 90 },
]
const sizes = [[1, 1], [2, 2], [3, 2], [0.5, 0.5], [1.5, 4]]
const points = [[0, 0], [35, 35], [70, 70], [-0.000001, 69.999999], [-812.3, 455.75], [105, 104.99999999]]
const lands = grids.flatMap((grid) =>
    sizes.flatMap(([width, height]) =>
        points.map(([x, y]) => {
            const token = view([1, 0, 0, 0, width, height]),
                end = classicMovement.land({ ...initialGrid, enabled: true, snap: true, ...grid }, [token], [token], { x, y }, false)
            const turn = (grid.rotation * Math.PI) / 180
            return { grid, cos: Math.cos(turn), sin: Math.sin(turn), size: [width, height], point: [x, y], end: [end.x, end.y] }
        }),
    ),
)
const glides = [[0, 0, 10, 20], [-2, 4, 12, -4], [0.1, 0.2, 0.30000000000000004, 0.7], [5, 5, 5, 5]]
const samples = [-10, 0, 1, 32.5, 64.999, 65, 5000].map((elapsed) => ({
    elapsed,
    span: 65,
    points: glides.map(([ax, ay, bx, by]) => {
        const p = interpolate({ x: ax, y: ay }, { x: bx, y: by }, elapsed)
        return [p.x, p.y]
    }),
}))
writeFileSync("tests/fixtures/vtt-engine/movement.json", `${JSON.stringify({ scene, carries, lands, glides, samples })}\n`)
console.log({ carries: carries.length, lands: lands.length, samples: samples.length })
