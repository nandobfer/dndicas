import { vi } from "vitest"
import { ai as proposer } from "../reconcile/mocks"

/** Leitora de coerência simulada (DND-143). Os ajustes passam pelo mesmo cliente de IA e continuam com a leitora deles. */
type Call = { instructions: string; prompt: string; consumption: { origin: string }; consumptionKey: string; endUser?: string }
export type Stage = "scene" | "npc" | "quest" | "simulation"
const EMPTY: Record<Stage, unknown> = { scene: { people: [], secrets: [] }, npc: { clashes: [] }, quest: { needs: [] }, simulation: { ideas: [] } }
const stageOf = (instructions: string): Stage | null => (instructions.includes('"clashes"') ? "npc" : instructions.includes('"needs"') ? "quest" : instructions.includes('"ideas"') ? "simulation" : instructions.includes('"secrets"') ? "scene" : null)

export const ai = {
    answers: {} as Partial<Record<Stage, (prompt: string) => unknown>>,
    before: null as ((stage: Stage) => unknown) | null,
    generate: vi.fn(async (call: Call) => {
        const stage = stageOf(call.instructions)
        if (!stage) return proposer.generate(call)
        await ai.before?.(stage)
        const answer = ai.answers[stage]?.(call.prompt) ?? EMPTY[stage]
        return { text: typeof answer === "string" ? answer : JSON.stringify(answer) }
    }),
}
export const calls = () => ai.generate.mock.calls.flatMap(([call]) => stageOf(call.instructions) ?? [])
export const promptsOf = (stage: Stage) => ai.generate.mock.calls.filter(([call]) => stageOf(call.instructions) === stage).map(([call]) => call.prompt)
export const stream = { generateAiText: ai.generate }
export { proposer }
export { agent, structurer } from "../divergence/mocks"
