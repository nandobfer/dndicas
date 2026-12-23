import { worldToScreen, type Point } from "../../maps/geometry"
import type { Frame } from "../../maps/renderer"
import type { JourneyKind, MarkShape } from "../../atlas/constants"
import { stopNumbers } from "../../atlas/journeys"
import type { AtlasMarkDto, AtlasRouteDto } from "../../atlas/types"

/** O que o canvas desenha sobre o mapa do atlas: áreas, caminhos, rotas e o rascunho. Os pontos são botões HTML, por cima. */
export interface AtlasDrawing {
    marks: readonly AtlasMarkDto[]
    selected: string | null
    routes: readonly (AtlasRouteDto & { color: string; kind: JourneyKind })[]
    draft: { shape: MarkShape; points: readonly Point[]; color: string } | null
}

/** Tudo em pixels da tela: a espessura não muda com o zoom. */
export function drawAtlas(ctx: CanvasRenderingContext2D, { camera }: Pick<Frame, "camera">, { marks, selected, routes, draft }: AtlasDrawing) {
    ctx.save()
    // O contexto chega em pixels da imagem.
    ctx.scale(1 / camera.zoom, 1 / camera.zoom)
    ctx.translate(-camera.x, -camera.y)
    ctx.lineJoin = ctx.lineCap = "round"
    const line = (points: readonly Point[], close = false) => {
        ctx.beginPath()
        points.forEach((point, i) => {
            const { x, y } = worldToScreen(camera, point)
            if (i) ctx.lineTo(x, y)
            else ctx.moveTo(x, y)
        })
        if (close) ctx.closePath()
    }
    const stroke = (color: string, width: number, dash: number[] = []) => {
        ctx.setLineDash(dash)
        ctx.strokeStyle = "rgba(2,6,23,.75)"
        ctx.lineWidth = width + 3
        ctx.stroke()
        ctx.strokeStyle = color
        ctx.lineWidth = width
        ctx.stroke()
        ctx.setLineDash([])
    }
    const fill = (color: string, alpha: number) => {
        ctx.globalAlpha = alpha
        ctx.fillStyle = color
        ctx.fill()
        ctx.globalAlpha = 1
    }
    for (const mark of marks) {
        const chosen = mark.id === selected
        if (mark.shape === "area") {
            line(mark.points, true)
            fill(mark.color, chosen ? 0.35 : 0.18)
            stroke(mark.color, chosen ? 3 : 1.5)
        } else if (mark.shape === "path") {
            line(mark.points)
            stroke(mark.color, chosen ? 5 : 3, [1, 7])
        }
    }
    /** Quantas rotas já numeraram cada parada: os números de rotas diferentes se empilham. */
    const stacked = new Map<string, number>()
    for (const route of routes) {
        // Percorrida: contínua. Planejada: tracejada. A cor nunca é a única pista.
        const dash = route.kind === "planned" ? [10, 8] : []
        for (const points of route.lines) {
            line(points)
            stroke(route.color, 3.5, dash)
        }
        ctx.font = "600 11px system-ui, sans-serif"
        ctx.textAlign = "center"
        ctx.textBaseline = "middle"
        for (const stop of route.stops) {
            const { x, y } = worldToScreen(camera, stop.point)
            const text = stopNumbers(stop.numbers)
            const width = Math.max(18, ctx.measureText(text).width + 10)
            const spot = `${stop.point.x},${stop.point.y}`
            const level = stacked.get(spot) ?? 0
            stacked.set(spot, level + 1)
            // Acima do ponto do lugar, que é HTML e cobriria o número.
            const [left, top] = [x - width / 2, y - 47 - level * 21]
            ctx.beginPath()
            ctx.roundRect(left, top, width, 18, 9)
            ctx.fillStyle = "rgba(2,6,23,.9)"
            ctx.fill()
            ctx.strokeStyle = route.color
            ctx.lineWidth = 2
            ctx.setLineDash(route.kind === "planned" ? [3, 3] : [])
            ctx.stroke()
            ctx.setLineDash([])
            ctx.fillStyle = "#fff"
            ctx.fillText(text, left + width / 2, top + 9.5)
        }
    }
    if (draft?.points.length) {
        if (draft.points.length > 1) {
            line(draft.points, draft.shape === "area")
            if (draft.shape === "area") fill(draft.color, 0.2)
            stroke(draft.color, 2.5, [6, 6])
        }
        for (const point of draft.points) {
            const { x, y } = worldToScreen(camera, point)
            ctx.beginPath()
            ctx.arc(x, y, 5, 0, Math.PI * 2)
            fill(draft.color, 1)
            ctx.strokeStyle = "#020617"
            ctx.lineWidth = 2
            ctx.stroke()
        }
    }
    ctx.restore()
}
