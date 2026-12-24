import { vi } from "vitest"
import { block, ai as agent, structurer } from "../chapters/mocks"
import { code } from "../structure/mocks"

/** Leitora de divergências simulada (DND-133): responde lendo os códigos do próprio pedido, como a IA faria. */
type Call = { instructions: string; prompt: string; consumption: { origin: string }; consumptionKey: string; endUser?: string }
export type Stage = "match" | "effects"
export const ai = {
    answers: {} as Partial<Record<Stage, (prompt: string) => unknown>>,
    before: null as ((stage: Stage, prompt: string) => unknown) | null,
    generate: vi.fn(async ({ instructions, prompt }: Call) => {
        const stage = stageOf(instructions)
        await ai.before?.(stage, prompt)
        return { text: JSON.stringify(ai.answers[stage]?.(prompt) ?? (stage === "match" ? { links: [] } : { effects: [] })) }
    }),
}
const stageOf = (instructions: string): Stage => (instructions.includes('"links"') ? "match" : "effects")
export const calls = () => ai.generate.mock.calls.map(([call]) => stageOf(call.instructions))
export const promptsOf = (stage: Stage) => ai.generate.mock.calls.filter(([call]) => stageOf(call.instructions) === stage).map(([call]) => call.prompt)
export const stream = { generateAiText: ai.generate }
export { agent, structurer }
export const factCode = (prompt: string, title: string) => code(block(prompt, "fatos"), title)
export const itemCode = (prompt: string, title: string) => code(block(prompt, "plano"), title)
