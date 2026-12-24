import { claimsOf, type Stage } from "./mocks"

/**
 * Um livro grande e uma IA que responde lendo só o que o pedido traz (DND-161). Um caso a cada três fala de uma pessoa com nome; os outros
 * são acontecimentos. Como os textos são numerados, dá para seguir cada informação até o fim.
 */
export const caseName = (n: number) => `Pessoa ${String(n).padStart(4, "0")}`
export const isPerson = (n: number) => n % 3 === 0
const sentence = (n: number) => `Caso ${String(n).padStart(4, "0")}: ${isPerson(n) ? `${caseName(n)} guarda` : "alguém guarda"} um segredo antigo sobre a guerra entre os reinos, a queda da ponte, o tesouro perdido nas minas e o pacto que ninguém mais lembra`
/** `gap`: texto que não rende fato, para o bloco de leitura ter o tamanho de um livro de verdade. */
export const bigBook = (from: number, to: number, gap = 440) => Array.from({ length: to - from + 1 }, (_, i) => `${sentence(from + i)}. ${"Descrição da sala. ".repeat(Math.ceil(gap / 19))}`).join("\n\n")

export interface FactLine {
    code: string
    kind: string
    name: string
    text: string
}
const block = (prompt: string, name: string) => new RegExp(`<${name}>\\n([\\s\\S]*?)\\n</${name}>`).exec(prompt)?.[1] ?? ""
export const factLines = (prompt: string): FactLine[] => block(prompt, "fatos").split("\n").filter(Boolean).map((row) => {
    const [code, kind, name, text] = row.split(" | ")
    return { code: code!, kind: kind!, name: name!, text: text! }
})
/** Todos os fatos que chegaram neste pedido, inteiros ou dentro de um resumo. */
export const codesIn = (prompt: string) => factLines(prompt).flatMap((row) => row.code.split(" "))
export const lines = (rows: readonly FactLine[]) => Array.from({ length: Math.ceil(rows.length / 20) }, (_, i) => rows.slice(i * 20, (i + 1) * 20)).map((group) => ({ text: `Resumo de ${group.length} casos.`, codes: group.flatMap((row) => row.code.split(" ")) }))
const cite = (text: string, cites: string[]) => ({ text, cites, invented: false })

export const reader: Partial<Record<Stage, (prompt: string) => unknown>> = {
    read: (prompt) => {
        const told = new Set([...block(prompt, "ja_listados").matchAll(/Caso (\d{4})/g)].map((found) => found[1]))
        const passages = [...prompt.matchAll(/<material>\n\[(S\d+)\][^\n]*\n([\s\S]*?)\n<\/material>/g)]
        const facts = passages.flatMap(([, passage, text]) => [...text!.matchAll(/Caso (\d{4}): [^.]*/g)].map(([quote, n]) => ({ kind: isPerson(Number(n)) ? "npc" : "event", name: isPerson(Number(n)) ? caseName(Number(n)) : "", text: `${quote}.`, passage, quote, n })))
        return { facts: facts.filter((fact) => !told.has(fact.n)).slice(0, 80) }
    },
    survey: (prompt) => {
        const rows = factLines(prompt)
        const told = block(prompt, "ja_escritos")
        return { cast: rows.filter((row) => row.kind === "npc" && !told.includes(row.name)).slice(0, 60).map((row) => ({ is: null, kind: "npc", name: row.name, aliases: [], role: "Guarda um segredo", facts: [row.code] })), minor: [], notes: lines(rows), contradictions: [] }
    },
    foundation: (prompt) => ({ story: {}, endings: [], cast: factLines(prompt).filter((row) => row.kind === "npc").map((row) => ({ is: null, kind: "npc", name: row.name, aliases: [], role: "Guarda um segredo", facts: [row.code] })), contradictions: [] }),
    story: () => ({ story: { synopsis: [cite("Uma guerra antiga.", ["E1"])], premise: [], context: [], tone: [], conflict: [] }, endings: [], contradictions: [] }),
    cast: (prompt) => {
        const wanted = /<pedidos>(.*)<\/pedidos>/.exec(prompt)![1]!.split(", ")
        const names = new Map(block(prompt, "lista").split("\n").map((row) => row.split(" | ")).map(([code, , name]) => [code!, name!]))
        const rows = factLines(prompt)
        return { sheets: wanted.map((code) => ({ code, text: rows.filter((row) => row.name === names.get(code)).map((row) => cite(row.text, [row.code])), motivation: null, location: null, relations: [], steps: [], reward: "" })) }
    },
    outline: () => ({ arcs: [], chapters: ["Um", "Dois"].map((title) => ({ is: null, title, text: [{ text: title, cites: [], invented: true }], from: null, to: null, arcs: [], involved: [] })) }),
    milestones: () => ({ milestones: [] }),
    condense: (prompt) => ({ lines: lines(factLines(prompt)) }),
    unify: () => ({ same: [], different: [], doubt: [] }),
    cover: () => ({ sheets: [], into: [] }),
    check: (prompt) => ({ supported: claimsOf(prompt).map((row) => row.n) }),
}
