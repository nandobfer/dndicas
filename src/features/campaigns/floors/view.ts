import type { Frame } from "../maps/renderer"
import type { View } from "../tokens/schema"
import { PASSAGE_LABELS, type PassageInput, type PassageView } from "./schema"

/** Texto do botão de travessia. O destino nunca aparece: só se a passagem sobe ou desce. */
export function crossLabel(p: PassageView, owner: boolean) {
    const verb = { up: "subir", down: "descer", level: "atravessar" }[p.toward],
        name = p.toward === "level" ? p.name : `por ${p.name}`
    return p.mode === "request" && !owner ? `Pedir para ${verb} ${name}` : `${verb[0].toUpperCase()}${verb.slice(1)} ${name}`
}
/**
 * Passagens oferecidas agora, com quem pode ir. O jogador vê as que os tokens dele alcançam; o mestre, que alcança com
 * todos, só vê as dos tokens selecionados.
 */
export function crossings(passages: PassageView[] | undefined, items: View[], selection: string[], owner: boolean) {
    return (passages ?? []).flatMap((passage) => {
        const near = items.filter((t) => passage.reach.includes(t.id)),
            picked = near.filter((t) => selection.includes(t.id))
        const chosen = picked.length ? picked : owner ? [] : near.length === 1 ? near : near.filter((t) => t.self)
        return near.length && (chosen.length || !owner) ? [{ passage, near, chosen: chosen.map((t) => t.id) }] : []
    })
}

const glyphs: Record<PassageView["toward"], string> = { up: "↑", down: "↓", level: "↔" }
/** Marcador da passagem no mapa: círculo com a direção e, no aumento normal, o nome. */
export function drawPassage(
    ctx: CanvasRenderingContext2D,
    p: { x: number; y: number; name?: string; kind: PassageInput["kind"]; toward?: PassageView["toward"]; locked?: boolean; secret?: boolean },
    f: Pick<Frame, "camera">,
    active = false,
) {
    const u = 1 / f.camera.zoom,
        r = 13 * u
    ctx.save()
    ctx.translate(p.x, p.y)
    if (p.secret) ctx.setLineDash([4 * u, 3 * u])
    ctx.beginPath()
    ctx.arc(0, 0, r, 0, Math.PI * 2)
    ctx.fillStyle = "#0b1223d9"
    ctx.fill()
    ctx.lineWidth = (active ? 3 : 2) * u
    ctx.strokeStyle = p.locked ? "#94a3b8" : active ? "#fcd34d" : "#7dd3fc"
    ctx.stroke()
    ctx.fillStyle = "#ffffff"
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.font = `bold ${15 * u}px sans-serif`
    ctx.fillText(p.toward ? glyphs[p.toward] : "•", 0, u)
    if (f.camera.zoom >= 0.5) {
        ctx.font = `600 ${11 * u}px sans-serif`
        ctx.lineWidth = 3 * u
        ctx.lineJoin = "round"
        ctx.setLineDash([])
        ctx.strokeStyle = "#0b1223"
        const text = (p.name || PASSAGE_LABELS[p.kind]) + (p.locked ? " · Trancada" : "") + (p.secret ? " · Secreta" : "")
        // O nome dos tokens fica embaixo deles; o da passagem, em cima.
        ctx.strokeText(text, 0, -r - 10 * u, 180 * u)
        ctx.fillText(text, 0, -r - 10 * u, 180 * u)
    }
    ctx.restore()
}
