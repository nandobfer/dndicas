import { at, span, wallsOf } from "./geometry"
import type { Graph, Projection, Segment } from "./schema"
import type { Point } from "../maps/geometry"

export function drawBarriers(
    ctx: CanvasRenderingContext2D,
    zoom: number,
    view: Projection,
    g: Graph | undefined,
    selected: string,
    points: Point[],
) {
    const line = ({ a, b }: Segment, color: string, width: number) => {
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.lineWidth = width / zoom
        ctx.strokeStyle = color
        ctx.stroke()
    }
    ctx.save()
    ctx.lineCap = "round"
    ctx.shadowColor = "#020617"
    ctx.shadowBlur = 3
    let doors = view.doors
    if (g) {
        const walls = wallsOf(g),
            voids = new Set(g.walls.filter((w) => w.void).map((w) => w.id))
        for (const [id, s] of walls) {
            line(s, "#0f172a", 7)
            // A beirada de um vazio só impede a passagem.
            if (voids.has(id)) ctx.setLineDash([8 / zoom, 6 / zoom])
            line(s, id === selected ? "#fbbf24" : voids.has(id) ? "#fb923c" : "#67e8f9", 3)
            ctx.setLineDash([])
        }
        for (const v of g.vertices) {
            ctx.beginPath()
            ctx.arc(v.x, v.y, 5 / zoom, 0, Math.PI * 2)
            ctx.fillStyle = v.id === selected ? "#fbbf24" : "white"
            ctx.fill()
        }
        doors = g.doors.map((d) => ({ ...d, ...span(walls.get(d.wall)!, d) }))
    }
    for (const d of doors) {
        const color = d.open ? "#4ade80" : "#fb4949",
            p = at(d, 0.5)
        line(d, d.id === selected ? "#fde047" : "#020617", 9)
        line(d, color, 5)
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.scale(1 / zoom, 1 / zoom)
        ctx.fillStyle = "#0f172a"
        ctx.beginPath()
        ctx.arc(0, 0, 13, 0, Math.PI * 2)
        ctx.fill()
        ctx.strokeStyle = color
        ctx.lineWidth = 2
        ctx.strokeRect(-5, -7, 10, 14)
        if (d.open) {
            ctx.beginPath()
            ctx.moveTo(-5, -7)
            ctx.lineTo(1, -4)
            ctx.lineTo(1, 10)
            ctx.lineTo(-5, 7)
            ctx.stroke()
        } else {
            ctx.fillStyle = color
            ctx.fillRect(1, 0, 2, 2)
        }
        const secret = view.graph?.doors.find((o) => o.id === d.id)?.secret
        if (d.locked || secret) {
            ctx.font = "bold 11px sans-serif"
            ctx.textAlign = "center"
            ctx.fillStyle = "white"
            ctx.fillText([secret ? "Secreta" : "", d.locked ? "Trancada" : ""].filter(Boolean).join(" · "), 0, -16)
        }
        ctx.restore()
    }
    ctx.setLineDash([6 / zoom, 4 / zoom])
    points.slice(1).forEach((b, i) => line({ a: points[i], b }, "#fde047", 4))
    ctx.restore()
}
