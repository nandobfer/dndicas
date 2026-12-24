import { contextOf, type Context } from "./context"
import { blockOf, clue, waysOf } from "./rules/clue"
import { duplicate } from "./rules/duplicate"
import { encounter } from "./rules/encounter"
import { knowledge } from "./rules/knowledge"
import { quest } from "./rules/quest"
import { secret } from "./rules/secret"
import { time } from "./rules/time"
import { unavailable } from "./rules/unavailable"
import { stampOf } from "./text"
import type { CoherenceBase, Draft, Finding } from "./types"

/** A verificação inteira (DND-143): refeita a cada leitura, sem gravar nada e sem custo. Módulo puro. */
const RULES = [unavailable, duplicate, time, clue, quest, encounter, secret, knowledge] as const

/** A IA leu a cena e achou um trecho que explica a presença de quem morreu ou sumiu. */
function justified(context: Context, draft: Draft): Draft {
    const { readings, targets, entries } = context
    if (draft.kind !== "unavailable" || draft.nature !== "contradiction") return draft
    const read = readings.find((row) => row.type === "justifies" && draft.entryIds.includes(row.entryId) && draft.targets.includes(row.targetId))
    if (read?.type !== "justifies") return draft
    // Numa pista, explicar uma forma não conserta outra que dependa da mesma pessoa.
    const target = targets.get(read.targetId)
    if (target && waysOf(target)?.some((way) => way.entryId === read.entryId && blockOf(context, way))) return draft
    return { ...draft, nature: "intentional", severity: "detail", certainty: read.certainty, by: "ai", text: `O texto parece contar com isso: ${read.why}`, evidence: [...draft.evidence.slice(0, 1), { kind: "target", id: read.targetId, label: target ? `Trecho em “${target.title}”` : "Trecho", text: read.quote }], suggestion: "Confira se é essa a intenção. Se for, ignore com o motivo.", adjust: `Deixe claro no texto por que ${entries.get(read.entryId)?.title ?? "essa pessoa"} está ali.` }
}

export function findingsIn(context: Context): Finding[] {
    const drafts = RULES.flatMap((rule) => rule(context)).map((draft) => justified(context, draft))
    return [...new Map(drafts.map((draft) => [draft.key, draft])).values()].map((draft) => ({
        certainty: "sure" as const,
        by: "rule" as const,
        ...draft,
        entryIds: [...new Set(draft.entryIds)],
        targets: [...new Set(draft.targets)].filter((id) => context.targets.get(id)?.hold !== "played"),
        stamp: stampOf(draft.nature, draft.severity, draft.evidence.map(({ kind, id, text }) => [kind, id, text])),
    }))
}
export const checkCoherence = (base: CoherenceBase): Finding[] => findingsIn(contextOf(base))
