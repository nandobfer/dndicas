import { vi } from "vitest"
import { defaults, type CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { reader } from "../structure/big"
import { claimsOf, code, part } from "../structure/mocks"

/** Preparador de capítulos simulado (DND-129): responde lendo os códigos do próprio pedido, como a IA faria. */
type Call = { instructions: string; prompt: string; consumption: { origin: string; subject: string }; consumptionKey: string; endUser?: string }
export type Stage = "read" | "situations" | "ways" | "cast" | "routes" | "minutes" | "names" | "redo" | "check" | "condense"
type Answers = Partial<Record<Stage, (prompt: string) => unknown>>

const MARKS: [Stage, string][] = [
    ["read", "liste os fatos úteis"],
    ["situations", "Aprofunde o capítulo"],
    ["ways", "só têm um caminho"],
    ["cast", "Escreva a ficha de cada item"],
    ["routes", "Escreva os marcos deste capítulo"],
    ["minutes", "Estime quanto tempo"],
    ["names", "Dê título e resumo"],
    ["redo", "Reescreva só o item pedido"],
    ["check", "Confira se cada trecho"],
    ["condense", "Resuma os fatos"],
]
const stageOf = (instructions: string) => MARKS.find(([, mark]) => instructions.includes(mark))![0]

export const ai = {
    settings: defaults as CampaignStructurerSettings,
    available: true,
    /** A configuração do agente não pôde ser lida. */
    broken: false,
    answers: {} as Answers,
    /** Chamado antes de cada resposta: dá para falhar ou mexer na proposta no meio da rodada. */
    before: null as ((stage: Stage, prompt: string) => unknown) | null,
    /** `length`: a resposta foi cortada. */
    finish: null as ((stage: Stage, prompt: string) => string | undefined) | null,
    generate: vi.fn(async ({ instructions, prompt }: Call) => {
        const stage = stageOf(instructions)
        await ai.before?.(stage, prompt)
        return { text: JSON.stringify(ai.answers[stage]?.(prompt) ?? {}), finishReason: ai.finish?.(stage, prompt) ?? "stop" }
    }),
}
export const calls = () => ai.generate.mock.calls.map(([call]) => stageOf(call.instructions))
export const promptsOf = (stage: Stage) => ai.generate.mock.calls.filter(([call]) => stageOf(call.instructions) === stage).map(([call]) => call.prompt)
export const stream = { generateAiText: ai.generate }
export const structurer = {
    loadCampaignStructurer: async () => {
        if (ai.broken) throw new Error("banco fora: mongodb://segredo")
        return { settings: ai.settings, isDefault: false, updatedAt: null }
    },
    structurerWindow: async () => null,
    structurerAvailability: async () => ({ available: ai.available, reason: null }),
}

export const block = (prompt: string, tag: string) => new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(prompt)?.[1] ?? ""
/** Código de quem já está na lista, para `is`. */
export const isOf = (prompt: string, name: string) => {
    const found = code(prompt, `| ${name}`)
    return found === "N999" ? null : found
}
const text = (value: string) => [part(value, [], true)]
const way = (value: string, via: string | null) => ({ ...part(value, [], true), via })

/** A cripta: três situações em sequência, uma descoberta com dois caminhos, elenco de cada tipo e um marco. */
export const story: Answers = {
    read: () => ({ facts: [{ kind: "location", name: "Cripta", text: "A cripta tem uma porta selada.", passage: "S1", quote: "A cripta tem uma porta selada" }] }),
    situations: (prompt) => ({
        opening: [part("O grupo chega à cripta.", [code(prompt, "porta selada")])],
        goals: [{ is: null, title: "Entrar", text: text("Passar pela porta.") }],
        conflicts: [{ is: null, title: "Os guardas", text: text("Ninguém pode entrar.") }],
        situations: [
            { is: isOf(prompt, "A porta selada"), title: "A porta selada", text: text("A porta pede sangue."), ways: [way("Convencer [[Mira]].", isOf(prompt, "Mira"))], after: [] },
            { is: isOf(prompt, "O guardião"), title: "O guardião", text: text("Um cavaleiro sem nome vigia."), ways: [], after: ["A porta selada"] },
            { is: isOf(prompt, "O túmulo"), title: "O túmulo", text: text("O caixão está vazio."), ways: [], after: ["O guardião"] },
        ],
        revelations: [{ is: isOf(prompt, "Quem traiu o duque"), title: "Quem traiu o duque", text: text("Foi o irmão dele."), ways: [way("A [[Carta queimada]] cita o irmão.", "Carta queimada"), way("[[Mira]] conta, se confiar no grupo.", "Mira")] }],
        cast: [
            { is: isOf(prompt, "Mira"), kind: "npc", name: "Mira", aliases: [], role: "Guia", facts: [] },
            { is: isOf(prompt, "Carta queimada"), kind: "clue", name: "Carta queimada", aliases: [], role: "Prova", facts: [] },
            { is: isOf(prompt, "Quebrar a maldição"), kind: "quest", name: "Quebrar a maldição", aliases: [], role: "Missão", facts: [] },
            { is: isOf(prompt, "Guardas da cripta"), kind: "encounter", name: "Guardas da cripta", aliases: [], role: "Barreira", facts: [] },
        ],
    }),
    cast: (prompt) => {
        const wanted = new Set(block(prompt, "fichas").split(", "))
        const [mira, clue, quest, guards] = ["Mira", "Carta queimada", "Quebrar a maldição", "Guardas da cripta"].map((name) => code(prompt, `| ${name}`))
        const sheet = { motivation: null, location: null, relations: [], steps: [], reward: "", scope: null, participants: [] }
        const sheets = [
            { ...sheet, code: mira!, text: text("Conhece a cripta.") },
            { ...sheet, code: clue!, text: text(`Meia carta. [[${mira}]] reconhece a letra.`), relations: [{ to: mira, label: "reconhecida por" }] },
            { ...sheet, code: quest!, text: text("Levar o duque ao descanso."), steps: ["Abrir a porta"], reward: "A espada", scope: "main" },
            { ...sheet, code: guards!, text: text("Dois guardas cansados."), participants: [mira] },
        ]
        return { sheets: sheets.filter((row) => wanted.has(row.code)), roles: [{ code: mira, text: text("Leva o grupo até a porta.") }] }
    },
    routes: (prompt) => ({
        milestones: [
            {
                is: isOf(prompt, "O pacto"),
                title: "O pacto",
                text: text("O guardião oferece um acordo."),
                situation: code(prompt, "O guardião"),
                involved: [code(prompt, "| Mira")],
                requires: [],
                conditions: text("Chegar ao salão."),
                choices: [{ ...part("Aceitar.", [], true), to: isOf(prompt, "A guerra") }],
                consequences: text("O guardião deixa o posto."),
            },
        ],
        success: text("A maldição acaba."),
        failure: text("A maldição se espalha."),
        future: text("O irmão foge."),
        impacts: isOf(prompt, "A guerra") ? [{ chapter: code(prompt, "A guerra"), reason: "O irmão do duque passa a comandar." }] : [],
    }),
    minutes: (prompt) => ({ units: block(prompt, "itens").split("\n").map((row) => ({ code: row.split(" | ")[0], minutes: 60, stop: row.includes("O pacto") ? 3 : 1 })) }),
    names: (prompt) => ({ sessions: block(prompt, "sessoes").split("\n").map((row) => ({ code: row.split(":")[0], title: `Noite ${row.split(": ")[1]}`, summary: "O que está em jogo." })) }),
}

export const resetChapters = () => {
    ai.available = true
    ai.broken = false
    ai.before = null
    ai.finish = null
    ai.answers = { ...story, condense: reader.condense!, check: (prompt) => ({ supported: claimsOf(prompt).map((row) => row.n) }) }
    ai.settings = { ...defaults, attempts: 2, concurrency: 1, structurer: { ...defaults.structurer, enabled: true, provider: "openai", model: "mestre" } }
}
