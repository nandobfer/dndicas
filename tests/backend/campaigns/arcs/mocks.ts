import { vi } from "vitest"
import { ai as agent, structurer } from "../chapters/mocks"

/** Leitora do tempo e dos relógios simulada (DND-141). */
type Call = { instructions: string; prompt: string; consumption: { origin: string }; consumptionKey: string; endUser?: string }
export type Stage = "time" | "triggers" | "ideas"
export const ai = {
    answers: {} as Partial<Record<Stage, (prompt: string) => unknown>>,
    before: null as ((stage: Stage) => unknown) | null,
    generate: vi.fn(async ({ instructions, prompt }: Call) => {
        const stage = stageOf(instructions)
        await ai.before?.(stage)
        const answer = ai.answers[stage]?.(prompt) ?? { time: { sessions: [] }, triggers: { hits: [] }, ideas: { ideas: [] } }[stage]
        return { text: typeof answer === "string" ? answer : JSON.stringify(answer) }
    }),
}
const stageOf = (instructions: string): Stage => (instructions.includes('"sessions"') ? "time" : instructions.includes('"hits"') ? "triggers" : "ideas")
export const calls = () => ai.generate.mock.calls.map(([call]) => stageOf(call.instructions))
export const promptsOf = (stage: Stage) => ai.generate.mock.calls.filter(([call]) => stageOf(call.instructions) === stage).map(([call]) => call.prompt)
export const stream = { generateAiText: ai.generate }
export { agent, structurer }
