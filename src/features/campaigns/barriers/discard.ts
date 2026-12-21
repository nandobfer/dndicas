import type { DiscardSummary } from "./schema"

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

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
