import { vi } from "vitest"
import { defaults, type CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { block, structurer as chapterStructurer, ai as chapterAi } from "../chapters/mocks"
import { reader } from "../structure/big"
import { claimsOf, code, part } from "../structure/mocks"

/** Preparador de sessões simulado (DND-130): responde lendo os códigos do próprio pedido, como a IA faria. */
type Call = { instructions: string; prompt: string; consumption: { origin: string; subject: string }; consumptionKey: string; endUser?: string }
export type Stage = "read" | "outline" | "scene" | "ways" | "recap" | "frame" | "rewrite" | "check" | "condense"
type Answers = Partial<Record<Stage, (prompt: string, instructions: string) => unknown>>

const MARKS: [Stage, string][] = [
    ["read", "liste os fatos úteis"],
    ["outline", "Monte a lista de cenas"],
    ["scene", "Escreva o roteiro da cena pedida"],
    ["ways", "só têm um caminho"],
    ["recap", "Escreva a recapitulação"],
    ["frame", "já estão prontas"],
    ["check", "Confira se cada trecho"],
    ["condense", "Resuma os fatos"],
    ["rewrite", "o trecho pedido"],
]
const stageOf = (instructions: string) => MARKS.find(([, mark]) => instructions.includes(mark))?.[0] ?? "rewrite"

export const ai = {
    answers: {} as Answers,
    /** Muda a cada rodada, para dar para ver o que foi reescrito. */
    take: 1,
    before: null as ((stage: Stage, prompt: string) => unknown) | null,
    /** `length`: a resposta foi cortada. */
    finish: null as ((stage: Stage, prompt: string) => string | undefined) | null,
    generate: vi.fn(async ({ instructions, prompt }: Call) => {
        const stage = stageOf(instructions)
        await ai.before?.(stage, prompt)
        return { text: JSON.stringify(ai.answers[stage]?.(prompt, instructions) ?? {}), finishReason: ai.finish?.(stage, prompt) ?? "stop" }
    }),
}
export const calls = () => ai.generate.mock.calls.map(([call]) => stageOf(call.instructions))
export const promptsOf = (stage: Stage) => ai.generate.mock.calls.filter(([call]) => stageOf(call.instructions) === stage).map(([call]) => call.prompt)
export const stream = { generateAiText: ai.generate }
export const structurer = chapterStructurer
export const agent = chapterAi

const existing = (prompt: string, title: string) => block(prompt, "ja_existe").split("\n").find((row) => row.split(" | ").includes(title))?.split(" | ")[0] ?? null
const listed = (prompt: string, name: string) => {
    const found = code(block(prompt, "lista"), `| ${name}`)
    return found === "N999" ? null : found
}
const one = (value: string) => part(`${value} (${ai.take})`, [], true)
export const sessionOf = (prompt: string) => block(prompt, "sessao").split("\n")[0]!
export const sceneOf = (prompt: string) => block(prompt, "cena_pedida").split(" | ")[1]!
export { block, code, part }

export const npc = (prompt: string, name = "Mira") => ({ is: existing(prompt, name), name: listed(prompt, name) ?? name, objective: one("Levar o grupo à cripta."), knows: one("A porta pede sangue."), hides: one("Ela abriu a cripta."), attitude: one("Desconfiada."), play: one("Fala baixo.") })
/** Três cenas por sessão: a chegada, o encontro com três goblins e um desvio que pode ser pulado. */
export const story: Answers = {
    read: () => ({ facts: [{ kind: "location", name: "Cripta", text: "A cripta tem uma porta selada.", passage: "S1", quote: "A cripta tem uma porta selada" }] }),
    outline: (prompt) => {
        const session = sessionOf(prompt)
        const scene = (title: string, over: Record<string, unknown>) => ({ is: existing(prompt, `${session}: ${title}`) ?? (title === "desvio" ? existing(prompt, "O moinho") : null), title: `${session}: ${title}`, summary: [one(`O que está em jogo em ${title}.`)], involved: [listed(prompt, "Mira")].filter(Boolean), covers: [], ...over })
        return {
            scenes: [scene("chegada", { type: "exploration", required: true, minutes: 40 }), scene("encontro", { type: "combat", required: true, minutes: 60 }), scene("desvio", { type: "social", required: false, minutes: 30 })],
            clues: [{ code: null, title: "Carta queimada", truth: one("O irmão traiu o duque."), important: true, scenes: [`${session}: chegada`] }],
        }
    },
    scene: (prompt) => {
        const title = sceneOf(prompt)
        const fight = title.endsWith("encontro")
        return {
            aloud: [one("A névoa cobre a porta.")],
            development: [one(`Como ${title} corre.`)],
            npcs: title.endsWith("chegada") ? [npc(prompt)] : [],
            clues: title.endsWith("chegada") ? [{ is: existing(prompt, "Carta queimada"), name: "Carta queimada", important: true, truth: one("O irmão traiu o duque."), reveals: one("Alguém queimou uma carta."), ways: [{ ...one("Revistar a lareira."), via: null }, { ...one("Convencer Mira."), via: listed(prompt, "Mira") }] }] : [],
            encounters: fight ? [{ is: existing(prompt, "Emboscada"), name: "Emboscada", type: "combat", participants: [{ who: "Goblin", count: 3, role: "Cercam o grupo" }], objective: one("Tomar a carta."), terrain: one("Corredor estreito."), checks: [one("Percepção CD 13.")], strategies: one("Atacam pelos lados."), escape: one("Fogem pela fenda."), surrender: one("Entregam a chave."), effects: one("O alarme toca.") }] : [],
            rewards: fight ? [{ is: existing(prompt, "O baú"), name: "O baú", text: [one("Moedas antigas.")], items: [{ who: "Adaga de prata", count: 1 }] }] : [],
            pace: [one("Corte a conversa se o tempo apertar.")],
            alternatives: [{ title: "Se não entrarem", text: [one("Mira volta para buscá-los.")] }],
            notes: [],
        }
    },
    recap: (prompt) => ({ recap: [part(`O grupo se lembra. (${ai.take})`, [block(prompt, "fatos").split(" | ")[0]!])] }),
    frame: (prompt) => ({
        resume: [one("O grupo está na estrada.")],
        opening: [one("Um sino toca.")],
        notes: [],
        spotlights: block(prompt, "personagens_dos_jogadores") ? [{ character: "P1", scene: "S1", text: [one("Uma chance de brilhar.")] }] : [],
        endings: [{ title: "Na porta", text: [one("Pare quando a porta abrir.")] }],
        hooks: [{ title: "A sombra", text: [one("Alguém os segue.")] }],
    }),
    rewrite: (prompt, instructions) => (instructions.includes('"objective"') ? npc(prompt) : { title: "", text: [one("Outra versão.")] }),
}

export const resetPreps = () => {
    agent.available = true
    agent.broken = false
    ai.before = null
    ai.finish = null
    ai.take = 1
    ai.answers = { ...story, condense: reader.condense!, check: (prompt) => ({ supported: claimsOf(prompt).map((row) => row.n) }) }
    agent.settings = { ...defaults, attempts: 2, concurrency: 1, structurer: { ...defaults.structurer, enabled: true, provider: "openai", model: "mestre" } } as CampaignStructurerSettings
}
