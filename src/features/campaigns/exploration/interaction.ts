import type { Point } from "../maps/geometry"
import type { TableTool } from "../table/extensions"
import type { Draft } from "../table/touch"
import type { FogShape } from "./schema"

export function gesture(
    kind: FogShape["kind"],
    radius: number,
    map: { width: number; height: number },
    invalidate: () => void,
    begin: () => (shape: FogShape) => void,
    onDraft?: (draft: Draft | undefined) => void,
) {
    let points: Point[] = [],
        // Polígono feito no toque: a ponta que acompanha o dedo só vira ponto ao soltar.
        touched = false,
        floating = false,
        fresh = false
    let submit: ReturnType<typeof begin> | undefined
    const clamp = (p: Point) => ({ x: Math.max(0, Math.min(map.width, p.x)), y: Math.max(0, Math.min(map.height, p.y)) })
    function cancel() {
        points = []
        submit = undefined
        if (touched) onDraft?.(undefined)
        touched = floating = false
        invalidate()
    }
    function report() {
        if (!touched) return
        const fixed = points.length - Number(floating)
        onDraft?.({ points: fixed, floating, ready: fixed >= 3, undo, finish: complete, cancel })
    }
    function undo() {
        if (points.length - Number(floating) <= 1) return cancel()
        points.splice(floating ? -2 : -1, 1)
        report()
        invalidate()
    }
    function drop() {
        if (floating) points.pop()
        floating = false
    }
    function complete() {
        if (!submit) return
        drop()
        if (kind === "brush") submit({ kind, points, radius })
        else if (points.length >= (kind === "rect" ? 2 : 3)) submit({ kind, points })
        cancel()
    }
    function move(p: Point) {
        if (!points.length) return
        if (kind === "rect") points[1] = clamp(p)
        if (kind === "polygon" && floating) points[points.length - 1] = clamp(p)
        if (kind === "brush" && points.length < 512) points.push(clamp(p))
        invalidate()
    }
    const tool: TableTool = {
        priority: true,
        hold: () => false,
        cancel,
        move,
        interrupt() {
            if (touched) cancel()
        },
        pause() {
            if (kind !== "polygon" || fresh) return cancel()
            drop()
            report()
            invalidate()
        },
        start(p, e) {
            // Um toque curto não tem os dois cantos do retângulo.
            if (e.intent === "tap" && kind === "rect") return true
            if (kind !== "polygon") points = []
            if (!points.length) submit = begin()
            fresh = !points.length
            const drag = e.intent === "drag" && kind === "polygon"
            if (points.length < 128 && (fresh || !drag)) points.push(clamp(p))
            if (e.intent && kind === "polygon") {
                touched = true
                if (drag && points.length < 128) {
                    points.push(clamp(p))
                    floating = true
                }
                report()
            }
            invalidate()
            return true
        },
        finish(p) {
            if (floating) {
                move(p)
                floating = false
                report()
            }
            fresh = false
            if (points.length && kind !== "polygon") {
                move(p)
                complete()
            }
        },
        key(e) {
            if (e.key === "Escape") cancel()
            else if (e.key === "Enter" && kind === "polygon") complete()
            else return false
            return true
        },
    }
    function draw(ctx: CanvasRenderingContext2D, hide: boolean) {
        if (!points.length) return
        const [a, b] = points
        ctx.fillStyle = ctx.strokeStyle = hide ? "#f87171" : "#34d399"
        ctx.globalAlpha = 0.55
        ctx.beginPath()
        ctx.lineCap = ctx.lineJoin = "round"
        ctx.lineWidth = kind === "brush" ? 2 * radius : 3
        if (kind === "rect" && b) ctx.rect(a.x, a.y, b.x - a.x, b.y - a.y)
        else {
            ctx.moveTo(a.x, a.y)
            for (const p of points) ctx.lineTo(p.x, p.y)
        }
        if (kind !== "brush") ctx.fill("evenodd")
        ctx.stroke()
    }
    return { tool, draw, complete }
}
