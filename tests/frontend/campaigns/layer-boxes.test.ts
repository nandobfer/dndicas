import { expect, it } from "vitest"
import { newShape } from "@/features/campaigns/drawings/geometry"
import { drawDrawingSelection, drawingSelectionBox, drawShape, shapeBox } from "@/features/campaigns/drawings/renderer"
import type { Box } from "@/features/campaigns/maps/invalidation"
import type { Frame } from "@/features/campaigns/maps/renderer"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { ActorView } from "@/features/campaigns/combat/schema"
import type { imagePool } from "@/features/campaigns/tokens/animation"
import { drawAffected, drawGroupMember, drawSelection, drawToken, selectionBox, tokenBox } from "@/features/campaigns/tokens/renderer"
import { newToken, type View } from "@/features/campaigns/tokens/schema"
import { initialOptions, measureModes } from "@/features/campaigns/tools/measurements"
import { drawVisual, visualBox, type VisualEntry } from "@/features/campaigns/tools/renderer"

type Matrix = [number, number, number, number, number, number]
/** Contexto que só anota até onde cada operação pinta, com o traço, o texto e as transformações. */
function ruler() {
    const reach = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
    let m: Matrix = [1, 0, 0, 1, 0, 0],
        path: [number, number][] = [],
        state: Record<string, unknown> = { lineWidth: 1, font: "10px sans-serif", textAlign: "left", textBaseline: "alphabetic", lineJoin: "miter" }
    const stack: [Matrix, typeof state][] = []
    const times = ([a, b, c, d, e, f]: Matrix) =>
        (m = [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d, m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]])
    const at = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
    const mark = (points: [number, number][], margin = 0) => {
        for (const [x, y] of points) {
            reach.left = Math.min(reach.left, x - margin)
            reach.top = Math.min(reach.top, y - margin)
            reach.right = Math.max(reach.right, x + margin)
            reach.bottom = Math.max(reach.bottom, y + margin)
        }
    }
    const corners = (x: number, y: number, w: number, h: number) => [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)]
    const half = () => ((state.lineWidth as number) / 2) * Math.hypot(m[0], m[1])
    const width = (text: string) => text.length * 0.65 * parseFloat(/([\d.e-]+)px/.exec(state.font as string)![1])
    const write = (text: string, x: number, y: number, max = Infinity, margin = 0) => {
        const w = Math.min(max, width(text)),
            size = parseFloat(/([\d.e-]+)px/.exec(state.font as string)![1]),
            left = state.textAlign === "center" ? x - w / 2 : x,
            top = state.textBaseline === "middle" ? y - size / 2 : y - size * 0.8
        mark(corners(left, top, w, size), margin)
    }
    const round = (x: number, y: number, rx: number, ry: number) => {
        for (let i = 0; i < 64; i++) path.push(at(x + rx * Math.cos((i * Math.PI) / 32), y + ry * Math.sin((i * Math.PI) / 32)))
    }
    const methods: Record<string, unknown> = {
        save: () => stack.push([m, { ...state }]),
        restore: () => ([m, state] = stack.pop()!),
        translate: (x: number, y: number) => times([1, 0, 0, 1, x, y]),
        scale: (x: number, y: number) => times([x, 0, 0, y, 0, 0]),
        rotate: (r: number) => times([Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]),
        beginPath: () => (path = []),
        moveTo: (x: number, y: number) => path.push(at(x, y)),
        lineTo: (x: number, y: number) => path.push(at(x, y)),
        // A curva fica dentro do ponto de controle, mas não chega a ele: só as pontas contam.
        quadraticCurveTo: (_x: number, _y: number, x: number, y: number) => path.push(at(x, y)),
        rect: (...r: [number, number, number, number]) => path.push(...corners(...r)),
        arc: (x: number, y: number, r: number) => round(x, y, r, r),
        ellipse: round,
        fill: () => mark(path),
        stroke: () => mark(path, half()),
        fillRect: (...r: [number, number, number, number]) => mark(corners(...r)),
        strokeRect: (...r: [number, number, number, number]) => mark(corners(...r), half()),
        fillText: (text: string, x: number, y: number, max?: number) => write(text, x, y, max),
        strokeText: (text: string, x: number, y: number, max?: number) => write(text, x, y, max, half()),
        measureText: (text: string) => ({ width: width(text) }),
        closePath() {},
        setLineDash() {},
        clip() {},
    }
    const ctx = new Proxy(methods, {
        get: (_, key: string) => methods[key] ?? state[key],
        set: (_, key: string, value) => ((state[key] = value), true),
    }) as unknown as CanvasRenderingContext2D
    return { ctx, reach }
}
/** Falha se algo foi pintado fora de `box`: seria um rastro ao mover ou apagar o elemento. */
function contained(box: Box, paint: (ctx: CanvasRenderingContext2D) => void) {
    const { ctx, reach } = ruler()
    paint(ctx)
    expect(Number.isFinite(reach.left)).toBe(true)
    expect(box[0]).toBeLessThanOrEqual(reach.left)
    expect(box[1]).toBeLessThanOrEqual(reach.top)
    expect(box[0] + box[2]).toBeGreaterThanOrEqual(reach.right)
    expect(box[1] + box[3]).toBeGreaterThanOrEqual(reach.bottom)
}
const at = (zoom: number) => ({ camera: { x: 0, y: 0, zoom }, grid: initialGrid, view: { width: 800, height: 600 }, map: { width: 2000, height: 2000 } }) as Frame
const zooms = [0.1, 1, 4]
const pool = { get: () => undefined } as unknown as ReturnType<typeof imagePool>
const token = (patch: Partial<View>) =>
    ({ ...newToken({ kind: "npc", name: "Um nome bem comprido para a criatura da mesa", npcId: "n" }, "t", 1, { x: 400, y: 300 }, 1), color: "#ffffff", canMove: true, canFrame: true, ...patch }) as View
const actor: ActorView = {
    id: "a", name: "A", kind: "npc", tokens: ["t"], public: true, edit: true, focus: true, active: true,
    hp: { current: 5, max: 10, temp: 3 }, conditions: ["blinded", "charmed", "deafened", "frightened", "grappled"] as ActorView["conditions"],
}

it.each(zooms)("a peça cabe no próprio limite, com turno, vida, condições, elevação e nome (zoom %d)", (zoom) => {
    const frame = at(zoom)
    for (const size of [0.5, 1, 4])
        for (const rotation of [0, 45, 90])
            for (const circle of [true, false]) {
                const t = token({ size: { width: size, height: size / 2 }, rotation, circle, ring: 20, elevation: 1200, hidden: true, locked: true, missing: false } as Partial<View>)
                contained(tokenBox(t, frame), (ctx) => drawToken(ctx, t, frame, pool, actor))
                contained(selectionBox(t, frame), (ctx) => {
                    drawSelection(ctx, t, frame, true)
                    drawGroupMember(ctx, t, frame)
                    drawAffected(ctx, t, frame)
                })
            }
})
it("cada tipo de desenho cabe no próprio limite, girado e com o traço mais grosso", () => {
    const line = [{ x: 100, y: 100 }, { x: 300, y: 220 }]
    for (const kind of ["pen", "line", "arrow", "rect", "square", "circle", "ellipse", "text", "note"] as const)
        for (const rotation of [0, 30, 200]) {
            const written = kind === "text" || kind === "note",
                points = written ? line.slice(0, 1) : line,
                shape = newShape(kind, points, { rotation, stroke: 40, font: 32, fill: true }, written ? "Primeira linha\nOutra linha, bem maior" : "")!
            expect(shape, kind).toBeTruthy()
            contained(shapeBox(shape), (ctx) => drawShape(ctx, shape))
            for (const zoom of zooms) contained(drawingSelectionBox(shape, at(zoom)), (ctx) => drawDrawingSelection(ctx, shape, at(zoom), true))
        }
})
it.each(zooms)("medidas, apontador e avisos cabem no próprio limite, em qualquer instante da animação (zoom %d)", (zoom) => {
    const frame = at(zoom),
        meta = { memberId: "m", name: "Participante de nome longo", color: "#ffffff" }
    const entries: VisualEntry[] = [
        ...(["pointer", "ping", "focus"] as const).map((kind) => ({ memberId: "m", at: 0, visual: { kind, at: { x: 400, y: 300 } } })),
        ...measureModes.map((mode) => ({
            memberId: "m",
            at: 0,
            visual: { kind: "measure" as const, points: [{ x: 100, y: 100 }, { x: 450, y: 320 }], options: { ...initialOptions, mode } },
        })),
    ]
    for (const entry of entries) for (const now of [0, 600, 5000]) contained(visualBox(frame, entry, meta), (ctx) => drawVisual(ctx, frame, entry, meta, now))
})
