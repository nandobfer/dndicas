import type { ActorView } from "../combat/schema"
import { conditions } from "../combat/schema"
export function drawCombat(
    ctx: CanvasRenderingContext2D,
    a: ActorView,
    w: number,
    h: number,
    u: number,
    circle: boolean,
    rotation: number,
) {
    ctx.save()
    if (a.active) {
        ctx.save()
        ctx.rotate((rotation * Math.PI) / 180)
        ctx.beginPath()
        ctx.strokeStyle = "#fcd34d"
        ctx.lineWidth = 3 * u
        ctx.setLineDash([9 * u, 3 * u])
        if (circle) ctx.ellipse(0, 0, w / 2 + 8 * u, h / 2 + 8 * u, 0, 0, 2 * Math.PI)
        else ctx.rect(-w / 2 - 8 * u, -h / 2 - 8 * u, w + 16 * u, h + 16 * u)
        ctx.stroke()
        ctx.restore()
    }
    const hp = a.hp,
        y = -h / 2 - 6 * u
    if (hp || a.band) {
        ctx.fillStyle = "#111827"
        ctx.fillRect(-w / 2 - u, y - u, w + 2 * u, 7 * u)
        ctx.fillStyle =
            a.band === "Caído"
                ? "#64748b"
                : a.band === "Muito ferido" || (hp && hp.current * 2 <= hp.max)
                  ? "#f43f5e"
                  : a.band === "Ferido"
                    ? "#fbbf24"
                    : "#34d399"
        ctx.fillRect(-w / 2, y, hp ? w * Math.min(1, hp.current / hp.max) : w, 5 * u)
        if (hp?.temp) {
            ctx.fillStyle = "#22d3ee"
            ctx.fillRect(-w / 2, y, w * Math.min(1, hp.temp / hp.max), 2 * u)
        }
    }
    const label = [a.focus ? "◈" : "", ...a.conditions.map((k) => conditions[k].slice(0, 3))].filter(Boolean).join(" ")
    if (label) {
        ctx.font = `bold ${11 * u}px sans-serif`
        ctx.textAlign = "center"
        ctx.strokeStyle = "#111827"
        ctx.lineWidth = 3 * u
        ctx.fillStyle = "white"
        ctx.strokeText(label, 0, y - 4 * u, w + 24 * u)
        ctx.fillText(label, 0, y - 4 * u, w + 24 * u)
    }
    ctx.restore()
}
