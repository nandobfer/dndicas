import { elevationLabel } from "../floors/schema"
import { portraitInitials } from "@/features/campaign-shared/components/visuals"
import type { Frame } from "../maps/renderer"
import { boxOf, type Box } from "../maps/invalidation"
import type { View } from "./schema"
import type { imagePool } from "./animation"
import { framedImage, resizeHandle, tokenBounds } from "./geometry"
import { worldToScreen } from "../maps/geometry"
export function inView(t: View, f: Frame) {
    const b = tokenBounds(t, f.grid.size),
        a = worldToScreen(f.camera, b.min),
        z = worldToScreen(f.camera, b.max)
    return z.x >= 0 && z.y >= 0 && a.x <= f.view.width && a.y <= f.view.height
}
/** Tudo o que `drawToken` pinta: contorno, turno, vida, condições, elevação e nome, cada um com a largura máxima. */
export function tokenBox(t: View, f: Pick<Frame, "grid" | "camera">): Box {
    const { min, max } = tokenBounds(t, f.grid.size),
        u = 1 / f.camera.zoom,
        rim = (16 + t.ring) * u,
        w = (t.size.width * f.grid.size) / 2,
        h = (t.size.height * f.grid.size) / 2,
        { x, y } = t.position,
        wide = Math.max(x - min.x + rim, w + 80 * u, 96 * u),
        top = Math.max(y - min.y + rim, h + 40 * u),
        low = Math.max(max.y - y + rim, h + 30 * u)
    return [x - wide, y - top, 2 * wide, top + low]
}
/** Contornos de seleção, de grupo e de ação, com as alças. */
export function selectionBox(t: View, f: Pick<Frame, "grid" | "camera">): Box {
    const { min, max } = tokenBounds(t, f.grid.size)
    return boxOf([min, max], 28 / f.camera.zoom)
}
import {drawCombat} from './combat-renderer'
export function drawToken(ctx: CanvasRenderingContext2D, t: View, f: Frame, pool: ReturnType<typeof imagePool>,actor?:import('../combat/schema').ActorView) {
    const w = t.size.width * f.grid.size,
        h = t.size.height * f.grid.size,
        u = 1 / f.camera.zoom,
        img = pool.get(t)
    const secret = t.hidden || t.layer === "master"
    ctx.save()
    ctx.translate(t.position.x, t.position.y)
    ctx.save()
    ctx.rotate((t.rotation * Math.PI) / 180)
    if (secret) ctx.globalAlpha = 0.55
    ctx.beginPath()
    if (t.circle) ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2)
    else ctx.rect(-w / 2, -h / 2, w, h)
    ctx.save()
    ctx.clip()
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    if (img) {
        const { x, y, width, height } = framedImage(w, h, img, t.circle, t.framing)
        ctx.translate(x, y)
        if (t.flipX) ctx.scale(-1, 1)
        ctx.drawImage(img, -width / 2, -height / 2, width, height)
    } else {
        ctx.fillStyle = "#19263b"
        ctx.fill()
        ctx.fillStyle = t.color
        ctx.font = `bold ${Math.min(w, h) * 0.37}px sans-serif`
        if (t.kind === "pseudo") {
            ctx.rotate(Math.PI / 4)
            ctx.fillRect(-w * 0.16, -h * 0.16, w * 0.32, h * 0.32)
        } else ctx.fillText(portraitInitials(t.name), 0, 0)
    }
    ctx.restore()
    if (secret) ctx.setLineDash([5 * u, 4 * u])
    ctx.strokeStyle = t.color
    if (t.ring && t.circle) {
        ctx.lineWidth = Math.min(t.ring * u, w / 6)
        ctx.stroke()
    }
    ctx.restore()
    if(actor&&!t.missing)drawCombat(ctx,actor,w,h,u,t.circle,t.rotation)
    if (t.elevation) {
        const text = elevationLabel(t.elevation, f.grid.unit)
        ctx.font = `700 ${11 * u}px sans-serif`
        ctx.textAlign = "center"
        ctx.textBaseline = "middle"
        const wide = ctx.measureText(text).width + 8 * u
        ctx.fillStyle = "#0b1223e6"
        ctx.fillRect(w / 2 - wide / 2, h / 2 - 9 * u, wide, 16 * u)
        ctx.fillStyle = "#7dd3fc"
        ctx.fillText(text, w / 2, h / 2 - u)
        ctx.textBaseline = "alphabetic"
    }
    if (t.layer === "creatures" || secret || t.locked || t.missing) {
        ctx.textAlign = "center"
        ctx.font = `600 ${12 * u}px sans-serif`
        const text = (secret ? "Privado · " : "") + (t.locked ? "Fixo · " : "") + t.name + (t.missing ? " · sem vínculo" : "")
        ctx.lineWidth = 4 * u
        ctx.strokeStyle = "#0b1223"
        ctx.lineJoin = "round"
        ctx.strokeText(text, 0, h / 2 + 16 * u, 180 * u)
        ctx.fillStyle = "#fff"
        ctx.fillText(text, 0, h / 2 + 16 * u, 180 * u)
    }
    ctx.restore()
}
export function drawSelection(ctx: CanvasRenderingContext2D, t: View, f: Frame, handles: boolean) {
    const { min, max } = tokenBounds(t, f.grid.size),
        u = 1 / f.camera.zoom
    ctx.strokeStyle = "#7dd3fc"
    ctx.lineWidth = 2 * u
    ctx.strokeRect(min.x, min.y, max.x - min.x, max.y - min.y)
    if (handles) {
        ctx.fillStyle = "#fff"
        for (const p of [resizeHandle(t, f.grid.size), { x: t.position.x, y: min.y - 18 * u }]) {
            ctx.beginPath()
            ctx.arc(p.x, p.y, 6 * u, 0, Math.PI * 2)
            ctx.fill()
            ctx.stroke()
        }
    }
}
/** Contorno tracejado dos membros do grupo da seleção, por fora do contorno de selecionado. */
export function drawGroupMember(ctx: CanvasRenderingContext2D, t: View, f: Frame) {
    const { min, max } = tokenBounds(t, f.grid.size),
        u = 1 / f.camera.zoom,
        gap = 5 * u
    ctx.save()
    ctx.setLineDash([6 * u, 4 * u])
    ctx.strokeStyle = "#fbbf24"
    ctx.lineWidth = 2 * u
    ctx.strokeRect(min.x - gap, min.y - gap, max.x - min.x + 2 * gap, max.y - min.y + 2 * gap)
    ctx.restore()
}
/** Tokens que a ação em foco no menu vai mudar: contorno cheio com borda escura, legível sobre qualquer mapa. */
export function drawAffected(ctx: CanvasRenderingContext2D, t: View, f: Frame) {
    const { min, max } = tokenBounds(t, f.grid.size),
        u = 1 / f.camera.zoom,
        gap = 6 * u
    ctx.save()
    ctx.setLineDash([])
    for (const [color, width] of [
        ["#0f172a", 6],
        ["#fbbf24", 3],
    ] as const) {
        ctx.strokeStyle = color
        ctx.lineWidth = width * u
        ctx.strokeRect(min.x - gap, min.y - gap, max.x - min.x + 2 * gap, max.y - min.y + 2 * gap)
    }
    ctx.restore()
}
/** Valor do gesto das alças junto do cursor, no estilo do rótulo dos cursores. */
export function drawGestureHint(ctx: CanvasRenderingContext2D, hint: { point: { x: number; y: number }; text: string }, f: Frame) {
    ctx.save()
    ctx.translate(hint.point.x, hint.point.y)
    ctx.scale(1 / f.camera.zoom, 1 / f.camera.zoom)
    ctx.font = "bold 13px sans-serif"
    ctx.textAlign = "left"
    ctx.textBaseline = "middle"
    ctx.fillStyle = "#121521"
    ctx.fillRect(16, 16, ctx.measureText(hint.text).width + 12, 22)
    ctx.fillStyle = "white"
    ctx.fillText(hint.text, 22, 27)
    ctx.restore()
}
