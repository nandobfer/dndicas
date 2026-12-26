import { vi } from "vitest"
import { defaults, type CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { code } from "../structure/mocks"

/** Leitora do final simulada (DND-173): cita o que está no próprio pedido, como a IA faria. */
type Call = { instructions: string; prompt: string; consumption: { origin: string; subject: string }; consumptionKey: string; endUser?: string }
export type Stage = "read" | "write"
const stageOf = (instructions: string): Stage => (instructions.includes("A história terminou.") ? "write" : "read")

export const ai = {
    settings: defaults as CampaignStructurerSettings,
    available: true,
    answers: {} as Partial<Record<Stage, (prompt: string) => unknown>>,
    before: null as ((stage: Stage) => unknown) | null,
    generate: vi.fn(async ({ instructions, prompt }: Call) => {
        const stage = stageOf(instructions)
        await ai.before?.(stage)
        const answer = ai.answers[stage]?.(prompt) ?? {}
        return { text: typeof answer === "string" ? answer : JSON.stringify(answer) }
    }),
}
export const calls = () => ai.generate.mock.calls.map(([call]) => stageOf(call.instructions))
export const promptsOf = (stage: Stage) => ai.generate.mock.calls.filter(([call]) => stageOf(call.instructions) === stage).map(([call]) => call.prompt)
export const stream = { generateAiText: ai.generate }
export const structurer = {
    loadCampaignStructurer: async () => ({ settings: ai.settings, isDefault: false, updatedAt: null }),
    structurerWindow: async () => null,
    structurerAvailability: async () => ({ available: ai.available, reason: null }),
}

export const BRIDGE = "A ponte de Ravena caiu durante a fuga."
export const PACT = "O duque fez um pacto com a lua."
/** Trecho do pedido que conta isto. */
const passage = (prompt: string, text: string) => [...prompt.matchAll(/\[(S\d+)\][^\n]*\n([^[]*)/g)].find(([, , body]) => body!.includes(text))?.[1]
const told = (prompt: string, text: string) => {
    const at = passage(prompt, text)
    return at ? [{ kind: "event", name: "", text, passage: at, quote: text, when: "" }] : []
}
export const tale: typeof ai.answers = {
    read: (prompt) => ({ facts: [...told(prompt, BRIDGE), ...told(prompt, PACT), { kind: "event", name: "", text: "Um dragão queimou a cidade.", passage: "S1", quote: "frase que não existe na fonte", when: "" }] }),
    write: (prompt) => ({
        summary: { title: "O fim da ponte", text: "O grupo fugiu e a ponte caiu.", facts: [code(prompt, BRIDGE)] },
        consequences: [{ title: "Ravena isolada", text: "Ninguém cruza o rio.", facts: [code(prompt, BRIDGE)] }, { title: "O dragão", text: "A cidade queimou.", facts: ["E99"] }],
        npcs: [{ npc: code(prompt, "Duque Varn"), title: "O duque some", text: "Ninguém mais o viu.", facts: [code(prompt, PACT)] }, { npc: "N77", title: "Ninguém", text: "Não está na lista.", facts: [code(prompt, BRIDGE)] }],
        moments: [],
        epilogues: [{ character: code(prompt, "Lia"), title: "Lia volta ao mar", text: "Lia compra um barco.", facts: [] }, { character: code(prompt, "Bruno"), title: "Bruno e o pacto", text: "Bruno guarda o segredo do duque.", facts: [code(prompt, PACT)] }],
    }),
}
export const resetTale = () => {
    ai.available = true
    ai.before = null
    ai.answers = { ...tale }
    ai.settings = { ...defaults, attempts: 2, concurrency: 1, structurer: { ...defaults.structurer, enabled: true, provider: "openai", model: "mestre" } }
}
