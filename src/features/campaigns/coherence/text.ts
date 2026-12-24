import { mentions } from "../journal/aliases"
import { fieldLabels, readFields, textsIn } from "../reconcile/patch"
import { journalRefs } from "../reconcile/links"
import type { Target } from "../reconcile/types"
import type { Entry } from "./types"

/** Leitura dos textos da preparação (DND-143). Módulo puro. */

export const quote = (title: string) => `“${title || "Sem nome"}”`
export const list = (names: readonly string[]) => new Intl.ListFormat("pt-BR", { type: "conjunction" }).format(names)
/** `[Nome](#diario:…)` vira só o nome. */
export const plainText = (text: string) => text.replace(/!?\[([^\]]*)\]\([^()\s]+(?:\s+"[^"]*")?\)/g, "$1").trim()

/** cyrb53: resumo curto e estável, sem depender do servidor. Só serve para saber se algo mudou. */
export function stampOf(...parts: unknown[]): string {
    const text = JSON.stringify(parts)
    let a = 0xdeadbeef
    let b = 0x41c6ce57
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i)
        a = Math.imul(a ^ code, 2654435761)
        b = Math.imul(b ^ code, 1597334677)
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}

export interface Passage {
    key: string
    label: string
    text: string
}
/** Os textos de um item da preparação, menos o nome. */
export function passagesOf({ subject }: Pick<Target, "subject">): Passage[] {
    const labels = fieldLabels(subject)
    return Object.entries(textsIn(readFields(subject))).flatMap(([key, text]) => (key === "title" || !text ? [] : [{ key, label: labels[key] ?? "Texto", text }]))
}
export const wholeText = (target: Pick<Target, "subject">) => passagesOf(target).map((row) => row.text).join("\n")

/** Os nomes que servem para achar alguém num texto. Os muito curtos confundem. */
export const namesOf = (entry: Pick<Entry, "title" | "aliases">) => [entry.title, ...entry.aliases.map((alias) => alias.name)].filter((name) => name.trim().length > 2)
export const cites = (text: string, entry: Pick<Entry, "id" | "title" | "aliases">) => journalRefs(text).includes(entry.id) || namesOf(entry).some((name) => mentions(plainText(text), name))

/** A frase que fala dele, para não mostrar o texto inteiro. */
export function sentenceWith(text: string, test: (sentence: string) => boolean): string {
    const sentences = text.split(/(?<=[.!?…])\s+|\n+/).filter(Boolean)
    return plainText(sentences.find(test) ?? sentences[0] ?? "")
}

/** Palavras que contam por que alguém morto ou sumido aparece. */
const DEAD = /fantasm|espectr|esp[ií]rito|apari[cç][aã]o|lembran[cç]a|mem[oó]ria|sonh|vis[aã]o|vis[oõ]es|flashback|passado|cad[aá]ver|corpo|restos mortais|ressus|reviv|disfar|impostor|s[oó]sia|mort[oa]s?[- ]viv|vampir|l[ií]ch|zumbi|necroman|funeral|vel[oó]rio|t[uú]mul|tumba|sepult|falecid|vinga|assassin|quem matou/i
const MISSING = /desaparec|sumi(?:u|do|ço)|paradeiro|resgat|prisioneir|capturad|ref[eé]m|cativ|esconderijo|escondid|encontr(?:ar|em)|achar|busca(?:r|s)? por|procura(?:m|r|ndo)? por/i

/** Formas de alcançar quem morreu ou sumiu. Mais estrita que a lista de cima: falar de um assassinato não faz ninguém voltar para contar. */
const REACH_DEAD = /fantasm|espectr|esp[ií]rito|apari[cç][aã]o|lembran[cç]as? d|mem[oó]rias? d|em sonho|num sonho|uma vis[aã]o|flashback|(?:corpo|cad[aá]ver|restos mortais|t[uú]mulo|tumba) d|n[oa] (?:corpo|cad[aá]ver|t[uú]mulo|tumba)|ressus|reviv|mort[oa]s?[- ]viv|(?:fal|convers)\w* com (?:os |a |o )?mort|necroman/i
const REACH_MISSING = /resgat|paradeiro|cativeiro|prisioneir|ref[eé]m|esconderijo|(?:depois de |ao |se o grupo )(?:encontr|ach)/i
/** A frase da forma de descobrir que já conta com a morte ou o sumiço da fonte. O texto é sobre ela, mesmo sem repetir o nome. */
export function reachIn(text: string, { status }: Pick<Entry, "status">): string | null {
    const words = status === "dead" ? REACH_DEAD : REACH_MISSING
    return words.test(text) ? sentenceWith(text, (row) => words.test(row)) : null
}

/** A frase que justifica a presença de quem morreu ou sumiu, se ela fala dele. */
export function excuseIn(text: string, entry: Pick<Entry, "id" | "title" | "aliases" | "status">): string | null {
    const words = entry.status === "dead" ? DEAD : MISSING
    if (!words.test(text)) return null
    const sentence = sentenceWith(text, (row) => words.test(row) && cites(row, entry))
    return words.test(sentence) && cites(sentence, entry) ? sentence : null
}
