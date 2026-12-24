import { parseState } from "../../analysis/schema"
import type { JournalStateFields } from "../../models/journal"
import type { Evidence } from "../../models/session-analysis"
import { statePrompt } from "./prompts"
import { coded, resolve, type AiStage, type StageInput } from "./stages"

/**
 * Situação atual proposta ao fim da sessão (DND-132): um item por campo. A cena, o local e a situação só saem do que ocorreu; a
 * decisão pendente é, por natureza, algo que ainda não aconteceu, e pode citar um plano do grupo.
 */
type Output = { field: keyof JournalStateFields; text: string; evidence: Evidence[] }[]

export function stateStage({ facts, events }: StageInput): AiStage | null {
    const { list, known } = coded(events)
    if (![...known.values()].some((source) => source.nature === "ocorreu")) return null
    return {
        prompt: statePrompt(facts, list),
        ids: [...known.values()].map((source) => source.evidence),
        parse: (answer): Output | null => {
            const seen = new Set<string>()
            return (
                parseState(answer)?.flatMap(({ field, text, refs }) => {
                    const { sources, evidence } = resolve(refs, known)
                    if (seen.has(field) || !evidence.length || (field !== "pendingDecision" && sources.some((source) => source.nature !== "ocorreu"))) return []
                    seen.add(field)
                    return [{ field, text, evidence }]
                }) ?? null
            )
        },
        drafts: (output) => ({ group: "state", list: (output as Output).map(({ field, text, evidence }) => ({ section: field, identity: field, machine: { text }, evidence, alerts: [] })) }),
    }
}
