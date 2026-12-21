import { daylight, type Ambient } from "../vision/schema"
import type { DiscardSummary, Graph } from "./schema"

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const yes = (v?: boolean) => (v ? "sim" : "não")
const levels: Record<Ambient["level"], string> = { bright: "luz plena", dim: "penumbra", dark: "escuridão" }
const ambientFields: [string, (a: Ambient) => string][] = [
    ["Luz ambiente", (a) => levels[a.level]],
    ["Intensidade da luz", (a) => `${Math.round(a.intensity * 100)}%`],
    ["Cor ambiente", (a) => a.color.toLowerCase()],
    ["Visão compartilhada", (a) => yes(a.shared)],
    ["Névoa manual", (a) => yes(a.manualFog)],
    ["Exploração persistente", (a) => yes(a.persistent)],
]

/** Iluminação e permissão de portas do rascunho que diferem da publicação: o descarte as devolve ao valor publicado. */
export function revertedSettings(draft: Graph, live: Graph): NonNullable<DiscardSummary["settings"]> {
    const from = draft.ambient ?? daylight,
        to = live.ambient ?? daylight
    const list = ambientFields.flatMap(([label, show]) => (show(from) !== show(to) ? [{ label, from: show(from), to: show(to) }] : []))
    if (draft.enabled !== live.enabled)
        list.push({ label: "Jogadores abrem e fecham portas", from: yes(draft.enabled), to: yes(live.enabled) })
    return list
}

/** Linhas da confirmação de descarte: o que se perde, o que volta e o que continua publicado (DND-117). */
export function discardLines(summary?: DiscardSummary) {
    if (!summary) return ["As alterações privadas das barreiras serão perdidas."]
    const lines: string[] = []
    if (summary.map) lines.push(`O mapa da cena volta de ${summary.map.from} para ${summary.map.to}, com a grade anterior.`)
    lines.push(
        summary.walls || summary.doors
            ? `Serão perdidas as diferenças do rascunho em ${count(summary.walls, "parede", "paredes")} e ${count(summary.doors, "porta", "portas")}.`
            : "O rascunho não tem diferenças de paredes e portas em relação à mesa publicada.",
    )
    for (const s of summary.settings ?? []) lines.push(`${s.label} volta de ${s.from} para ${s.to}.`)
    lines.push(
        summary.history
            ? `O histórico privado de desfazer/refazer (${count(summary.history, "entrada", "entradas")}) também será apagado.`
            : "Não há histórico privado de desfazer/refazer a perder.",
    )
    lines.push(
        `Continua publicado: ${count(summary.published.walls, "parede", "paredes")} e ${count(summary.published.doors, "porta", "portas")}.`,
    )
    return lines
}
