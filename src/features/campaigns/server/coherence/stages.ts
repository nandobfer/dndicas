import { npcAnswerSchema, questAnswerSchema, sceneAnswerSchema, simulationAnswerSchema } from "../../coherence/answers"
import { COHERENCE_LIMITS as L, IMPACT_GROUP_LABELS } from "../../coherence/constants"
import { stampOf } from "../../coherence/text"
import type { Reading, SimulationResult } from "../../coherence/types"
import type { CoherenceUnit, NpcUnit, QuestUnit, SceneUnit } from "../../coherence/units"
import type { SimulationIdea } from "../../models/coherence"
import { quoted } from "../arcs/stages"
import { asks, type CoherenceJob } from "./job"
import { npcInstructions, npcPrompt, questInstructions, questPrompt, sceneInstructions, scenePrompt, simulationInstructions, simulationPrompt } from "./prompts"

/** O que a IA lê (DND-143). Um achado sem código conhecido ou sem a citação no texto original é descartado. Nada é gravado aqui. */
const pick = <T>(rows: readonly T[], letter: string, code: string): T | undefined => {
    const at = new RegExp(`^${letter}(\\d+)$`, "i").exec(code)?.[1]
    return at ? rows[Number(at) - 1] : undefined
}
const cut = (text: string) => (text.length > L.quote ? `${text.slice(0, L.quote - 1)}…` : text)
/** A IA nunca afirma: no máximo, é provável. */
const certaintyOf = (confidence: "sure" | "likely" | "unsure"): Reading["certainty"] => (confidence === "unsure" ? "possible" : "likely")

async function readScene(job: CoherenceJob, unit: SceneUnit): Promise<Reading[]> {
    const { people, secrets } = await asks(job)("coherence-scene", sceneAnswerSchema, { instructions: sceneInstructions(job.settings.structurer.instructions), prompt: scenePrompt(unit) })
    return [
        ...people.flatMap((row): Reading[] => {
            const [person, passage] = [pick(unit.people, "P", row.person), pick(unit.passages, "T", row.passage)]
            return person && passage && quoted(row.quote, passage.text) ? [{ type: "justifies", unit: unit.id, entryId: person.entryId, targetId: passage.targetId, quote: cut(row.quote), why: row.why, certainty: certaintyOf(row.confidence) }] : []
        }),
        ...secrets.flatMap((row): Reading[] => {
            const [secret, passage] = [pick(unit.secrets, "S", row.secret), pick(unit.passages, "T", row.passage)]
            return secret && passage?.shared && quoted(row.quote, passage.text) ? [{ type: "secret", unit: unit.id, entryId: secret.entryId, targetId: passage.targetId, quote: cut(row.quote), why: row.why, certainty: certaintyOf(row.confidence) }] : []
        }),
    ]
}
async function readNpc(job: CoherenceJob, unit: NpcUnit): Promise<Reading[]> {
    const { clashes } = await asks(job)("coherence-npc", npcAnswerSchema, { instructions: npcInstructions(job.settings.structurer.instructions), prompt: npcPrompt(unit) })
    return clashes.flatMap((row): Reading[] => {
        const [known, passage] = [pick(unit.known, "K", row.known), pick(unit.passages, "T", row.passage)]
        return known && passage && quoted(row.quote, passage.text) ? [{ type: "knowledge", unit: unit.id, entryId: unit.entryId, knowledgeId: known.knowledgeId, targetId: passage.targetId, quote: cut(row.quote), why: row.why, certainty: certaintyOf(row.confidence) }] : []
    })
}
async function readQuest(job: CoherenceJob, unit: QuestUnit): Promise<Reading[]> {
    const { needs } = await asks(job)("coherence-quest", questAnswerSchema, { instructions: questInstructions(job.settings.structurer.instructions), prompt: questPrompt(unit) })
    return needs.flatMap((row): Reading[] => {
        const [step, person] = [pick(unit.steps, "E", row.step), pick(unit.people, "P", row.person)]
        return step && person ? [{ type: "quest", unit: unit.id, entryId: unit.id.slice("quest:".length), needs: person.entryId, quote: step, why: row.why, certainty: certaintyOf(row.confidence) }] : []
    })
}
export const readUnit = (job: CoherenceJob, unit: CoherenceUnit): Promise<Reading[]> => (unit.kind === "scene" ? readScene(job, unit) : unit.kind === "npc" ? readNpc(job, unit) : readQuest(job, unit))

const impactLines = ({ impacts }: SimulationResult) => impacts.map((row) => `${IMPACT_GROUP_LABELS[row.group]} | ${row.title} | ${row.text}`).join("\n")
/** Muda quando o que a IA leria muda. */
export const simulationStamp = (result: SimulationResult, context: string) => stampOf(result.title, context, impactLines(result))
/** A resposta cita a hipótese, então não fica no registro comum de respostas pagas: só as ideias conferidas são guardadas, na simulação aberta, e saem com ela. */
export async function readSimulation(job: CoherenceJob, result: SimulationResult, context: string): Promise<SimulationIdea[]> {
    const impacts = impactLines(result)
    const { ideas } = await asks(job)("coherence-simulation", simulationAnswerSchema, { instructions: simulationInstructions(job.settings.structurer.instructions), prompt: simulationPrompt(result.title, context, impacts), unstored: true })
    return ideas.flatMap((row) => (quoted(row.quote, [result.title, context, impacts].join("\n")) ? [{ ...row, quote: cut(row.quote) }] : [])).slice(0, 6)
}
