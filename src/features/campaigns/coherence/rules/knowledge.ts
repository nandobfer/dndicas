import { KNOWLEDGE_STANCE_LABELS } from "../../journal/knowledge"
import { targetEvidence, type Context } from "../context"
import { plainText, quote } from "../text"
import type { Draft } from "../types"

/** O que o NPC sabe no diário contra o que ele diz e faz no roteiro. Só a leitura da IA compara textos: aqui se confere se ela ainda vale. */
export function knowledge(context: Context): Draft[] {
    return context.readings.flatMap((row): Draft[] => {
        if (row.type !== "knowledge") return []
        const entry = context.entries.get(row.entryId)
        const known = context.knowledge.find((item) => item.id === row.knowledgeId)
        const stance = known?.npcs.find((npc) => npc.entryId === row.entryId)
        const target = context.ahead.find((item) => item.id === row.targetId)
        if (!entry || !known || !stance || !target) return []
        // Quem só acredita ou suspeita pode agir de mais de um jeito.
        const loose = stance.stance === "believes" || stance.stance === "suspects" || known.shown !== "confirmed" || known.truth === "unknown"
        return [
            {
                key: `knowledge:${entry.id}:${known.id}:${target.id}`,
                kind: "knowledge",
                nature: loose ? "doubtful" : "contradiction",
                severity: loose ? "detail" : "attention",
                certainty: row.certainty,
                by: "ai",
                root: `knowledge:${entry.id}`,
                rootTitle: `O que ${entry.title} sabe`,
                title: `${entry.title} age como se soubesse outra coisa em ${quote(target.title)}`,
                text: row.why,
                evidence: [{ kind: "knowledge", id: known.id, label: `${KNOWLEDGE_STANCE_LABELS[stance.stance]}, sobre ${quote(context.entries.get(known.entryId)?.title ?? "")}`, text: [plainText(known.text), stance.note].filter(Boolean).join(" ") }, targetEvidence(context, target, row.quote)],
                entryIds: [entry.id, known.entryId],
                suggestion: "Ajuste o que ele sabe ou como age. Se ele estiver mentindo de propósito, ignore com o motivo.",
                adjust: "Ajuste o que ele sabe ou como age, para os dois combinarem.",
                targets: [target.id],
            },
        ]
    })
}
