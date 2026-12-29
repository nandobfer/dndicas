import { expect } from "vitest"
import type { Body, EngineCore, Point } from "@/features/vtt-engine/contracts"
import data from "../../fixtures/vtt-engine/collision.json"

type Quad = [number, number, number, number]
type Passage = {
    name: string; cell: number; walls: Quad[]; tokens: Body[]; start: [number, number]; path: [number, number][]
    passed: number; hits: number[][]; rests: boolean[]
}
type Crossing = { name: string; wall: Quad; line: Quad; crosses: boolean }
type Indexed = { name: string; walls: Quad[]; lines: Quad[]; crosses: boolean[] }
type Cut = { name: string; blocking: Quad[]; sight: Quad[]; voids: Quad[] }
export const collisions = data as unknown as { passages: Passage[]; crossings: Crossing[]; indexed: Indexed[]; cuts: Cut[] }

export const segment = ([ax, ay, bx, by]: Quad) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } })
const point = ([x, y]: [number, number]): Point => ({ x, y })

/** Confere uma implementação contra a referência congelada. Decisão de passagem não tem folga. */
export function checkCollision(core: EngineCore) {
    for (const c of collisions.passages) {
        const index = core.collision.prepare(c.walls.map(segment)),
            path = c.path.map(point)
        expect(index.prefix(c.tokens, path, c.cell, point(c.start)), c.name).toBe(c.passed)
        // Cada trecho sozinho, mesmo depois do primeiro bloqueio.
        const hits = path.map((p, i) => c.tokens.map((t) => 1 - index.prefix([t], [p], c.cell, i ? path[i - 1] : point(c.start))))
        expect(hits, c.name).toEqual(c.hits)
    }
    for (const c of collisions.crossings) {
        const { a, b } = segment(c.line)
        expect(core.collision.prepare([segment(c.wall)]).crosses(a, b), c.name).toBe(c.crosses)
    }
    for (const c of collisions.indexed) {
        const index = core.collision.prepare(c.walls.map(segment))
        expect(c.lines.map(segment).map(({ a, b }) => index.crosses(a, b)), c.name).toEqual(c.crosses)
    }
}
