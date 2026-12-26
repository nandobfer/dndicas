import { vi } from "vitest"
import { AiConsumption } from "@/lib/db/models/AiConsumption"

/** Quem escreve os personagens (DND-170), simulado: responde lendo os códigos do próprio pedido, como a IA faria. */
interface Call {
    instructions: string
    prompt: string
    consumption: { origin: string; subject: string }
    consumptionKey: string
    dispatch?: () => Promise<void>
}
export type Stage = "group" | "concept" | "swap" | "sheet" | "story" | "guide"
const MARKS: [Stage, string][] = [
    ["group", "decida só a composição do grupo"],
    ["concept", "Você dá nome e apresentação pública"],
    ["swap", "não vale mais no catálogo"],
    ["sheet", "Você monta a ficha"],
    ["story", "Você escreve a parte pública"],
    ["guide", "Você escreve o guia"],
]
const stageOf = (instructions: string) => MARKS.find(([, mark]) => instructions.includes(mark))![0]

/** Código que a lista do pedido deu a este nome. */
export const code = (prompt: string, prefix: string, name: string) => new RegExp(`^(${prefix}\\d+) ${name}(?: \\(|$)`, "m").exec(prompt)?.[1] ?? `${prefix}999`
const nameOf = (prompt: string) => /^Nome: (.+)$/m.exec(prompt)![1]!
const asked = (prompt: string) => Number(/Crie exatamente (\d+)/.exec(prompt)![1])

export const SECRET = "Brann jurou lealdade ao vampiro."
export const HOLDER = { motivation: "Quer salvar o irmão.", knowledge: "Conhece a passagem do poço.", secrets: "Deve dinheiro ao duque.", roleplay: "Fale pouco.", combat: "Fique na frente e use a espada." }
export const MASTER = { ties: "Não sabe que o irmão morreu.", notes: "Mostre o anel dele na cripta." }
const CAST = [
    { name: "Brann", class: "Guerreiro", role: "defender", secret: SECRET },
    { name: "Lia", class: "Mago", role: "controller", secret: "" },
    { name: "Teo", class: "Guerreiro", role: "striker", secret: "" },
    { name: "Nara", class: "Mago", role: "support", secret: "" },
    { name: "Ivo", class: "Guerreiro", role: "defender", secret: "" },
]
export const fighter = (prompt: string) => ({
    atributos: { "Força": 15, "Destreza": 13, "Constituição": 14, "Inteligência": 8, "Sabedoria": 12, Carisma: 10 },
    bonus: { "Força": 2, "Constituição": 1 },
    escolhas: {
        periciasClasse: ["Percepção", "Sobrevivência"],
        estiloLuta: code(prompt, "T", "Defesa"),
        ...(prompt.includes("Nível: 3") ? { subclasse: code(prompt, "U", "Campeão") } : {}),
        equipamento: [
            { item: code(prompt, "I", "Espada longa"), equipado: true },
            { item: code(prompt, "I", "Cota de malha"), equipado: true },
        ],
        idiomas: ["Comum"],
    },
})
const wizard = (prompt: string) => ({
    atributos: { "Força": 8, "Destreza": 14, "Constituição": 13, "Inteligência": 15, "Sabedoria": 12, Carisma: 10 },
    bonus: { "Destreza": 2, "Constituição": 1 },
    escolhas: {
        periciasClasse: ["Arcanismo", "Investigação"],
        truques: [code(prompt, "S", "Raio de Fogo"), code(prompt, "S", "Luz")],
        magias: [code(prompt, "S", "Mísseis Mágicos"), code(prompt, "S", "Escudo Arcano")],
        equipamento: [{ item: code(prompt, "I", "Pacote de Aventureiro") }],
        idiomas: ["Comum"],
    },
})
type Answers = Record<Stage, (prompt: string) => unknown>
const story: Answers = {
    group: (prompt) => ({
        members: CAST.slice(0, asked(prompt)).map((row) => ({ role: row.role, secret: row.secret, race: code(prompt, "R", "Humano"), class: code(prompt, "C", row.class), origin: code(prompt, "O", "Soldado") })),
    }),
    swap: (prompt) => ({ race: code(prompt, "R", "Elfo"), concept: "Elfa da muralha.", hook: "Procura a cripta." }),
    concept: (prompt) => ({
        members: CAST.slice(0, asked(prompt)).map((row, i, all) => ({
            name: row.name,
            concept: `${row.name}, sempre alerta.`,
            hook: `${row.name} procura a cripta.`,
            relations: all.length > 1 ? [{ name: all[(i + 1) % all.length]!.name, text: "Viajam juntos." }] : [],
        })),
    }),
    sheet: (prompt) => (prompt.includes("Classe: Mago") ? wizard(prompt) : fighter(prompt)),
    story: (prompt) => ({ history: `${nameOf(prompt)} serviu na muralha. (${ai.take})`, personalityTraits: "Calmo.", ideals: "Dever.", bonds: "A vila.", flaws: "Teimoso.", appearance: "Alto e grisalho.", age: "40 anos", hook: "Procura a cripta.", relations: [], look: "Homem alto, grisalho, de cota de malha." }),
    guide: () => ({ ...HOLDER, ...MASTER }),
}
export const ai = {
    answers: { ...story },
    /** Muda a cada rodada, para dar para ver o que foi reescrito. */
    take: 1,
    /** Etapa que o provedor recusa. */
    fail: null as Stage | null,
    usd: 0.02 as number | null,
    before: null as ((stage: Stage, prompt: string) => unknown) | null,
    generate: vi.fn(async ({ instructions, prompt, consumption, consumptionKey, dispatch }: Call) => {
        const stage = stageOf(instructions)
        await ai.before?.(stage, prompt)
        await dispatch?.()
        if (ai.fail === stage) throw new Error("rede: conta-privada")
        await AiConsumption.collection.insertOne({ dedupKey: consumptionKey, provider: "openai", ...consumption, model: "modelo", inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd: ai.usd, createdAt: new Date() } as never)
        return { text: JSON.stringify(ai.answers[stage](prompt)), finishReason: "stop" }
    }),
}
export const stream = { generateAiText: ai.generate }
export const promptsOf = (stage: Stage) => ai.generate.mock.calls.filter(([call]) => stageOf(call.instructions) === stage).map(([call]) => call.prompt)
export const resetAi = () => void Object.assign(ai, { answers: { ...story }, take: 1, fail: null, usd: 0.02, before: null })
