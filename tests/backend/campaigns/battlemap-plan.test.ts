import { it, expect } from "vitest"
import sharp from "sharp"
import { reconcile } from "@/features/campaigns/battlemaps/reconciliation"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { compilePlan, frame, append } from "@/features/campaigns/battlemaps/geometry"
import { layout, type Draft } from "@/features/campaigns/battlemaps/schema"
import { validate } from "@/features/campaigns/battlemaps/validation"
import { compare, decide, matchDoors } from "@/features/campaigns/battlemaps/alignment"
import { reference, normalize, inspectImage } from "@/features/campaigns/server/battlemaps/artwork"
import { sweepToken } from "@/features/campaigns/barriers/collision"
import { resolveBlockingSegments } from "@/features/campaigns/barriers/geometry"
import { emptyGraph } from "@/features/campaigns/barriers/schema"
const plan = layout.parse({
    rooms: ["Salão", "Norte", "Centro", "Sul"].map((name, n) =>
        n ? { name, x: 20, y: (n - 1) * 10, w: 20, h: 10 } : { name, x: 0, y: 0, w: 20, h: 30 },
    ),
    openings: [
        { x: 0, y: 4, axis: "y", width: 2, kind: "entry" },
        { x: 0, y: 24, axis: "y", width: 2, kind: "entry" },
        ...["door", "secret", "locked"].map((kind, n) => ({ x: 20, y: 4 + n * 10, axis: "y", width: 2, kind })),
    ],
    lights: [],
})
function crypt(): Draft {
    return {
        id: "crypt",
        revision: 1,
        settings: { name: "Cripta", description: "Cripta", style: "", rows: 30, columns: 40, distance: 1.5, unit: "m" },
        upload: false,
        grid: initialGrid,
        width: 2800,
        height: 2100,
        current: {
            graph: compilePlan(plan, initialGrid, 40, 30),
            plan,
            checked: false,
            lights: [],
            issues: [],
            rejected: [],
            resolved: [],
        },
    }
}
it.each([false, true])("mantém sigilo e tranca pela posição quando falta a primeira porta (invertida=%s)", (reverse) => {
    const c = crypt().current
    c.graph = emptyGraph()
    const a = { x: 0, y: 0 },
        b = { x: 1000, y: 0 }
    append(c.graph, { a, b }, [
        [0.1, 0.2],
        [0.8, 0.9],
    ])
    Object.assign(c.graph.doors[1], { secret: true, locked: true })
    const issue = {
        a: reverse ? b : a,
        b: reverse ? a : b,
        key: "x",
        message: "",
        target: c.graph.walls[0].id,
        doors: [reverse ? [0.1, 0.2] : [0.8, 0.9]] as [number, number][],
    }
    expect(matchDoors(c, issue).removed).toEqual(["Porta 1 (fechada)"])
    expect(decide(c, issue, true).graph.doors).toMatchObject([{ secret: true, locked: true }])
    const split = {
        ...issue,
        a,
        b,
        doors: [
            [0.8, 0.85],
            [0.85, 0.9],
        ] as [number, number][],
    }
    expect(matchDoors(c, split).removed.join()).toContain("secreta, trancada")
    expect(decide(c, split, true).graph.doors.every((o) => !o.secret && !o.locked)).toBe(true)
})
it("permite a travessia centralizada no vão de 57 px medido na arte de 34 px por célula", () => {
    const d = crypt()
    Object.assign(d.current.graph.doors[0], { start: 6 / 68, end: 63 / 68 })
    expect(validate(d, d.current)).toBeUndefined()
    d.current.graph.doors[0].end = 39 / 68
    expect(validate(d, d.current)).toMatch(/passagem/)
})
it("liga as três câmaras ao salão com duas entradas e passagem secreta", () => {
    const d = crypt()
    expect(validate(d, d.current)).toBeUndefined()
    expect(d.current.graph.doors.map((o) => [o.secret, o.locked])).toEqual([
        [false, false],
        [true, false],
        [false, true],
    ])
})
it("recusa sala desconectada, sobreposição, vão duplicado e cruzamento", () => {
    for (const change of [
        { openings: plan.openings.slice(0, -1) },
        { rooms: [...plan.rooms, plan.rooms[0]] },
        { openings: [...plan.openings, plan.openings[0]] },
    ])
        expect(() => compilePlan({ ...plan, ...change }, initialGrid, 40, 30)).toThrow()
    const d = crypt()
    append(d.current.graph, { a: { x: 1300, y: 230 }, b: { x: 1500, y: 230 } })
    expect(validate(d, d.current)).toMatch(/cruzamentos/)
})
it("recusa entrada fechada manualmente mesmo com outra saída livre", () => {
    const d = crypt()
    append(d.current.graph, { a: { x: 0, y: 280 }, b: { x: 0, y: 420 } })
    expect(validate(d, d.current)).toMatch(/passagem/)
})
it.each([1, 2, 3])("testa passagem com token de %i células", (n) => {
    const g = crypt().current.graph,
        body = { size: { width: n, height: n }, circle: true, rotation: 0, position: { x: 1200, y: 350 } },
        hit = () => sweepToken(body, body.position, { x: 1600, y: 350 }, 70, resolveBlockingSegments(g))
    expect(hit()).toBe(true)
    g.doors[0].open = true
    expect(hit()).toBe(n > 2)
})
it("conserva a área 4:3 e disfarça a passagem secreta na referência", async () => {
    const d = crypt()
    expect(frame(40, 30, { width: 1536, height: 1024 })).toEqual({ size: 34, left: 88, top: 2, width: 1360, height: 1020 })
    const art = await normalize(d, "3:2", await reference(d, "3:2"))
    expect(await sharp(art).metadata()).toMatchObject({ width: 2800, height: 2100 })
    const { contrast } = await inspectImage(art, d)
    expect(contrast({ a: { x: 1400, y: 1000 }, b: { x: 1400, y: 1100 } })).toBe(true)
    expect(contrast({ a: { x: 1400, y: 330 }, b: { x: 1400, y: 370 } })).toBe(false)
}, 20000)
it("reconstrói a arquitetura sobre piso uniforme sem marcar segredos", async () => {
    const d = crypt()
    d.settings.controlled = true
    const bytes = await sharp({ create: { width: 1024, height: 768, channels: 3, background: "#f3ede2" } })
        .png()
        .toBuffer()
    const { contrast } = await inspectImage(await normalize(d, "4:3", bytes), d)
    expect(contrast({ a: { x: 1400, y: 1000 }, b: { x: 1400, y: 1100 } })).toBe(true)
    expect(contrast({ a: { x: 1400, y: 330 }, b: { x: 1400, y: 370 } })).toBe(false)
}, 20000)
it("mantém estados locais e exige decisão para portas divergentes", () => {
    const g = crypt().current.graph,
        other = crypt().current.graph
    other.doors[1].secret = false
    const merged = reconcile(g, other, false)
    expect(merged.graph).toEqual(g)
    expect(merged.conflicts).toBe(1)
    const replaced = reconcile(g, other, true)
    expect(replaced.graph.doors[1].secret).toBe(false)
    expect(replaced.graph.walls[0].id).not.toBe(other.walls[0].id)
})
it("sinaliza grade e desvio de 1,57 células sem sobrescrever o mestre", () => {
    const d = crypt()
    d.current.graph = emptyGraph()
    append(d.current.graph, { a: { x: 490, y: 0 }, b: { x: 490, y: 2100 } }, [[0.3, 0.4]])
    d.current.graph.doors[0].secret = true
    const detected = {
        grid: true,
        walls: [
            {
                a: [600 / 2.8, 0] as [number, number],
                b: [600 / 2.8, 1000] as [number, number],
                uncertain: false,
                doors: [[300, 400] as [number, number]],
            },
        ],
    }
    const issues = compare(d, detected, () => true)
    expect(issues[0].message).toContain("grade")
    expect(issues[1].target).toBeTruthy()
    expect(decide(d.current, issues[1], true).graph.doors[0].secret).toBe(true)
    expect(d.current.graph.vertices[0].x).toBe(490)
    d.current.rejected.push(issues[1].key)
    expect(compare(d, detected, () => true).some((i) => i.doors)).toBe(false)
})
