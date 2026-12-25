import { describe, expect, it } from "vitest"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { compilePlan } from "@/features/campaigns/battlemaps/geometry"
import { GROUND, regions } from "@/features/campaigns/battlemaps/contours"
import type { Environment } from "@/features/campaigns/battlemaps/environment"
import { readPlan } from "@/features/campaigns/battlemaps/plan-v2"
import { PlanError } from "@/features/campaigns/battlemaps/problems"
import type { Draft } from "@/features/campaigns/battlemaps/schema"
import { compare } from "@/features/campaigns/battlemaps/alignment"
import { inspect } from "@/features/campaigns/battlemaps/validation"
import { resolveSightSegments, resolveVoidSegments, wallKind, wallsOf } from "@/features/campaigns/barriers/geometry"
import { validateBarrierGraph } from "@/features/campaigns/barriers/graph"

const S = initialGrid.size
const LISTS = { floors: [], solids: [], features: [], accesses: [], barriers: [], paths: [], lights: [] }
function build(environment: Environment, answer: object, columns = 20, rows = 20) {
    const plan = readPlan({ ...LISTS, ...answer }, environment, columns, rows)
    const graph = compilePlan(plan, initialGrid, columns, rows)
    const d = {
        settings: { name: "Mapa", description: "Lugar", style: "", environment, columns, rows, distance: 1.5, unit: "m" },
        grid: initialGrid, width: columns * S, height: rows * S,
        current: { graph, plan, checked: false, lights: [], issues: [], rejected: [], resolved: [] },
    } as unknown as Draft
    return { plan, graph, problems: inspect(d, d.current)?.problems ?? [], message: inspect(d, d.current)?.message, area: regions(plan, columns, rows), d }
}
/** Reprovações, venham da leitura, do compilador ou da circulação. */
function reject(environment: Environment, answer: object, columns = 20, rows = 20) {
    try {
        return build(environment, answer, columns, rows).problems
    } catch (error) {
        if (error instanceof PlanError) return error.problems
        throw error
    }
}
const segments = (graph: ReturnType<typeof compilePlan>) => [...wallsOf(graph).values()].map(({ a, b }) => ({ a: { x: a.x / S, y: a.y / S }, b: { x: b.x / S, y: b.y / S } }))
/** Alguma parede cruza a linha reta entre dois pontos? */
const crossed = (graph: ReturnType<typeof compilePlan>, a: [number, number], b: [number, number]) =>
    segments(graph).some((s) => {
        const side = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
        const [p, q] = [{ x: a[0], y: a[1] }, { x: b[0], y: b[1] }]
        return side(p, q, s.a) * side(p, q, s.b) < 0 && side(s.a, s.b, p) * side(s.a, s.b, q) < 0
    })
const mouth = (x: number, y: number, width = 2) => ({ kind: "mouth", x, y, width })
const P = (...points: [number, number][]) => points.map(([x, y]) => ({ x, y }))

describe("contornos livres", () => {
    it("uma gruta é um piso contínuo, sem parede interna, com a boca aberta na borda do mapa", () => {
        const { graph, problems } = build("underground", {
            floors: [
                { shape: "polygon", name: "Gruta", group: "gruta", natural: true, curve: true, points: P([0, 6], [5, 2], [12, 3], [16, 8], [12, 15], [4, 14], [0, 10]) },
                { shape: "ellipse", name: "Fundo", group: "gruta", natural: true, x: 15, y: 12, rx: 3.5, ry: 3 },
            ],
            accesses: [mouth(0, 8)],
        })
        expect(problems).toEqual([])
        expect(graph.doors).toEqual([])
        expect(validateBarrierGraph(graph)).toBe(true)
        expect(crossed(graph, [8, 8], [15, 12])).toBe(false)
        expect(crossed(graph, [-0.5, 8], [3, 8])).toBe(false)
        expect(crossed(graph, [8, 8], [8, -1])).toBe(true)
    })
    it("câmara côncava mantém a reentrância como rocha", () => {
        const { graph, problems, area } = build("underground", { floors: [{ shape: "polygon", name: "U", natural: true, points: P([2, 2], [16, 2], [16, 14], [11, 14], [11, 7], [7, 7], [7, 20], [2, 20]) }], accesses: [mouth(4.5, 20)] })
        expect(problems).toEqual([])
        expect(area.zone({ x: 9, y: 10 })).toBe(GROUND)
        expect(crossed(graph, [4, 10], [14, 10])).toBe(true)
    })
    it.each([
        ["sinuoso", P([0, 3], [6, 4], [8, 9], [13, 10], [17, 16]), true],
        ["diagonal", P([0, 1], [18, 18]), false],
    ])("túnel %s de pouco mais de uma célula é transitável de ponta a ponta", (_name, points, curve) => {
        const { graph, problems } = build("underground", { floors: [{ shape: "tunnel", name: "Túnel", natural: true, points, width: 1.6, curve }, { shape: "ellipse", name: "Salão", natural: true, x: 17, y: 17, rx: 2.5, ry: 2.5 }], accesses: [mouth(points[0]!.x, points[0]!.y, 1.4)] })
        expect(problems).toEqual([])
        expect(graph.walls.length).toBeGreaterThan(4)
    })
    it("bifurcação une os ramos sem parede no encontro", () => {
        const tunnel = (points: object) => ({ shape: "tunnel", name: "Túnel", group: "t", natural: true, width: 2, points })
        const { graph, problems } = build("underground", { floors: [tunnel(P([0, 10], [8, 10])), tunnel(P([7, 10], [16, 4])), tunnel(P([7, 10], [16, 16]))], accesses: [mouth(0, 10)] })
        expect(problems).toEqual([])
        expect(crossed(graph, [4, 10], [8, 10])).toBe(false)
        expect(crossed(graph, [8.5, 10.1], [14, 10.1])).toBe(true)
    })
    it("pilar e ilha de rocha bloqueiam dentro do piso", () => {
        const { graph, problems, area } = build("underground", {
            floors: [{ shape: "rect", name: "Salão", x: 2, y: 2, w: 14, h: 18 }],
            solids: [{ shape: "ellipse", name: "Pilar", kind: "pillar", x: 6, y: 6, rx: 1, ry: 1 }, { shape: "polygon", name: "Ilha", kind: "rock", points: P([10, 9], [13, 10], [12, 13], [9, 12]) }],
            accesses: [mouth(8, 20)],
        })
        expect(problems).toEqual([])
        expect(area.walkable(area.zone({ x: 6, y: 6 }))).toBe(false)
        expect(crossed(graph, [4, 6.1], [6, 6.1])).toBe(true)
        expect(crossed(graph, [8, 11], [11, 11])).toBe(true)
    })
    it("torre circular e salão em L ligados por porta, com chegada por escada", () => {
        const { graph, problems } = build("indoor", {
            floors: [{ shape: "polygon", name: "Salão", points: P([1, 1], [11, 1], [11, 6], [6, 6], [6, 14], [1, 14]) }, { shape: "ellipse", name: "Torre", x: 14, y: 3.5, rx: 3, ry: 3 }],
            accesses: [{ kind: "locked", x: 11, y: 3.5, width: 1 }, { kind: "stairs", x: 3, y: 12 }],
        })
        expect(problems).toEqual([])
        expect(graph.doors).toMatchObject([{ locked: true, secret: false }])
    })
    it("cômodos retos vizinhos têm uma parede só entre eles e porta secreta no vão", () => {
        const { graph, problems } = build("indoor", {
            floors: [{ shape: "rect", name: "A", x: 1, y: 0, w: 5, h: 5 }, { shape: "rect", name: "B", x: 6, y: 0, w: 5, h: 5 }],
            accesses: [{ kind: "secret", x: 6, y: 2.5, width: 1 }, { kind: "door", x: 3.5, y: 0, width: 1 }],
        })
        expect(problems).toEqual([])
        expect(graph.doors.map((door) => door.secret).sort()).toEqual([false, true])
        expect(segments(graph).filter(({ a, b }) => a.x === 6 && b.x === 6)).toHaveLength(3)
    })
    it("estrada aberta não ganha parede; ruína e rochedo só o próprio contorno", () => {
        const open = build("outdoor", { paths: [{ name: "Estrada", width: 3, points: P([0, 10], [20, 12]) }] })
        expect(open.graph.walls).toEqual([])
        const { graph, problems } = build("outdoor", { solids: [{ shape: "polygon", name: "Rochedo", kind: "rock", points: P([4, 4], [9, 5], [7, 9]) }, { shape: "tunnel", name: "Muro caído", kind: "wall", width: 0.5, points: P([12, 3], [16, 8]) }] })
        expect(problems).toEqual([])
        expect(graph.walls).toHaveLength(7)
        expect(segments(graph).every(({ a, b }) => [a, b].every(({ x, y }) => x > 0 && y > 0 && x < 20 && y < 20))).toBe(true)
    })
    it("misto só abre a construção em que se entra", () => {
        const { graph, problems } = build("mixed", {
            floors: [{ shape: "rect", name: "Taverna", x: 4, y: 4, w: 6, h: 5 }],
            accesses: [{ kind: "door", x: 7, y: 9, width: 1 }],
            solids: [{ shape: "rect", name: "Casa fechada", kind: "building", x: 13, y: 4, w: 4, h: 4 }],
        })
        expect(problems).toEqual([])
        expect(graph.doors).toHaveLength(1)
        expect(crossed(graph, [12, 6], [15, 6])).toBe(true)
        expect(reject("mixed", { floors: [{ shape: "rect", name: "Taverna", x: 4, y: 4, w: 6, h: 5 }] })).toMatchObject([{ path: "floors[0]", reason: "isolated" }])
    })
})

describe("telhados (DND-162)", () => {
    const house = { shape: "rect", name: "Casa", kind: "building", x: 4, y: 4, w: 4, h: 4 }
    const kinds = (environment: Environment, answer: object) => build(environment, answer).graph.walls.map(wallKind)
    it("a construção vista por fora impede a passagem sem tapar a visão, com ou sem o campo na resposta", () => {
        for (const extra of [{}, { seeThrough: true }, { seeThrough: "true" }, { seeThrough: "talvez" }, { seeThrough: null }]) {
            const { graph, area, problems } = build("outdoor", { solids: [{ ...house, ...extra }] })
            expect(problems).toEqual([])
            expect(graph.walls.map(wallKind)).toEqual(Array(4).fill("clear"))
            expect(resolveSightSegments(graph)).toEqual([])
            expect(crossed(graph, [2, 6], [6, 6])).toBe(true)
            expect(area.walkable(area.zone({ x: 6, y: 6 }))).toBe(false)
        }
    })
    it("ruína sem teto, rocha, muro e pilar continuam tapando", () => {
        expect(kinds("outdoor", { solids: [{ ...house, seeThrough: false }] })).toEqual(Array(4).fill("solid"))
        for (const kind of ["rock", "wall", "pillar"]) expect(kinds("outdoor", { solids: [{ ...house, kind, seeThrough: true }] })).toEqual(Array(4).fill("solid"))
    })
    it("em lugar fechado o campo não existe", () => {
        const { plan, graph } = build("indoor", { floors: [{ shape: "rect", name: "Salão", x: 1, y: 1, w: 12, h: 12 }], solids: [{ ...house, seeThrough: true }], accesses: [{ kind: "stairs", x: 2, y: 2 }] })
        expect(plan.solids[0]).not.toHaveProperty("seeThrough")
        expect(graph.walls.map(wallKind)).toEqual(Array(4).fill("solid"))
    })
    it("no misto, o cômodo em que se entra tem parede comum até contra o telhado vizinho", () => {
        const { graph, problems } = build("mixed", { floors: [{ shape: "rect", name: "Taverna", x: 8, y: 4, w: 4, h: 4 }], accesses: [{ kind: "door", x: 10, y: 8, width: 1 }], solids: [house] })
        expect(problems).toEqual([])
        const lines = segments(graph),
            shared = graph.walls.filter((_, i) => lines[i]!.a.x === 8 && lines[i]!.b.x === 8)
        expect(shared.map(wallKind)).toEqual(["solid"])
        expect(graph.walls.filter((w) => wallKind(w) === "clear")).toHaveLength(3)
    })
    it("uma rocha por cima do telhado prevalece, e um caminho ainda abre passagem", () => {
        const rock = { shape: "rect", name: "Rochedo", kind: "rock", x: 7, y: 5, w: 4, h: 2 }
        const { graph } = build("outdoor", { solids: [house, rock] })
        expect(resolveSightSegments(graph).length).toBeGreaterThan(0)
        expect(graph.walls.some((w) => wallKind(w) === "clear")).toBe(true)
        const { graph: open } = build("outdoor", { solids: [house], paths: [{ name: "Rua", width: 2, points: P([0, 6], [20, 6]) }] })
        expect(crossed(open, [2, 6.1], [10, 6.1])).toBe(false)
    })
})

describe("santuário 15 × 15", () => {
    const hall = { shape: "ellipse", name: "Santuário", natural: false, x: 7.5, y: 6, rx: 5.5, ry: 5 }
    const base = { floors: [hall, { shape: "tunnel", name: "Corredor", group: "c", points: P([7.5, 10.5], [7.5, 15]), width: 2 }], accesses: [mouth(7.5, 15), { kind: "door", x: 7.5, y: 11, width: 1.5 }] }
    const circle = { shape: "ellipse", name: "Barreira", x: 7.5, y: 6, rx: 2.5, ry: 2.5 }
    it("runa e barreira só desenhadas não colidem", () => {
        const plain = build("underground", base, 15, 15)
        const drawn = build("underground", { ...base, features: [{ ...circle, name: "Runa", kind: "rune" }], barriers: [{ ...circle, blocks: false }] }, 15, 15)
        expect(plain.problems).toEqual([])
        expect(drawn.problems).toEqual([])
        expect(drawn.graph.walls).toHaveLength(plain.graph.walls.length)
    })
    it("barreira que bloqueia fecha o círculo inteiro, sem inventar porta, e isola de propósito", () => {
        const { graph, problems } = build("underground", { ...base, barriers: [{ ...circle, blocks: true }] }, 15, 15)
        expect(problems).toEqual([])
        // Só a porta declarada em `accesses`.
        expect(graph.doors).toHaveLength(1)
        expect(graph.doors[0]).toMatchObject({ locked: false })
        for (let turn = 0; turn < 24; turn++) {
            const [x, y] = [Math.cos((turn * Math.PI) / 12 + 0.01), Math.sin((turn * Math.PI) / 12 + 0.01)]
            expect(crossed(graph, [7.5, 6], [7.5 + 3.2 * x, 6 + 3.2 * y])).toBe(true)
        }
    })
    it("a barreira não desculpa uma área que outra parede isola", () =>
        expect(reject("underground", { ...base, floors: [...base.floors, { shape: "rect", name: "Cripta", x: 0.5, y: 11.5, w: 3, h: 3 }], barriers: [{ ...circle, blocks: true }] }, 15, 15)).toEqual([{ phase: "geometry", path: "floors[2]", reason: "isolated" }]))
    it("área isolada por engano é recusada, com o caminho", () => {
        expect(reject("underground", { ...base, floors: [...base.floors, { shape: "rect", name: "Cripta", x: 0.5, y: 11.5, w: 3, h: 3 }] }, 15, 15)).toEqual([{ phase: "geometry", path: "floors[2]", reason: "isolated" }])
    })
})

describe("planta reprovada", () => {
    const room = { shape: "rect", name: "Sala", x: 2, y: 2, w: 8, h: 8 }
    it.each([
        ["contorno cruzado", { floors: [{ shape: "polygon", name: "X", points: P([2, 2], [10, 10], [10, 2], [2, 10]) }], accesses: [mouth(2, 6)] }, { path: "floors[0]", reason: "crossing" }],
        ["grupos sobrepostos", { floors: [room, { ...room, x: 6 }], accesses: [mouth(2, 6)] }, { path: "floors[1]", reason: "overlap" }],
        ["túnel estreito", { floors: [room, { shape: "tunnel", name: "Fresta", points: P([10, 6], [16, 6]), width: 0.6 }], accesses: [mouth(2, 6)] }, { path: "floors[1].width", reason: "narrow" }],
        ["acesso solto", { floors: [room], accesses: [mouth(2, 6), { kind: "door", x: 16, y: 16 }] }, { path: "accesses[1]", reason: "access" }],
        ["sem chegada", { floors: [room] }, { path: "accesses", reason: "arrival" }],
        ["sem piso", { accesses: [mouth(2, 6)] }, { path: "floors", reason: "empty" }],
        ["escada na rocha", { floors: [room], accesses: [mouth(2, 6), { kind: "stairs", x: 15, y: 15 }] }, { path: "accesses[1]", reason: "access" }],
        ["piso fora do mapa", { floors: [{ ...room, w: 30 }], accesses: [mouth(2, 6)] }, { path: "floors[0]", reason: "range" }],
    ])("%s", (_name, answer, problem) => expect(reject("underground", answer)).toContainEqual({ phase: "geometry", ...problem }))
    it("um pilar que entope o corredor deixa a passagem estreita", () =>
        expect(reject("indoor", { floors: [room, { shape: "rect", name: "Corredor", group: "s", x: 10, y: 5, w: 5, h: 2 }, { shape: "rect", name: "Fundo", group: "s", x: 15, y: 3, w: 4, h: 6 }], solids: [{ shape: "ellipse", name: "Pilar", kind: "pillar", x: 12.5, y: 6, rx: 0.6, ry: 0.6 }], accesses: [{ kind: "stairs", x: 4, y: 6 }, { kind: "door", x: 10, y: 6 }] })).toContainEqual({ phase: "geometry", path: "floors[2]", reason: "narrow" }))
    it("a porta estreita aponta o acesso que a abriu", () =>
        expect(reject("indoor", {
            floors: [{ shape: "rect", name: "A", x: 1, y: 2, w: 5, h: 6 }, { shape: "rect", name: "B", x: 6, y: 7.3, w: 5, h: 5 }, { shape: "rect", name: "C", x: 6, y: 2, w: 5, h: 5.3 }],
            accesses: [{ kind: "stairs", x: 3, y: 5 }, { kind: "secret", x: 6, y: 3.5 }, { kind: "door", x: 6, y: 7.65 }, { kind: "door", x: 8.5, y: 7.3 }],
        })).toEqual([{ phase: "geometry", path: "accesses[2]", reason: "crowded" }]))
    it("uma porta que ficou estreita depois também aponta o acesso que a abriu", () => {
        const { d, problems } = build("indoor", {
            floors: [{ shape: "rect", name: "A", x: 1, y: 2, w: 5, h: 6 }, { shape: "rect", name: "B", x: 6, y: 2, w: 5, h: 6 }],
            accesses: [{ kind: "stairs", x: 3, y: 5 }, { kind: "secret", x: 6, y: 3 }, { kind: "door", x: 6, y: 6 }],
        })
        expect(problems).toEqual([])
        const doors = d.current.graph.doors.map((door) => (door.secret ? door : { ...door, end: (door.start + door.end) / 2 }))
        expect(inspect(d, { ...d.current, graph: { ...d.current.graph, doors } })?.problems).toEqual([{ phase: "geometry", path: "accesses[2]", reason: "narrow" }])
    })
    it("recusa contornos com detalhes demais em vez de sobrecarregar a mesa", () => {
        const solids = Array.from({ length: 80 }, (_, i) => ({ shape: "ellipse", name: "Pilar", kind: "pillar", x: 6 + (i % 10) * 11, y: 6 + Math.floor(i / 10) * 13, rx: 4.5, ry: 5 }))
        expect(reject("outdoor", { solids }, 120, 120)).toContainEqual({ phase: "geometry", path: "solids", reason: "segments" })
    })
})
describe("saída de um lugar fechado", () => {
    const cove = { shape: "polygon", name: "U", group: "U", natural: true, points: P([2, 2], [16, 2], [16, 14], [11, 14], [11, 7], [7, 7], [7, 14], [2, 14]) }
    it.each(["mouth", "door", "locked", "secret", "passage"])("%s no meio do mapa, virada para a rocha, é recusada", (kind) =>
        expect(reject("underground", { floors: [cove], accesses: [{ kind: "stairs", x: 4, y: 4 }, { kind, x: 4, y: 14, width: 2 }] })).toContainEqual({ phase: "geometry", path: "accesses[1]", reason: "outside" }))
    it("a rocha ao lado da boca não a derruba, e um túnel que para rente à borda chega até ela", () => {
        const { graph, problems } = build("underground", { floors: [cove, { shape: "tunnel", name: "Saída", group: "U", natural: true, width: 2, points: P([4, 12], [6, 19.7]) }], accesses: [mouth(6, 20)] })
        expect(problems).toEqual([])
        expect(crossed(graph, [6, 19], [6, 20.5])).toBe(false)
    })
})
describe("abismo", () => {
    const hall = { shape: "rect", name: "Salão", x: 1, y: 1, w: 18, h: 8 },
        chasm = { shape: "rect", name: "Fenda", kind: "chasm", x: 9, y: 0, w: 3, h: 10 },
        stairs = { kind: "stairs", x: 3, y: 5 }
    it("separa os dois lados, porque não se anda por ele", () => expect(reject("underground", { floors: [hall], features: [chasm], accesses: [stairs] })).toEqual([{ phase: "geometry", path: "floors[0]", reason: "isolated" }]))
    it("uma ponte ou uma chegada em cada lado resolvem", () => {
        expect(build("underground", { floors: [hall], features: [chasm], accesses: [stairs], paths: [{ name: "Ponte", width: 2, points: P([7, 5], [14, 5]) }] }).problems).toEqual([])
        expect(build("underground", { floors: [hall], features: [chasm], accesses: [stairs, { kind: "stairs", x: 16, y: 5 }] }).problems).toEqual([])
    })
    it("a beirada impede a passagem sem tapar a visão, e a ponte a interrompe", () => {
        const both = [stairs, { kind: "stairs", x: 16, y: 5 }],
            plain = build("underground", { floors: [hall], accesses: both }).graph,
            { graph } = build("underground", { floors: [hall], features: [chasm], accesses: both, paths: [{ name: "Ponte", width: 2, points: P([7, 5], [14, 5]) }] })
        const total = (list: { a: { x: number; y: number }; b: { x: number; y: number } }[]) => list.reduce((sum, { a, b }) => sum + Math.hypot(a.x - b.x, a.y - b.y) / S, 0)
        expect(total(resolveSightSegments(graph))).toBeCloseTo(total(resolveSightSegments(plain)))
        // Duas beiradas de 8 células menos a largura da ponte, e os dois lados da ponte sobre o vazio.
        expect(total(resolveVoidSegments(graph))).toBeCloseTo(2 * 6 + 2 * 3)
        expect(crossed(graph, [7, 2.5], [14, 2.5])).toBe(true)
        expect(crossed(graph, [7, 5.1], [14, 5.1])).toBe(false)
    })
})
describe("conferência da arte por contornos", () => {
    const { d, graph } = build("indoor", {
        floors: [{ shape: "rect", name: "A", x: 1, y: 0, w: 6, h: 6 }, { shape: "ellipse", name: "Torre", x: 10, y: 3, rx: 3, ry: 3 }],
        accesses: [mouth(3, 0), { kind: "door", x: 7, y: 3, width: 1.5 }],
    })
    type Seen = { a: [number, number]; b: [number, number]; uncertain: boolean; doors: [number, number][] }
    const point = ({ x, y }: { x: number; y: number }): [number, number] => [(x / d.width) * 1000, (y / d.height) * 1000]
    /** A arte como a planta a descreve, com as portas que `doors` devolver. */
    const art = (doors: (from: number, to: number) => [number, number][] = (from, to) => [[from, to]]): Seen[] =>
        [...wallsOf(graph)].map(([id, { a, b }]) => ({ a: point(a), b: point(b), uncertain: false, doors: graph.doors.filter((door) => door.wall === id).flatMap((door) => doors(door.start * 1000, door.end * 1000)) }))
    const messages = (walls: Seen[]) => compare(d, { grid: false, walls }, () => true).map((issue) => issue.message)
    it("a arte fiel não gera pendência", () => expect(messages(art())).toEqual([]))
    it("aponta a porta que sumiu", () => expect(messages(art(() => []))).toEqual(["Porta da planta sem vão na arte. Confira a imagem"]))
    it("aponta a porta que mudou de largura", () => expect(messages(art((from, to) => [[from, from + (to - from) / 3]]))).toEqual(["Confira posição e largura dos vãos"]))
    it("duas frestas nas pontas da porta não valem pela passagem inteira", () => {
        const side = (from: number, to: number, k: number): [number, number][] => [[from, from + (to - from) * k], [to - (to - from) * k, to]]
        expect(messages(art((from, to) => side(from, to, 0.25)))).toEqual(["Confira posição e largura dos vãos"])
        // Um vão contínuo que a IA descreveu em dois pedaços que se tocam continua valendo.
        expect(messages(art((from, to) => side(from, to, 0.5)))).toEqual([])
    })
    it("duas frestas em paredes separadas, sem nada visto no meio, também não valem", () => {
        const { d, graph } = build("indoor", { floors: [{ shape: "rect", name: "A", x: 1, y: 1, w: 6, h: 8 }, { shape: "rect", name: "B", x: 7, y: 1, w: 6, h: 8 }], accesses: [{ kind: "stairs", x: 3, y: 5 }, { kind: "door", x: 7, y: 5, width: 2 }] })
        const at = (y: number): [number, number] => [(7 * S * 1000) / d.width, (y * S * 1000) / d.height],
            others = [...wallsOf(graph)].filter(([id]) => id !== graph.doors[0]!.wall).map(([, { a, b }]) => ({ a: [(a.x / d.width) * 1000, (a.y / d.height) * 1000] as [number, number], b: [(b.x / d.width) * 1000, (b.y / d.height) * 1000] as [number, number], uncertain: false, doors: [] }))
        /** A porta vai de 4 a 6; cada parede termina em `upper` ou começa em `lower`, com o vão até a ponta. */
        const found = (upper: number, lower: number) =>
            compare(d, { grid: false, walls: [...others, { a: at(1), b: at(upper), uncertain: false, doors: [[(3000 / (upper - 1)), 1000]] }, { a: at(lower), b: at(9), uncertain: false, doors: [[0, ((6 - lower) / (9 - lower)) * 1000]] }] }, () => true).map((issue) => issue.message)
        expect(found(4.5, 5.5)).toEqual(["Confira posição e largura dos vãos"])
        // Os dois pedaços se tocam no meio: é um vão só.
        expect(found(5, 5)).toEqual([])
        expect(found(4.95, 5.05)).toEqual([])
    })
    it.each([
        ["uma fresta fora da porta não completa a que cobre só parte dela", [[3.8, 3.98], [4.7, 6]], 1],
        ["uma fresta fora da porta, quase encostada na de dentro, também não completa", [[3.88, 3.99], [4.13, 5.65]], 1],
        ["nem quando entra um fio na porta", [[3.88, 4.01], [4.13, 5.65]], 1],
        ["a porta inteira um pouco deslocada", [[4.35, 6.35]], 0],
        ["só frestas fora da porta", [[3.7, 3.95], [6.05, 6.3]], 1],
        ["a porta inteira num trecho só", [[4, 6]], 0],
        ["uma fresta pequena ao lado da porta inteira", [[3.65, 3.8], [4, 6]], 0],
        ["uma fresta longe ao lado da porta inteira", [[3.3, 3.5], [4, 6]], 1],
    ] as [string, [number, number][], number][])("%s", (_name, vents, issues) => {
        const { d, graph } = build("indoor", { floors: [{ shape: "rect", name: "A", x: 1, y: 1, w: 6, h: 8 }, { shape: "rect", name: "B", x: 7, y: 1, w: 6, h: 8 }], accesses: [{ kind: "stairs", x: 3, y: 5 }, { kind: "door", x: 7, y: 5, width: 2 }] })
        const at = (y: number): [number, number] => [(7 * S * 1000) / d.width, (y * S * 1000) / d.height],
            others = [...wallsOf(graph)].filter(([id]) => id !== graph.doors[0]!.wall).map(([, { a, b }]) => ({ a: [(a.x / d.width) * 1000, (a.y / d.height) * 1000] as [number, number], b: [(b.x / d.width) * 1000, (b.y / d.height) * 1000] as [number, number], uncertain: false, doors: [] }))
        // Cada fresta vem num segmento só dela, sem parede detectada entre uma e outra.
        const walls = [...others, { a: at(1), b: at(3), uncertain: false, doors: [] }, { a: at(6.5), b: at(9), uncertain: false, doors: [] }, ...vents.map(([from, to]) => ({ a: at(from), b: at(to), uncertain: false, doors: [[0, 1000]] as [number, number][] }))]
        expect(compare(d, { grid: false, walls }, () => true).filter((issue) => issue.message === "Confira posição e largura dos vãos")).toHaveLength(issues)
    })
    it("aponta a boca que a arte fechou", () => expect(messages([...art(), { a: point({ x: 2 * S, y: 0 }), b: point({ x: 4 * S, y: 0 }), uncertain: false, doors: [] }])).toEqual(["Passagem da planta fechada na arte. Confira a imagem"]))
    it("não denuncia uma porta secreta", () => {
        const secret = structuredClone(d)
        secret.current.graph.doors[0]!.secret = true
        expect(compare(secret, { grid: false, walls: art(() => []) }, () => true)).toEqual([])
    })
})
describe("formas que se encostam", () => {
    const hall = { shape: "rect", name: "Salão", group: "a", x: 1, y: 1, w: 7, h: 6 }
    const tower = { shape: "ellipse", name: "Torre", group: "b", x: 11, y: 4, rx: 3, ry: 3 }
    it("torre redonda que toca o salão num ponto só ganha porta e passagem entre os dois", () => {
        const { graph, problems, message } = build("indoor", { floors: [hall, tower], accesses: [{ kind: "door", x: 8, y: 4, width: 1 }, { kind: "stairs", x: 2.5, y: 2 }] })
        expect(message).toBeUndefined()
        expect(problems).toEqual([])
        expect(graph.doors).toHaveLength(1)
    })
    it("sem porta, a torre encostada continua separada", () => {
        const { graph, message } = build("indoor", { floors: [hall, tower], accesses: [{ kind: "stairs", x: 2.5, y: 2 }, { kind: "stairs", x: 11, y: 4 }] })
        expect(message).toBeUndefined()
        expect(crossed(graph, [6, 4.1], [11, 4.1])).toBe(true)
    })
    it("um túnel que dobra sobre si mesmo não torce as paredes", () => {
        const { graph, message } = build("underground", { floors: [{ shape: "tunnel", name: "Dobra", natural: true, width: 2.5, curve: true, points: P([3, 3], [12, 8], [4, 10]) }], accesses: [{ kind: "stairs", x: 4, y: 3.5 }] })
        expect(message).toBeUndefined()
        expect(crossed(graph, [6, 4.7], [11, 7.4])).toBe(false)
    })
    it("uma curva que passa um pouco da borda termina na borda", () => {
        const { graph, message } = build("indoor", { floors: [{ shape: "tunnel", name: "Corredor", width: 2.5, curve: true, points: P([5.5, 1], [7, 2], [7.5, 5.5]) }], accesses: [{ kind: "stairs", x: 6.5, y: 2 }] }, 15, 15)
        expect(message).toBeUndefined()
        expect(segments(graph).every(({ a, b }) => [a, b].every(({ x, y }) => x >= 0 && y >= 0))).toBe(true)
    })
    it("a porta cuja folha cortaria uma saliência é recusada, com o acesso", () =>
        expect(
            reject("mixed", { floors: [{ shape: "polygon", name: "Sala", curve: true, points: P([6, 2.5], [10.5, 2.5], [8, 5.5], [6, 6.5]) }], solids: [{ shape: "ellipse", name: "Pilar", kind: "pillar", x: 6.5, y: 5.5, rx: 0.5, ry: 0.5 }], accesses: [{ kind: "stairs", x: 7, y: 3.5 }, { kind: "door", x: 5.5, y: 6.5, width: 1 }] }, 15, 15),
        ).toContainEqual({ phase: "geometry", path: "accesses[1]", reason: "crowded" }))
    it("combinações sorteadas nunca são reprovadas sem apontar onde", () => {
        let seed = 7
        const pick = (a: number, b: number, step = 0.5) => a + Math.round((((seed = (seed * 48271) % 2147483647) / 2147483647) * (b - a)) / step) * step
        const shape = (i: number, step: number) => {
            const x = pick(1, 9, step), y = pick(1, 9, step), kind = pick(0, 3, 1), row = { name: `Forma ${i}`, group: `g${pick(0, 1, 1)}` }
            if (kind === 0) return { ...row, shape: "rect", x, y, w: pick(2, 5, step), h: pick(2, 5, step) }
            if (kind === 1) return { ...row, shape: "ellipse", x: x + 2.5, y: y + 2.5, rx: pick(1, 3, step), ry: pick(1, 3, step) }
            if (kind === 2) return { ...row, shape: "tunnel", width: pick(1, 3, step), curve: !!pick(0, 1, 1), points: P([x, y], [x + pick(1, 5, step), y + pick(-1, 4, step)], [x + pick(1, 5, step), y + pick(0, 5, step)]) }
            return { ...row, shape: "polygon", curve: !!pick(0, 1, 1), points: P([x, y], [x + pick(1, 5, step), y], [x + pick(2, 5, step), y + pick(2, 5, step)], [x, y + pick(2, 5, step)]) }
        }
        let built = 0
        const silent: string[] = []
        for (let n = 0; n < 400; n++) {
            const step = n % 3 ? 0.5 : 0.1,
                open = n % 2 > 0
            const answer = { floors: [0, 1, 2, 3].slice(0, pick(1, 4, 1)).map((i) => shape(i, step)), solids: [{ shape: "ellipse", name: "Pilar", kind: "pillar", x: pick(2, 12, step), y: pick(2, 12, step), rx: 0.5, ry: 0.5 }], accesses: [{ kind: open ? "door" : "stairs", x: pick(1, 12, step), y: pick(1, 12, step), width: 1 }] }
            try {
                const { message, problems } = build(open ? "mixed" : "indoor", answer, 15, 15)
                built++
                if (message && !problems.length) silent.push(JSON.stringify(answer))
            } catch (error) {
                expect(error).toBeInstanceOf(PlanError)
            }
        }
        expect(silent).toEqual([])
        expect(built).toBeGreaterThan(50)
    })
})
it("um mapa 120 × 120 com cavernas ligadas termina com folga", () => {
    const floors = Array.from({ length: 25 }, (_, i) => ({ shape: "ellipse", name: `Câmara ${i}`, group: "g", natural: true, x: 12 + (i % 5) * 24, y: 12 + Math.floor(i / 5) * 24, rx: 8, ry: 7 }))
    const links = Array.from({ length: 5 }, (_, i) => ({ shape: "tunnel", name: "Túnel", group: "g", natural: true, width: 3, points: P([0, 12 + i * 24], [108, 12 + i * 24]) }))
    const down = { shape: "tunnel", name: "Descida", group: "g", natural: true, width: 3, points: P([12, 10], [12, 110]) }
    const start = performance.now()
    expect(build("underground", { floors: [...floors, ...links, down], accesses: [mouth(0, 12)] }, 120, 120).problems).toEqual([])
    expect(performance.now() - start).toBeLessThan(15000)
})
