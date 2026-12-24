import { randomUUID } from "node:crypto"
import { vi } from "vitest"
import { defaults, type CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import type { MaterialCategory, MaterialPriority } from "@/features/campaigns/materials/constants"
import { materials, parts, versions, type MaterialDoc, type PartDoc, type VersionDoc } from "@/features/campaigns/models/materials"
import { instance } from "@/features/campaigns/server/materials/uploads"

/** Estruturador simulado (DND-128): responde lendo os códigos do próprio pedido, como a IA faria. */
type Call = { instructions: string; prompt: string; consumption: { origin: string; subject: string }; consumptionKey: string; endUser?: string }
export type Stage = "read" | "foundation" | "cast" | "outline" | "milestones" | "redo" | "check" | "identify" | "survey" | "unify" | "story" | "cover" | "condense"
type Answers = Partial<Record<Stage, (prompt: string) => unknown>>

const MARKS: [Stage, string][] = [
    ["read", "liste os fatos úteis"],
    ["foundation", "Monte a base da campanha"],
    ["cast", "Escreva a ficha preliminar"],
    ["outline", "Divida a campanha em capítulos"],
    ["milestones", "Escreva os marcos"],
    ["redo", "Reescreva só o item pedido"],
    ["check", "Confira se cada trecho"],
    ["identify", "Ache no texto quem"],
    ["survey", "Levante quem e o que aparece"],
    ["unify", "Compare os nomes"],
    ["story", "Escreva a história da campanha"],
    ["cover", "Escreva o que faltou"],
    ["condense", "Resuma os fatos"],
]
export const stageOf = (instructions: string) => MARKS.find(([, mark]) => instructions.includes(mark))![0]

export const ai = {
    settings: defaults as CampaignStructurerSettings,
    available: true,
    /** Janela de contexto do modelo; nula, o provedor não informa. */
    window: null as number | null,
    answers: {} as Answers,
    /** Chamado antes de cada resposta: dá para falhar ou mexer na proposta no meio da rodada. */
    before: null as ((stage: Stage) => unknown) | null,
    /** Por que a resposta terminou: `length`, veio cortada. */
    finish: null as ((stage: Stage, prompt: string) => string | undefined) | null,
    generate: vi.fn(async ({ instructions, prompt }: Call) => {
        const stage = stageOf(instructions)
        await ai.before?.(stage)
        const answer = ai.answers[stage]?.(prompt) ?? {}
        return { text: typeof answer === "string" ? answer : JSON.stringify(answer), finishReason: ai.finish?.(stage, prompt) ?? "stop" }
    }),
}
export const calls = () => ai.generate.mock.calls.map(([call]) => stageOf(call.instructions))
export const promptsOf = (stage: Stage) => ai.generate.mock.calls.filter(([call]) => stageOf(call.instructions) === stage).map(([call]) => call.prompt)
export const stream = { generateAiText: ai.generate }
export const structurer = {
    loadCampaignStructurer: async () => ({ settings: ai.settings, isDefault: false, updatedAt: null }),
    structurerWindow: async () => ai.window,
    structurerAvailability: async () => ({ available: ai.available, reason: null }),
}

/** Código que o pedido deu a quem tem este nome (`N1 | NPC | Duque Varn`) ou ao fato com este texto. */
export const code = (prompt: string, text: string) => {
    const row = prompt.split("\n").find((line) => /^[A-Z]\d+ \| /.test(line) && line.includes(text))
    // Quem não está no pedido ganha um código que não existe, como a IA às vezes faz.
    return row?.split(" | ")[0] ?? "N999"
}
export const part = (text: string, cites: string[] = [], invented = false) => ({ text, cites, invented })

export const BOOK = "O Duque Varn governa Ravena com mão de ferro. A ponte de Ravena caiu na guerra."
export const NOTE = "Na minha mesa, o Duque Varn morreu há dez anos."

/** A campanha que as respostas contam: um livro diz que o duque governa; a nota do mestre, que ele morreu. */
export const story: Answers = {
    read: (prompt) => ({
        facts: prompt.includes(NOTE)
            ? [{ kind: "npc", name: "Duque Varn", text: "O Duque Varn morreu há dez anos.", passage: "S1", quote: "o Duque Varn morreu há dez anos" }]
            : [
                  { kind: "npc", name: "Duque Varn", text: "O Duque Varn governa Ravena.", passage: "S1", quote: "O Duque Varn governa Ravena com mão de ferro" },
                  { kind: "event", name: "Ravena", text: "A ponte de Ravena caiu.", passage: "S1", quote: "A ponte de Ravena caiu na guerra" },
                  { kind: "npc", name: "Fulano", text: "Fulano manda em tudo.", passage: "S1", quote: "frase que não existe no livro" },
              ],
    }),
    foundation: (prompt) => {
        const [dead, bridge] = [code(prompt, "morreu há dez anos"), code(prompt, "A ponte de Ravena caiu")]
        const known = /<ja_existe>([\s\S]*?)<\/ja_existe>/.exec(prompt)?.[1] ?? ""
        const is = (name: string) => known.split("\n").find((line) => line.endsWith(`| ${name}`))?.split(" | ")[0] ?? null
        return {
            story: { synopsis: [part("Ravena está sem senhor.", [dead]), part("Um fantasma assombra a ponte.", [], true)], premise: [], context: [part("A ponte caiu.", [bridge])], tone: [], conflict: [] },
            endings: [{ title: "A paz", text: [part("Ravena é reconstruída.", [], true)] }],
            cast: [
                { is: is("Duque Varn"), kind: "npc", name: "Duque Varn", aliases: ["Senhor da ponte"], role: "Antigo senhor", facts: [dead] },
                { is: is("Mira"), kind: "npc", name: "Mira", aliases: [], role: "Guia", facts: [] },
                { is: is("Ravena"), kind: "location", name: "Ravena", aliases: [], role: "Cidade", facts: [bridge] },
            ],
            contradictions: [{ topic: "Destino do duque", reason: "O livro diz que ele governa.", keep: dead, drop: code(prompt, "governa Ravena") }],
        }
    },
    cast: (prompt) => {
        const [duke, mira, city] = ["Duque Varn", "Mira", "| Ravena"].map((name) => code(prompt, name))
        const sheet = { motivation: null, location: null, relations: [], steps: [], reward: "" }
        return {
            sheets: [
                { ...sheet, code: duke, text: [part(`Morreu na queda de [[${city}]].`, [code(prompt, "morreu há dez anos")])], motivation: part("Descansar em paz.", [], true), location: city, relations: [{ to: mira, label: "tio de" }] },
                { ...sheet, code: mira, text: [part(`Sobrinha de [[${duke}|o duque]].`, [], true)], relations: [{ to: duke, label: "sobrinha de" }] },
                { ...sheet, code: city, text: [part("Cidade da ponte caída.", [code(prompt, "A ponte de Ravena caiu")])] },
            ],
        }
    },
    outline: (prompt) => ({
        arcs: [{ is: null, title: "A queda", text: [part("O que derrubou a ponte.", [], true)] }],
        chapters: [
            { is: null, title: "Chegada", text: [part(`Em [[${code(prompt, "| Ravena")}]].`, [], true)], from: 1, to: 3, arcs: ["A queda"], involved: [code(prompt, "Mira")] },
            { is: null, title: "A cripta", text: [part("O túmulo do duque.", [], true)], from: 3, to: 5, arcs: [], involved: [code(prompt, "Duque Varn")] },
        ],
    }),
    milestones: (prompt) => ({
        milestones: [
            {
                is: null,
                chapter: code(prompt, "Chegada"),
                title: "A ponte",
                text: [part("A ponte está em ruínas.", [code(prompt, "A ponte de Ravena caiu")])],
                involved: [code(prompt, "| Ravena")],
                requires: [],
                conditions: [part("Chegar à cidade.", [], true)],
                choices: [{ ...part("Descer ao rio.", [], true), to: "O túmulo" }],
                consequences: [part(`[[${code(prompt, "Mira")}]] passa a confiar no grupo.`, [], true)],
            },
            { is: null, chapter: code(prompt, "A cripta"), title: "O túmulo", text: [part("O duque fala.", [], true)], involved: [], requires: ["A ponte"], conditions: [], choices: [], consequences: [] },
        ],
    }),
}
/** Trechos de um pedido de conferência do modo Fiel: número, fontes citadas e texto. */
export const claimsOf = (prompt: string) => /<trechos>\n([\s\S]*?)\n<\/trechos>/.exec(prompt)![1]!.split("\n").map((row) => row.split(" | ")).map(([n, codes, text]) => ({ n: Number(n), codes: codes!, text: text! }))

export const resetStructurer = () => {
    ai.available = true
    ai.before = null
    ai.finish = null
    ai.window = null
    ai.answers = { ...story, check: (prompt) => ({ supported: claimsOf(prompt).map((row) => row.n) }) }
    ai.settings = { ...defaults, attempts: 2, concurrency: 1, structurer: { ...defaults.structurer, enabled: true, provider: "openai", model: "mestre" } }
}

/** Material já lido, gravado direto: a leitura é da DND-127. */
export async function addMaterial(campaignId: string, title: string, text: string, over: { category?: MaterialCategory; priority?: MaterialPriority; state?: PartDoc["state"] } = {}) {
    const [id, now] = [randomUUID() as string, Date.now()]
    await materials().insertOne({ _id: id, campaignId, createdBy: "", title, folder: "", category: over.category ?? "adventure", categoryBy: "master", priority: over.priority ?? "normal", priorityBy: "master", current: 0, latest: 0, revision: 1, createdAt: now, updatedAt: now } as unknown as MaterialDoc)
    await addVersion(campaignId, id, text, over.state)
    return id
}
export async function addVersion(campaignId: string, material: string, text: string, state: PartDoc["state"] = "done") {
    const [id, now] = [randomUUID() as string, Date.now()]
    const { latest } = (await materials().findOne({ _id: material }))!
    await versions().insertOne({ _id: id, instance: instance(), campaignId, material, version: latest + 1, state: "ready", total: 1, counts: { total: 1, done: state === "done" ? 1 : 0 }, createdAt: now, updatedAt: now } as unknown as VersionDoc)
    await parts().insertOne({ _id: `${id}:1`, campaignId, version: id, n: 1, kind: "page", label: "Página 1", text, fold: "", names: [], headings: [], tables: [], state, attempts: 0, next: 0, updatedAt: now } as unknown as PartDoc)
    await materials().updateOne({ _id: material }, { $set: { current: latest + 1, latest: latest + 1 } })
}
