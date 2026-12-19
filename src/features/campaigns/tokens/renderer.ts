import { portraitInitials } from "@/features/campaign-shared/components/visuals"
import type { Frame } from "../maps/renderer"
import type { View } from "./schema"
import type { imagePool } from "./animation"
import { tokenBounds } from "./geometry"
import { worldToScreen } from "../maps/geometry"
export function inView(t: View, f: Frame) {
    const b = tokenBounds(t, f.grid.size),
        a = worldToScreen(f.camera, b.min),
        z = worldToScreen(f.camera, b.max)
    return z.x >= 0 && z.y >= 0 && a.x <= f.view.width && a.y <= f.view.height
}
export function drawToken(ctx: CanvasRenderingContext2D, t: View, f: Frame, pool: ReturnType<typeof imagePool>) {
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
        const { scale, offsetX, offsetY } = t.framing,
            k = (t.circle ? Math.max : Math.min)(w / img.width, h / img.height) * scale
        ctx.translate(offsetX * w, offsetY * h)
        if (t.flipX) ctx.scale(-1, 1)
        ctx.drawImage(img, (-img.width * k) / 2, (-img.height * k) / 2, img.width * k, img.height * k)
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
        for (const p of [max, { x: t.position.x, y: min.y - 18 * u }]) {
            ctx.beginPath()
            ctx.arc(p.x, p.y, 6 * u, 0, Math.PI * 2)
            ctx.fill()
            ctx.stroke()
        }
    }
}
