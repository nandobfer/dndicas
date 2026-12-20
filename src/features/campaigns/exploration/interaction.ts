import type { Point } from "../maps/geometry"
import type { TableTool } from "../table/extensions"
import type { FogShape } from "./schema"

export function gesture(
    kind: FogShape["kind"],
    radius: number,
    map: { width: number; height: number },
    invalidate: () => void,
    begin: () => (shape: FogShape) => void,
) {
    let points: Point[] = []
    let submit: ReturnType<typeof begin> | undefined
    const clamp = (p: Point) => ({ x: Math.max(0, Math.min(map.width, p.x)), y: Math.max(0, Math.min(map.height, p.y)) })
    function cancel() {
        points = []
        submit = undefined
        invalidate()
    }
    function complete() {
        if (!submit) return
        if (kind === "brush") submit({ kind, points, radius })
        else if (points.length >= (kind === "rect" ? 2 : 3)) submit({ kind, points })
        cancel()
    }
    function move(p: Point) {
        if (!points.length) return
        if (kind === "rect") points[1] = clamp(p)
        if (kind === "brush" && points.length < 512) points.push(clamp(p))
        invalidate()
    }
    const tool: TableTool = {
        priority: true,
        cancel,
        move,
        start(p) {
            if (kind !== "polygon") points = []
            if (!points.length) submit = begin()
            if (points.length < 128) points.push(clamp(p))
            invalidate()
            return true
        },
        finish(p) {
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
