import { vi } from "vitest"
import { defaults, type CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { code } from "../structure/mocks"

/** Leitora do histórico simulada (DND-145): responde lendo os códigos do próprio pedido, como a IA faria. */
type Call = { instructions: string; prompt: string; consumption: { origin: string; subject: string }; consumptionKey: string; endUser?: string }
export type Stage = "read" | "outline" | "events" | "identities" | "relate" | "future"
const MARKS: [Stage, string][] = [
    ["read", "liste os fatos:"],
    ["outline", "Organize os fatos de uma campanha"],
    ["events", "Escreva os acontecimentos de cada sessão"],
    ["identities", "Diga quem é quem"],
    ["relate", "Compare o que aconteceu"],
    ["future", "O mestre confirmou até onde"],
]
const stageOf = (instructions: string) => MARKS.find(([, mark]) => instructions.includes(mark))![0]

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
    structurerAvailability: async () => ({ available: ai.available, reason: null }),
}

export const DIARY = `Sessão de 12/03/2024. O grupo chegou a Ravena e conheceu o Duque Varn.
Na noite seguinte a ponte de Ravena caiu durante a fuga. O Duque morreu na queda.
Verão de 2025. Mira entregou o amuleto de prata ao grupo.`
export const RECAP = "Resumo antigo: o Duque sobreviveu à queda da ponte."
export const BOOK = "No livro, o Duque Varn governa até o fim da aventura."

const fact = (kind: string, name: string, text: string, quote: string, when = "") => ({ kind, name, text, quote, when, passage: "S1" })
const TOLD: [string, ReturnType<typeof fact>[]][] = [
    [
        "Sessão de 12/03/2024",
        [
            fact("event", "Ravena", "O grupo chegou a Ravena.", "O grupo chegou a Ravena e conheceu o Duque Varn", "12/03/2024"),
            fact("npc", "Duque Varn", "O Duque Varn recebeu o grupo.", "conheceu o Duque Varn"),
            fact("event", "", "A ponte de Ravena caiu.", "a ponte de Ravena caiu durante a fuga"),
            fact("npc", "O Duque", "O Duque morreu na queda.", "O Duque morreu na queda"),
            fact("event", "Mira", "Mira entregou o amuleto de prata.", "Mira entregou o amuleto de prata ao grupo", "Verão de 2025"),
            fact("npc", "Mira", "Mira ajuda o grupo.", "Mira entregou o amuleto"),
            fact("event", "", "Um dragão queimou a cidade.", "frase que não existe na fonte"),
            // A data que não está no trecho não vale.
            fact("state", "", "O grupo está em Ravena.", "O grupo chegou a Ravena", "01/01/2020"),
        ],
    ],
    ["Resumo antigo", [fact("event", "O Duque", "O Duque sobreviveu à queda.", "o Duque sobreviveu à queda da ponte")]],
    ["No livro", [fact("npc", "Duque Varn", "O Duque governa até o fim.", "o Duque Varn governa até o fim da aventura"), fact("npc", "Estrahd", "Estrahd manda em tudo.", "não está no livro")]],
]
const has = (prompt: string, text: string) => (code(prompt, text) === "N999" ? [] : [code(prompt, text)])

export const story: typeof ai.answers = {
    read: (prompt) => ({ facts: TOLD.find(([mark]) => prompt.includes(mark))?.[1] ?? [] }),
    outline: (prompt) => ({
        sessions: [
            { is: null, title: "Chegada a Ravena", summary: "O grupo chega à cidade.", facts: [code(prompt, "O grupo chegou a Ravena")], date: code(prompt, "O grupo chegou a Ravena") },
            { is: null, title: "A queda da ponte", summary: "A ponte cai.", facts: [code(prompt, "A ponte de Ravena caiu"), code(prompt, "morreu na queda"), ...has(prompt, "sobreviveu à queda"), code(prompt, "dragão queimou")], date: null },
            { is: null, title: "O amuleto", summary: "Mira ajuda.", facts: [code(prompt, "amuleto de prata")], date: code(prompt, "amuleto de prata") },
        ],
        contradictions: has(prompt, "sobreviveu à queda").length ? [{ topic: "O Duque morreu?", reason: "As fontes discordam.", a: { text: "O Duque morreu na queda.", facts: [code(prompt, "morreu na queda")] }, b: { text: "O Duque sobreviveu.", facts: has(prompt, "sobreviveu à queda") } }] : [],
        point: { title: "Ravena, depois da queda", text: "O grupo descansa em Ravena.", facts: [code(prompt, "O grupo está em Ravena")], loose: [{ text: "Quem derrubou a ponte?", facts: [code(prompt, "A ponte de Ravena caiu")] }] },
    }),
    events: (prompt) => {
        const session = (title: string) => /\[(J\d+)\]/.exec(prompt.split("\n").find((line) => line.startsWith("[J") && line.includes(title)) ?? "")?.[1] ?? "J99"
        const known = (title: string) => /^(Y\d+) \|/.exec(prompt.split("\n").find((line) => /^Y\d+ \|/.test(line) && line.includes(title)) ?? "")?.[1] ?? null
        const event = (at: string, title: string, text: string, mark: string, involved: string[] = []) => (has(prompt, mark).length ? [{ session: session(at), is: known(title), title, text, facts: has(prompt, mark), involved, deduced: false }] : [])
        return {
            events: [
                ...event("Chegada", "O grupo chega a Ravena", "O grupo chegou a Ravena.", "O grupo chegou a Ravena", ["Duque Varn"]),
                ...event("A queda da ponte", "A ponte cai", "A ponte caiu durante a fuga.", "A ponte de Ravena caiu"),
                ...event("A queda da ponte", "O Duque morre", "O Duque morreu na queda.", "morreu na queda", ["O Duque"]),
                ...event("A queda da ponte", "O Duque sobrevive", "O Duque sobreviveu à queda.", "sobreviveu à queda", ["O Duque"]),
                ...event("A queda da ponte", "O dragão", "Um dragão queimou a cidade.", "dragão queimou"),
                ...event("O amuleto", "Mira entrega o amuleto", "Mira deu o amuleto de prata.", "amuleto de prata", ["Mira"]),
            ],
        }
    },
    identities: (prompt) => {
        const row = (name: string, over: Record<string, unknown> = {}) => ({ code: code(prompt, name), kind: "npc", is: null, same: null, text: "", facts: [], reason: "", ...over })
        const known = (name: string) => (/<registros>([\s\S]*?)<\/registros>/.exec(prompt)?.[1] ?? "").split("\n").find((line) => line.includes(name))?.split(" | ")[0] ?? null
        return {
            names: [
                row("Duque Varn", { is: known("Duque Varn"), text: "Senhor de Ravena.", facts: [code(prompt, "recebeu o grupo")] }),
                row("| O Duque", { same: code(prompt, "Duque Varn"), reason: "Só há um duque nas fontes.", facts: [code(prompt, "morreu na queda")] }),
                row("Mira", { text: "Ajuda o grupo.", facts: [code(prompt, "Mira ajuda")] }),
            ],
        }
    },
    relate: (prompt) => {
        const node = (title: string) => (has(prompt, title).length ? code(prompt, title) : null)
        return { links: [{ item: code(prompt, "| A ponte cai |"), node: node("Travessia da ponte"), reason: "", facts: [] }, { item: code(prompt, "O Duque morre"), node: null, reason: "No livro ele vive até o fim.", facts: has(prompt, "governa até o fim") }], current: node("Capítulo da cripta") }
    },
    future: (prompt) => (/<proxima-sessao-planejada>\s*\S/.test(prompt) && !prompt.includes("<proxima-sessao-planejada>\n—") && prompt.includes("Noite da cripta") ? { changes: "O Duque não está mais lá." } : { chapters: [{ title: "Quem derrubou a ponte", text: "O grupo investiga." }], next: { title: "Os escombros", text: "O grupo desce ao rio." } }),
}

export const resetHistory = () => {
    ai.available = true
    ai.before = null
    ai.answers = { ...story }
    ai.settings = { ...defaults, attempts: 2, concurrency: 1, structurer: { ...defaults.structurer, enabled: true, provider: "openai", model: "mestre" } }
}
