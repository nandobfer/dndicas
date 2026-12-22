import { foldAccents } from "@/features/campaign-shared/journal/search"

/**
 * Apelidos de uma entrada (DND-103). O secreto (o Encapuzado é o Duque) existe só no rascunho do mestre: a publicação
 * o retira da lista, da busca e de qualquer trecho do texto. Módulo puro.
 */
export interface JournalAlias {
    name: string
    secret: boolean
}

export const HIDDEN_ALIAS = "[oculto]"
export const nameKey = (name: string) => foldAccents(name.normalize("NFC")).trim().replace(/\s+/g, " ")
const wordChar = /[\p{L}\p{N}]/u

/** Trechos `[início, fim)` em que o nome aparece como palavra inteira, sem diferenciar acentos nem maiúsculas. */
export function mentionsOf(text: string, name: string): [number, number][] {
    const wanted = nameKey(name)
    if (!wanted) return []
    // `foldAccents` pode mudar o tamanho do texto: cada caractere dobrado guarda a posição do original.
    let folded = ""
    const starts: number[] = []
    const ends: number[] = []
    let offset = 0
    for (const char of text) {
        // Espaços seguidos (ou quebra de linha) contam como um só.
        const plain = /\s/.test(char) ? (folded.endsWith(" ") ? "" : " ") : /\p{M}/u.test(char) ? "" : foldAccents(char)
        for (let i = 0; i < plain.length; i++) {
            starts.push(offset)
            ends.push(offset + char.length)
        }
        folded += plain
        offset += char.length
        // Acento separado da letra (NFD) e espaço repetido pertencem ao caractere anterior.
        if (!plain && ends.length) ends[ends.length - 1] = offset
    }
    const found: [number, number][] = []
    for (let at = folded.indexOf(wanted); at >= 0; at = folded.indexOf(wanted, at + 1)) {
        const end = at + wanted.length
        if (wordChar.test(folded[at - 1] ?? "") || wordChar.test(folded[end] ?? "")) continue
        if (found.length && starts[at]! < found[found.length - 1]![1]) continue
        found.push([starts[at]!, ends[end - 1]!])
    }
    return found
}
export const mentions = (text: string, name: string) => mentionsOf(text, name).length > 0

/** Texto sem os nomes secretos; o mais longo primeiro, para não sobrar um pedaço dele. */
export function hideAliases(text: string, secrets: string[]): string {
    return [...secrets]
        .sort((a, b) => b.length - a.length)
        .reduce((current, name) => {
            let out = "",
                from = 0
            for (const [start, end] of mentionsOf(current, name)) {
                out += current.slice(from, start) + HIDDEN_ALIAS
                from = end
            }
            return out + current.slice(from)
        }, text)
}

/** Junta apelidos sem repetir; o que já existe mantém a escolha de secreto do mestre. */
export function mergeAliases(current: JournalAlias[], added: JournalAlias[], title = ""): JournalAlias[] {
    const seen = new Set([nameKey(title), ...current.map((alias) => nameKey(alias.name))])
    return [
        ...current,
        ...added.filter((alias) => {
            const key = nameKey(alias.name)
            if (!key || seen.has(key)) return false
            seen.add(key)
            return true
        }),
    ]
}
