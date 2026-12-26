import type { JournalAlias } from "../journal/aliases"
import { mentions, nameKey } from "../journal/aliases"
import type { JournalEntryKind, JournalEntryStatus } from "../journal/constants"
import type { WikiDetails } from "./wiki"

/**
 * Correspondência entre um nome citado na sessão e os registros da campanha (DND-103). O servidor decide: a escolha do
 * modelo só vale quando o nome a sustenta e não há outro registro tão provável; no resto, o mestre escolhe.
 */
export type WikiRecord = {
    /** `entry:<id>`; sem entrada no diário, `character:<id>` ou `npc:<id>`. */
    id: string
    kind: JournalEntryKind
    title: string
    /** Título, apelidos e o nome do personagem ou NPC vinculado. */
    names: string[]
    subject: { kind: "character" | "npc"; id: string } | null
    /** Personagem ou NPC de mesmo nome que a entrada descreve sem ter sido vinculada a ele. */
    same?: string
    entry: {
        id: string
        revision: number
        body: string
        status: JournalEntryStatus | null
        aliases: JournalAlias[]
        attachments: string[]
        timeline: boolean
        /** Campos que uma sessão pode mudar, com os nomes no lugar dos ids. */
        details?: WikiDetails | null
        /** Os jogadores ainda leem o texto anterior. */
        pending: boolean
        visibility: { mode: "party" | "members" | "master"; memberIds: string[] }
    } | null
}

const LINKING = new Set(["a", "o", "as", "os", "e", "de", "da", "do", "das", "dos", "um", "uma", "the", "of"])
export const nameWords = (name: string) =>
    nameKey(name)
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word && !LINKING.has(word))
const pairs = (text: string) => Array.from({ length: Math.max(0, text.length - 1) }, (_, i) => text.slice(i, i + 2))
function likeness(a: string, b: string) {
    const left = pairs(a),
        right = pairs(b)
    const total = left.length + right.length
    let shared = 0
    for (const pair of left) {
        const at = right.indexOf(pair)
        if (at < 0) continue
        right.splice(at, 1)
        shared++
    }
    return total ? (2 * shared) / total : 0
}

/** 1 = mesmo nome; 0,8 = um contém o outro ("Duque" e "Duque Varn"); 0,7 = grafia muito parecida; 0 = nada a ver. */
export function nameScore(name: string, record: Pick<WikiRecord, "names">): number {
    const wanted = nameWords(name)
    if (!wanted.length) return 0
    return Math.max(
        0,
        ...record.names.map((known) => {
            const have = nameWords(known)
            if (!have.length) return 0
            if (wanted.join(" ") === have.join(" ")) return 1
            const [short, long] = wanted.length <= have.length ? [wanted, have] : [have, wanted]
            if (short.every((word) => long.includes(word))) return 0.8
            return likeness(wanted.join(" "), have.join(" ")) >= 0.8 ? 0.7 : 0
        }),
    )
}

/** Registro certo, `new` ou, com mais de um provável, `null` e as opções para o mestre. */
export type Resolution = { target: string | null; options: string[] }
export function resolveTarget(input: { name: string; aliases: string[]; claimed: string | null }, records: readonly Pick<WikiRecord, "id" | "names">[]): Resolution {
    const scored = records.map((record) => ({ id: record.id, score: nameScore(input.name, record) }))
    const likely = scored.filter((row) => row.score > 0).sort((a, b) => b.score - a.score)
    // Outro nome para a mesma pessoa é afirmação do modelo: entra como opção, nunca decide.
    const byAlias = records.filter((record) => input.aliases.some((alias) => nameScore(alias, record) === 1)).map((record) => record.id)
    const options = (first: string[]) => [...new Set([...first, ...likely.map((row) => row.id), ...byAlias])].slice(0, 6)
    const claimed = scored.find((row) => row.id === input.claimed)
    const best = claimed ?? (likely.filter((row) => row.score === 1).length === 1 ? likely[0]! : undefined)
    if (!best) return likely.length || byAlias.length ? { target: null, options: options([]) } : { target: "new", options: [] }
    const rival = likely.some((row) => row.id !== best.id && row.score >= best.score) || byAlias.some((id) => id !== best.id)
    return best.score > 0 && !rival ? { target: best.id, options: [] } : { target: null, options: options([best.id]) }
}

/** Registros que a sessão citou, pelo nome ou por algo parecido; os demais não vão para o modelo. */
export function relevantRecords(records: WikiRecord[], names: string[], text: string, max = 40): WikiRecord[] {
    return records
        .map((record) => ({ record, score: Math.max(record.names.some((name) => mentions(text, name)) ? 1 : 0, ...names.map((name) => nameScore(name, record))) }))
        .filter((row) => row.score > 0 || (row.record.kind === "quest" && row.record.entry?.status === "active"))
        .sort((a, b) => b.score - a.score)
        .slice(0, max)
        .map((row) => row.record)
}
