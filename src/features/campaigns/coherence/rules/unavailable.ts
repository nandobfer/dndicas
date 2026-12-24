import { fateOf, isGone, rolesOf, statusEvidence, statusRoot, statusTitle, targetEvidence, whereOf, type Context } from "../context"
import { cites, excuseIn, plainText, quote, sentenceWith, wholeText } from "../text"
import type { Draft } from "../types"
import { clueLost } from "./clue"

/** NPC morto ou desaparecido com papel no que ainda vai ser jogado. */
export function unavailable(context: Context): Draft[] {
    const { entries, ahead } = context
    return ahead.flatMap((target) =>
        rolesOf(target).flatMap((role): Draft[] => {
            const entry = entries.get(role.entryId)
            // A pista que perde todas as fontes tem o seu próprio achado.
            if (!isGone(entry) || (role.source && clueLost(context, target))) return []
            const text = wholeText(target)
            const npc = target.subject.kind === "script" && target.subject.content.kind === "npc"
            // No trecho de um NPC, tudo fala dele, mesmo sem repetir o nome.
            const excuse = npc ? (excuseIn(text.replace(/(^|[.!?…]\s+|\n+)/g, `$1${entry.title}: `), entry)?.replace(`${entry.title}: `, "") ?? null) : excuseIn(text, entry)
            const [dead, person] = [entry.status === "dead", entry.title]
            return [
                {
                    key: `unavailable:${entry.id}:${target.id}`,
                    kind: "unavailable",
                    nature: excuse ? "intentional" : "contradiction",
                    severity: excuse || role.source ? "detail" : dead ? "blocks" : "attention",
                    root: statusRoot(entry),
                    rootTitle: statusTitle(entry),
                    title: `${person} ${role.how} em ${quote(target.title)}`,
                    text: excuse ? `${person} ${fateOf(entry)}, mas o texto parece contar com isso.` : role.source ? `${person} ${fateOf(entry)}. As outras formas de chegar à informação continuam valendo.` : `${whereOf(context, target)} conta com ${person}, que ${fateOf(entry)}.`,
                    evidence: [statusEvidence(entry), targetEvidence(context, target, excuse ?? plainText(role.source?.text ?? sentenceWith(text, (row) => cites(row, entry))))],
                    entryIds: [entry.id],
                    suggestion: excuse ? "Confira se é essa a intenção. Se for, ignore com o motivo." : role.source ? `Troque a fonte por alguém que ainda possa contar.` : `Dê o papel de ${person} a outra pessoa, explique como ${person} está lá, ou corrija a situação no diário.`,
                    adjust: excuse ? `Deixe claro no texto por que ${person} está ali.` : role.source ? "Troque a fonte por outra pessoa ou outro lugar." : `Dê o papel de ${person} a outra pessoa.`,
                    targets: [target.id],
                },
            ]
        }),
    )
}
