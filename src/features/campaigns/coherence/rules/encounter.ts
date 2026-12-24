import { RATING_LABELS, RATINGS } from "../../encounters/constants"
import { targetEvidence, type Context } from "../context"
import { list, quote } from "../text"
import type { Draft } from "../types"

/** O encontro como está montado, comparado à dificuldade que o mestre quer. É estimativa: a conta é a das regras de 2024. */
export function encounter(context: Context): Draft[] {
    const ahead = new Map(context.ahead.map((target) => [target.id, target]))
    return context.encounters.flatMap((row): Draft[] => {
        const target = ahead.get(row.blockId)
        if (!target || row.started) return []
        const own = { key: `encounter:${row.blockId}`, kind: "encounter" as const, root: `encounter:${row.blockId}`, rootTitle: `Encontro ${quote(target.title)}`, entryIds: [], targets: [] }
        const wanted = RATINGS.indexOf(row.target)
        const now = row.rating ? RATINGS.indexOf(row.rating) : -1
        const evidence = (text: string) => [{ ...targetEvidence(context, target, text), kind: "encounter" as const }]
        // Com criaturas sem nível de desafio, só dá para afirmar que passou do limite.
        if (!row.rating || (row.partial && now <= wanted))
            return row.gaps.length ? [{ ...own, nature: "missing", severity: "detail", title: `Não dá para medir ${quote(target.title)}`, text: `Falta ${list(row.gaps)}.`, evidence: evidence(row.rating ? `Pelo menos ${RATING_LABELS[row.rating]}.` : "Dificuldade desconhecida."), suggestion: "Complete as fichas no plano do encontro." }] : []
        const apart = now - wanted
        // Sem uma dificuldade escolhida, só o que passa de Alta merece aviso.
        if (!apart || (!row.declared && row.rating !== "above")) return []
        return [
            {
                ...own,
                nature: row.declared ? "contradiction" : "doubtful",
                severity: Math.abs(apart) > 1 || row.rating === "above" ? "attention" : "detail",
                title: `${quote(target.title)} está ${apart > 0 ? "mais difícil" : "mais fácil"} do que ${row.declared ? "você quer" : "o comum"}`,
                text: `Pela conta das regras, a dificuldade é ${RATING_LABELS[row.rating]}${row.partial ? " ou mais" : ""}. ${row.declared ? `Você escolheu ${RATING_LABELS[row.target]}.` : "Você ainda não escolheu a dificuldade deste encontro."}`,
                evidence: evidence(`Dificuldade ${RATING_LABELS[row.rating]}${row.declared ? `; desejada, ${RATING_LABELS[row.target]}` : ""}.`),
                suggestion: "Abra o encontro para mudar quem participa, o terreno ou a dificuldade desejada.",
            },
        ]
    })
}
