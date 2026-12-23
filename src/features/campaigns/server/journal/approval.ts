import type { ClientSession } from "mongoose"
import { diffRows } from "../../analysis/diff"
import { hideAliases, nameKey } from "../../journal/aliases"
import { canShareDetail, emptyDetails, hasDetail, JOURNAL_DETAIL_FIELDS, type JournalDetailField, type JournalDetails } from "../../journal/details"
import type { JournalEntryContent, JournalPublication } from "../../models/journal"
import { maskLabels, publicText, secretNames } from "./blocks"
import { targetSecrets } from "./dto"
import { withoutJournalLinks } from "./markdown"

/**
 * Aprovação numa entrada pendente (DND-153): só o que a proposta mudou no texto do mestre entra no texto que os jogadores já leem.
 * O resto do que ele ainda não salvou (ficha ligada, título, trechos novos) continua com ele.
 */

const paragraphs = (text: string) => (text ? text.split("\n\n") : [])
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** Campos que os jogadores recebem na cópia que eles leem hoje, e não os que o mestre marcou depois sem salvar. */
export const sharedInCopy = ({ sharedFields, details }: Pick<JournalPublication, "sharedFields" | "details">): JournalDetailField[] =>
    // Cópias de antes da DND-153 não guardam a lista: só o campo que mostra algo é certamente compartilhado.
    sharedFields ?? (details ? JOURNAL_DETAIL_FIELDS.filter((field) => canShareDetail(field) && hasDetail(details, field)) : [])

/** Trechos trocados, com a posição de cada um no texto de antes. */
function changesOf(before: string[], next: string[]) {
    const changes: { start: number; removed: string[]; added: string[] }[] = []
    let at = 0
    let open = false
    for (const { type, text } of diffRows(before, next)) {
        if (type === "same") {
            at++
            open = false
            continue
        }
        if (!open) changes.push({ start: at, removed: [], added: [] })
        open = true
        changes[changes.length - 1]![type].push(text)
        if (type === "removed") at++
    }
    return changes
}

const occurrences = (rows: string[], wanted: string[]) => (wanted.length ? rows.flatMap((_, i) => (wanted.every((text, j) => rows[i + j] === text) ? [i] : [])) : [])

/**
 * Acha no texto dos jogadores (`shown`) o trecho que está em `start` no do mestre (`before`). Um trecho repetido é decidido pelos
 * parágrafos em volta que só existem uma vez em cada texto. `null` = não está lá; `"ambiguous"` = pode ser mais de um.
 */
function locate(before: string[], shown: string[], start: number, old: string[], form: string[]): number | "ambiguous" | null {
    const [all, own] = [occurrences(shown, form), occurrences(before, old)]
    if (!all.length) return null
    if (all.length === 1 && own.length === 1) return all[0]!
    const anchor = (i: number) => {
        const row = before[i]!
        return row && occurrences(before, [row]).length === 1 && occurrences(shown, [row]).length === 1 ? shown.indexOf(row) : null
    }
    let [lo, hi, from, to] = [-1, before.length, -1, shown.length]
    for (let i = start - 1; i >= 0 && lo < 0; i--) {
        const at = anchor(i)
        if (at !== null) [lo, from] = [i, at]
    }
    for (let i = start + old.length; i < before.length && hi === before.length; i++) {
        const at = anchor(i)
        if (at !== null) [hi, to] = [i, at]
    }
    if (from >= to) return "ambiguous"
    const near = all.filter((at) => at > from && at + form.length <= to)
    const inside = own.filter((at) => at > lo && at + old.length <= hi).length
    // Fora daqui, só não é este trecho se o texto do mestre também tiver os outros.
    if (!near.length) return own.length - inside >= all.length ? null : "ambiguous"
    if (near.length === 1 && inside === 1) return near[0]!
    // Repetido dentro do mesmo trecho: só dá para saber qual é se o trecho inteiro for igual nos dois textos.
    const twin = from + (start - lo)
    return same(before.slice(lo + 1, hi), shown.slice(from + 1, to)) && near.includes(twin) ? twin : "ambiguous"
}

/** `null` = não dá para saber com certeza onde a mudança entra no texto dos jogadores. */
async function approvedBody(campaignId: string, shown: string, before: string, next: string, secrets: string[], session: ClientSession): Promise<string | null> {
    const key = (row: string) => withoutJournalLinks(hideAliases(row, secrets)).trim()
    const [own, rows] = [paragraphs(before), paragraphs(shown)]
    const [ownKeys, keys] = [own.map(key), rows.map(key)]
    const edits: { at: number; drop: number; added: string[] }[] = []
    for (const { start, removed, added } of changesOf(own, paragraphs(next))) {
        const old = removed.map(key)
        // O trecho antigo pode estar inteiro (com os blocos do mestre) ou como os jogadores o leem.
        const visible = publicText(removed.join("\n\n"), secrets)
        const forms = [old, paragraphs(maskLabels(visible, await targetSecrets(campaignId, visible, session))).map(key)]
        const form = forms.find((rows) => occurrences(keys, rows).length)
        const at = form ? locate(ownKeys, keys, start, old, form) : null
        if (at === "ambiguous") return null
        if (at !== null) {
            edits.push({ at, drop: form!.length, added })
            continue
        }
        // Só ganhou link num trecho que os jogadores ainda não leem: ele continua com o mestre.
        if (removed.length && same(old, added.map(key))) continue
        // Texto novo: no fim, ou depois do parágrafo anterior mais próximo que os jogadores também leem.
        let place = rows.length
        if (start + removed.length < own.length)
            for (let i = start - 1; i >= 0; i--) {
                const found = locate(ownKeys, keys, i, [ownKeys[i]!], [ownKeys[i]!])
                if (found === "ambiguous") return null
                if (found === null) continue
                place = found + 1
                break
            }
        edits.push({ at: place, drop: 0, added })
    }
    const ordered = edits.map((edit, order) => ({ ...edit, order })).sort((a, b) => a.at - b.at || a.order - b.order)
    if (ordered.some((edit, i) => i > 0 && ordered[i - 1]!.at + ordered[i - 1]!.drop > edit.at)) return null
    for (const { at, drop, added } of ordered.reverse()) rows.splice(at, drop, ...added)
    return rows.join("\n\n")
}

function approvedDetails(shown: JournalDetails | null, before: JournalDetails | null, next: JournalDetails | null): JournalDetails | null {
    const changed = JOURNAL_DETAIL_FIELDS.filter((field) => next?.shared.includes(field) && !same(before?.[field] ?? emptyDetails()[field], next[field]))
    if (!shown && !changed.length) return null
    return { ...emptyDetails(), ...shown, ...Object.fromEntries(changed.map((field) => [field, next![field]])), shared: shown ? JOURNAL_DETAIL_FIELDS.filter(canShareDetail) : changed }
}

/**
 * O texto de onde sai a nova cópia dos jogadores. Ainda passa pela limpeza de segredos, como qualquer outro. `next` é o texto aprovado
 * com o compartilhamento que já vale para eles. `null` = a mudança não tem lugar certo no texto deles: fica o anterior.
 */
export async function approvedDraft(campaignId: string, was: JournalPublication, before: JournalEntryContent, next: JournalEntryContent, session: ClientSession): Promise<JournalEntryContent | null> {
    const secrets = [...new Set([...secretNames(next), ...(was.sealed?.secrets ?? [])])]
    const hidden = new Set(secrets.map(nameKey))
    const known = new Set([...before.relations, ...was.relations].map((relation) => relation.entryId))
    const body = await approvedBody(campaignId, was.sealed?.body ?? was.body, before.body, next.body, secrets, session)
    if (body === null) return null
    return {
        status: was.status,
        title: next.title !== before.title && was.title === before.title ? next.title : was.title,
        body,
        tags: was.tags,
        aliases: [...(was.aliases ?? []).filter((alias) => !hidden.has(nameKey(alias.name))), ...secrets.map((name) => ({ name, secret: true }))],
        relations: [...was.relations, ...next.relations.filter((relation) => !known.has(relation.entryId))],
        attachments: was.sealed?.attachments ?? was.attachments,
        subject: was.subject,
        sources: was.sources,
        timeline: was.timeline,
        details: approvedDetails(was.details ?? null, before.details ?? null, next.details ?? null),
        search: "",
    }
}
