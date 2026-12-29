import { writeFileSync } from "node:fs"
import { restsOnWall, spatialIndex, sweepToken, validPrefix } from "../../src/features/campaigns/barriers/collision"
import { projectPointToSegment, resolveBlockingSegments, resolveSightSegments, resolveVoidSegments } from "../../src/features/campaigns/barriers/geometry"
import type { Graph } from "../../src/features/campaigns/barriers/schema"
import { snapPoint } from "../../src/features/campaigns/tools/snapping"
import { initialGrid } from "../../src/features/campaigns/maps/schema"
import { segmentTest } from "../../src/features/campaigns/vision/scene"

/**
 * Congela em `tests/fixtures/vtt-engine/collision.json` o que a colisão em TypeScript responde. `expected`, escrito à mão, é a regra; o
 * gerador recusa gravar se a referência discordar. Só rode de novo ao acrescentar casos.
 */
type Quad = [number, number, number, number]
type Token = { x: number; y: number; width?: number; height?: number; rotation?: number; circle?: boolean }
type Case = { name: string; cell?: number; walls: Quad[]; tokens: Token[]; path: [number, number][]; start?: [number, number]; expected?: number }

const seg = ([ax, ay, bx, by]: Quad) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } })
const quad = ({ a, b }: ReturnType<typeof seg>): Quad => [a.x, a.y, b.x, b.y]
const wall: Quad = [105, -70, 105, 140]
const at: Token = { x: 35, y: 35 }

/** Corredor com uma parede por tipo e uma porta em cada estado, pela mesma função que a mesa usa. */
const doors = { fechada: {}, aberta: { open: true }, "aberta e trancada": { open: true, locked: true }, "secreta fechada": { secret: true }, "secreta aberta": { secret: true, open: true } }
const kinds = { comum: {}, invisível: { seeThrough: true }, vazio: { void: true } }
const graph = (kind: object, ...spans: { start: number; end: number; open?: boolean; locked?: boolean; secret?: boolean }[]) =>
    ({
        enabled: true,
        vertices: [{ id: "a", x: 105, y: -70, revision: 0 }, { id: "b", x: 105, y: 140, revision: 0 }],
        walls: [{ id: "w", a: "a", b: "b", revision: 0, ...kind }],
        doors: spans.map((d, i) => ({ id: `d${i}`, wall: "w", open: false, locked: false, secret: false, revision: 0, ...d })),
    }) as unknown as Graph
const blocking = (g: Graph) => resolveBlockingSegments(g).map(quad)
const middle = { start: 1 / 3, end: 2 / 3 }

const cases: Case[] = [
    ...[true, false].flatMap((circle): Case[] => {
        const t = { ...at, circle },
            what = circle ? "círculo" : "quadrado"
        return [
            { name: `${what}: passo longo não pula a parede`, walls: [wall], tokens: [t], path: [[100_000, 0]], expected: 0 },
            { name: `${what}: atravessa e volta`, walls: [wall], tokens: [t], path: [[140, 0], [0, 0]], expected: 0 },
            { name: `${what}: encosta e corre rente`, walls: [wall], tokens: [t], path: [[35, 0], [35, 130]], expected: 2 },
            { name: `${what}: contorna por baixo`, walls: [wall], tokens: [t], path: [[0, 141], [140, 141], [140, 0]], expected: 3 },
            { name: `${what}: encosta antes da tolerância`, walls: [wall], tokens: [t], path: [[35 + 1e-7, 0]], expected: 1 },
            { name: `${what}: penetra além da tolerância`, walls: [wall], tokens: [t], path: [[35 + 1e-6, 0]], expected: 0 },
            { name: `${what}: para no meio do caminho`, walls: [wall], tokens: [t], path: [[10, 0], [30, 0], [80, 0], [10, 0]], expected: 2 },
            { name: `${what}: parte de um deslocamento já conferido`, walls: [wall], tokens: [t], start: [0, 200], path: [[140, 200], [140, 0]], expected: 2 },
            { name: `${what}: o trecho parte do início, não da origem`, walls: [wall], tokens: [t], start: [140, 0], path: [[0, 0]], expected: 0 },
            { name: `${what}: sobre a parede, afasta-se`, walls: [wall], tokens: [{ ...t, x: 100 }], path: [[-40, 0]], expected: 1 },
            { name: `${what}: sobre a parede, não atravessa`, walls: [wall], tokens: [{ ...t, x: 100 }], path: [[140, 0]], expected: 0 },
            { name: `${what}: sobre a parede, fica parado`, walls: [wall], tokens: [{ ...t, x: 100 }], path: [[0, 0]], expected: 1 },
            { name: `${what}: volta à origem`, walls: [wall], tokens: [t], path: [[20, 0], [0, 0]], expected: 2 },
            { name: `${what}: sem paredes`, walls: [], tokens: [t], path: [[1e6, -1e6]], expected: 1 },
            { name: `${what}: caminho vazio`, walls: [wall], tokens: [t], path: [], expected: 0 },
            { name: `${what}: parede de um ponto só`, walls: [[105, 35, 105, 35]], tokens: [t], path: [[140, 0]], expected: 0 },
            { name: `${what}: paredes sobrepostas e invertidas`, walls: [wall, [105, 140, 105, -70], [105, 0, 105, 300]], tokens: [t], path: [[0, 200], [140, 200]], expected: 1 },
            { name: `${what}: longe da origem do mapa`, walls: [[99_999_930, -99_999_990, 99_999_930, -99_999_700]], tokens: [{ ...t, x: 99_999_800, y: -99_999_850 }], path: [[80, 0], [170, 0]], expected: 1 },
            { name: `${what}: só um do grupo é barrado`, walls: [wall], tokens: [{ ...t, y: 400 }, t], path: [[20, 0], [140, 0]], expected: 1 },
            { name: `${what}: porta aberta deixa passar o token de uma célula`, walls: blocking(graph({}, { ...middle, open: true })), tokens: [t], path: [[140, 0]], expected: 1 },
            { name: `${what}: porta aberta barra o maior do grupo`, walls: blocking(graph({}, { ...middle, open: true })), tokens: [t, { ...t, width: 2, height: 2 }], path: [[140, 0]], expected: 0 },
            { name: `${what}: porta aberta barra quem está desalinhado`, walls: blocking(graph({}, { ...middle, open: true })), tokens: [{ ...t, y: 36 }], path: [[140, 0]], expected: 0 },
            { name: `${what}: retangular atravessado no vão`, walls: blocking(graph({}, { ...middle, open: true })), tokens: [{ ...t, width: 2, rotation: 90 }], path: [[140, 0]], expected: 0 },
            { name: `${what}: retangular alinhado ao vão`, walls: blocking(graph({}, { ...middle, open: true })), tokens: [{ ...t, height: 2, rotation: 90 }], path: [[210, 0]], expected: 1 },
        ]
    }),
    ...Object.entries(doors).map(([state, door]): Case => ({
        name: `porta ${state}`,
        walls: blocking(graph({}, { ...middle, ...door })),
        tokens: [{ ...at, circle: true }],
        path: [[140, 0]],
        expected: "open" in door && !("locked" in door) ? 1 : 0,
    })),
    ...Object.entries(kinds).map(([kind, patch]): Case => ({ name: `parede ${kind} barra`, walls: blocking(graph(patch)), tokens: [{ ...at, circle: true }], path: [[140, 0]], expected: 0 })),
]

/** Encaixe na grade: o trecho até o centro da célula também é conferido. */
for (const rotation of [0, 32]) {
    const grid = { ...initialGrid, rotation, x: 13, y: -7 },
        p = snapPoint(grid, { x: 200, y: 200 }, "center", 1),
        raw = { x: p.x + 31, y: p.y + 2 },
        beyond = snapPoint(grid, raw, "center", 1)
    cases.push({
        name: `encaixe na grade a ${rotation}°`,
        walls: [[p.x + 70, p.y - 300, p.x + 70, p.y + 300]],
        tokens: [{ x: p.x, y: p.y, circle: true }],
        path: [[raw.x - p.x, raw.y - p.y], [beyond.x - p.x, beyond.y - p.y]],
        expected: 2,
    })
}

/** Sorteio fixo: labirintos, formas giradas, passos curtos e longos, em várias ordens de grandeza. */
let seed = 191
const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
}
const spread = (size: number) => (random() - 0.5) * size
for (let i = 0; i < 160; i++) {
    const scale = [1, 70, 5000][i % 3],
        origin = [0, -4321.5, 9e7][i % 5 % 3],
        cell = scale,
        // Paredes na grade e giradas: na grade aparecem os empates e as tangências.
        point = () => (i % 2 ? [Math.round(spread(16)) * cell, Math.round(spread(16)) * cell] : [spread(16) * cell, spread(16) * cell]),
        walls = Array.from({ length: [3, 12, 13, 40, 90][i % 5] }, (): Quad => {
            const [ax, ay] = point(),
                [dx, dy] = i % 2 ? (random() < 0.5 ? [cell, 0] : [0, cell]) : [spread(3) * cell, spread(3) * cell]
            return [origin + ax, origin + ay, origin + ax + dx, origin + ay + dy]
        }),
        tokens = Array.from({ length: 1 + (i % 3) }, (): Token => {
            const [x, y] = point()
            return {
                x: origin + x + (i % 2 ? cell / 2 : 0),
                y: origin + y + (i % 2 ? cell / 2 : 0),
                width: [1, 0.5, 2, 1.37][Math.floor(random() * 4)],
                height: [1, 0.5, 1, 2.2][Math.floor(random() * 4)],
                rotation: i % 4 === 1 ? 0 : Math.round(spread(720) * 100) / 100,
                circle: random() < 0.5,
            }
        })
    let x = 0,
        y = 0
    const step = i % 7 === 0 ? 8 : 0.8,
        path = Array.from({ length: 24 }, (): [number, number] => {
            x += i % 2 ? Math.round(spread(3)) * cell * 0.5 : spread(step) * cell
            y += i % 2 ? Math.round(spread(3)) * cell * 0.5 : spread(step) * cell
            return [x, y]
        })
    cases.push({ name: `sorteio ${i + 1}`, cell, walls, tokens, path })
}

const passages = cases.map(({ name, cell = 70, walls, tokens, path, start = [0, 0], expected }) => {
    const segments = walls.map(seg),
        index = spatialIndex(segments),
        bodies = tokens.map(({ x, y, width = 1, height = 1, rotation = 0, circle = false }) => ({ position: { x, y }, size: { width, height }, rotation, circle })),
        steps = path.map(([x, y]) => ({ x, y })),
        from = { x: start[0], y: start[1] },
        passed = validPrefix(bodies, steps, cell, index, from)
    if (expected !== undefined && passed !== expected) throw new Error(`${name}: esperava ${expected}, a referência deu ${passed}`)
    if (validPrefix(bodies, steps, cell, segments, from) !== passed) throw new Error(`${name}: o índice mudou a resposta`)
    /** Cada trecho sozinho, e não só até o primeiro bloqueio. */
    const hits = steps.map((p, i) => {
        const last = i ? steps[i - 1] : from
        return bodies.map((b) =>
            Number(sweepToken(b, { x: b.position.x + last.x, y: b.position.y + last.y }, { x: b.position.x + p.x, y: b.position.y + p.y }, cell, index)),
        )
    })
    return {
        name, cell, walls, start, path, passed, hits,
        // O seno e o cosseno da rotação contrária vão junto, pelo mesmo motivo de `geometry.json`.
        tokens: bodies.map((b) => ({ ...b, cos: Math.cos((-b.rotation * Math.PI) / 180), sin: Math.sin((-b.rotation * Math.PI) / 180) })),
        rests: bodies.map((b) => restsOnWall(b, cell, index)),
    }
})

const lines: { name: string; wall: Quad; line: Quad; expected: boolean }[] = [
    { name: "cruza", wall: [0, -10, 0, 10], line: [-5, 0, 5, 0], expected: true },
    { name: "cruza com a parede invertida", wall: [0, 10, 0, -10], line: [5, 0, -5, 0], expected: true },
    { name: "para antes", wall: [0, -10, 0, 10], line: [-5, 0, -1, 0], expected: false },
    { name: "termina em cima", wall: [0, -10, 0, 10], line: [-5, 0, 0, 0], expected: true },
    { name: "passa na ponta", wall: [0, 0, 0, 10], line: [-5, 0, 5, 0], expected: true },
    { name: "passa logo além da ponta", wall: [0, 0.001, 0, 10], line: [-5, 0, 5, 0], expected: false },
    { name: "paralela", wall: [0, 0, 0, 10], line: [1, 0, 1, 10], expected: false },
    { name: "na mesma linha, encosta", wall: [0, 0, 0, 10], line: [0, -5, 0, 5], expected: true },
    { name: "na mesma linha, de costas", wall: [0, 0, 0, 10], line: [0, -5, 0, -9], expected: false },
    { name: "na mesma linha, não alcança", wall: [0, 0, 0, 10], line: [0, -5, 0, -1], expected: false },
    { name: "parada", wall: [0, 0, 0, 10], line: [0, 5, 0, 5], expected: false },
    { name: "parede de um ponto", wall: [0, 0, 0, 0], line: [-5, 0, 5, 0], expected: true },
]
for (let i = 0; i < 120; i++) {
    const n = () => (i % 2 ? Math.round(spread(12)) : spread(12)) * [1, 1e4][i % 4 >> 1],
        wall: Quad = [n(), n(), n(), n()],
        line: Quad = [n(), n(), n(), n()]
    lines.push({ name: `sorteio ${i + 1}`, wall, line, expected: segmentTest(spatialIndex([seg(wall)]))(seg(line).a, seg(line).b) })
}
const crossings = lines.map(({ name, wall, line, expected }) => {
    const { a, b } = seg(line),
        crosses = segmentTest(spatialIndex([seg(wall)]))(a, b)
    if (crosses !== expected) throw new Error(`${name}: esperava ${expected}, a referência deu ${crosses}`)
    const { t, point, distance } = projectPointToSegment(a, seg(wall))
    return { name, wall, line, crosses, projection: { t, x: point.x, y: point.y, distance } }
})

/**
 * Travessia com o índice dividido (mais de 12 paredes). No empate, a diferença entre os meios da 6ª e da 7ª parede arredonda para zero, e a
 * ordem original decide em que metade a 6ª fica: ela está a 1e-9 da linha, e só a caixa dessa metade a alcança.
 */
const flip = ([ax, ay, bx, by]: Quad): Quad => [ay, ax, by, bx]
const tie: Quad[] = [
    ...Array.from({ length: 5 }, (_, i): Quad => [-30 + i * 2, -1, -29 + i * 2, -1]),
    [-512, 1e-9, 512, 1e-9],
    [-1, -1, 1 - 1e-14, -1],
    ...Array.from({ length: 6 }, (_, i): Quad => [20 + i * 3, 1, 22 + i * 3, 1]),
]
const mazes: { name: string; walls: Quad[]; lines: Quad[]; expected?: boolean }[] = [
    { name: "empate no índice, deitado", walls: tie, lines: [[0, 0, 10, 0]], expected: true },
    { name: "empate no índice, em pé", walls: tie.map(flip), lines: [[0, 0, 0, 10]], expected: true },
]
for (let i = 0; i < 24; i++) {
    const n = (size: number) => (i % 2 ? Math.round(spread(size)) : spread(size)),
        near = (size: number): Quad => {
            const [x, y] = [n(60), n(60)]
            return [x, y, x + n(size), y + n(size)]
        }
    mazes.push({ name: `sorteio ${i + 1}`, walls: Array.from({ length: [13, 40, 200][i % 3] }, () => near(6)), lines: Array.from({ length: 20 }, () => near(12)) })
}
const indexed = mazes.map(({ name, walls, lines, expected }) => {
    const test = segmentTest(spatialIndex(walls.map(seg))),
        crosses = lines.map((line) => test(seg(line).a, seg(line).b))
    if (expected !== undefined && crosses.some((c) => c !== expected)) throw new Error(`${name}: esperava ${expected}`)
    return { name, walls, lines, crosses }
})

/** O que cada parede com portas ainda tapa, para a passagem e para a visão. */
const cuts = Object.entries(kinds).flatMap(([kind, patch]) =>
    Object.entries({
        "sem porta": [],
        ...Object.fromEntries(Object.entries(doors).map(([state, door]) => [`porta ${state}`, [{ ...middle, ...door }]])),
        "duas abertas": [{ start: 0.6, end: 0.8, open: true }, { start: 0.1, end: 0.3, open: true }],
        "abertas nas pontas": [{ start: 0, end: 0.25, open: true }, { start: 0.75, end: 1, open: true }],
        "aberta inteira": [{ start: 0, end: 1, open: true }],
    }).map(([name, spans]) => {
        const g = graph(patch, ...spans)
        return {
            name: `parede ${kind}, ${name}`,
            wall,
            openings: spans.filter((d) => "open" in d && !("locked" in d)).map((d) => [d.start, d.end]).sort((a, b) => a[0] - b[0]),
            blocking: resolveBlockingSegments(g).map(quad),
            sight: resolveSightSegments(g).map(quad),
            voids: resolveVoidSegments(g).map(quad),
        }
    }),
)
writeFileSync("tests/fixtures/vtt-engine/collision.json", `${JSON.stringify({ passages, crossings, indexed, cuts })}\n`)
console.log({ passages: passages.length, crossings: crossings.length, indexed: indexed.length, cuts: cuts.length, blocked: passages.filter((p) => p.passed < p.path.length).length })
