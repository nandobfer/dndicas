import type { ClientSession } from "mongoose"
import { diffRows } from "../../analysis/diff"
import { hideAliases, nameKey } from "../../journal/aliases"
import { canShareDetail, emptyDetails, JOURNAL_DETAIL_FIELDS, type JournalDetails } from "../../journal/details"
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

/** Trechos trocados, com o parágrafo que vinha antes de cada um. */
function changesOf(before: string, next: string) {
    const changes: { after: string | null; removed: string[]; added: string[] }[] = []
    let after: string | null = null
    let open = false
    for (const { type, text } of diffRows(paragraphs(before), paragraphs(next))) {
        if (type === "same") {
            after = text
            open = false
            continue
        }
        if (!open) changes.push({ after, removed: [], added: [] })
        open = true
        changes[changes.length - 1]![type].push(text)
    }
    return changes
}

async function approvedBody(campaignId: string, shown: string, before: string, next: string, secrets: string[], session: ClientSession) {
    const key = (row: string) => withoutJournalLinks(hideAliases(row, secrets)).trim()
    let rows = paragraphs(shown)
    const find = (wanted: string[]) => (wanted.length ? rows.findIndex((_, i) => wanted.every((text, j) => rows[i + j] !== undefined && key(rows[i + j]!) === key(text))) : -1)
    for (const { after, removed, added } of changesOf(before, next)) {
        // O trecho antigo pode estar inteiro (com os blocos do mestre) ou como os jogadores o leem.
        const visible = publicText(removed.join("\n\n"), secrets)
        const forms = [removed, paragraphs(maskLabels(visible, await targetSecrets(campaignId, visible, session)))]
        const old = forms.find((form) => find(form) >= 0)
        if (old) {
            const at = find(old)
            rows = [...rows.slice(0, at), ...added, ...rows.slice(at + old.length)]
            continue
        }
        // Só ganhou link num trecho que os jogadores ainda não leem: ele continua com o mestre.
        if (removed.length && same(removed.map(key), added.map(key))) continue
        const at = after === null ? -1 : find([after])
        rows = at < 0 ? [...rows, ...added] : [...rows.slice(0, at + 1), ...added, ...rows.slice(at + 1)]
    }
    return rows.join("\n\n")
}

function approvedDetails(shown: JournalDetails | null, before: JournalDetails | null, next: JournalDetails | null): JournalDetails | null {
    const changed = JOURNAL_DETAIL_FIELDS.filter((field) => next?.shared.includes(field) && !same(before?.[field] ?? emptyDetails()[field], next[field]))
    if (!shown && !changed.length) return null
    return { ...emptyDetails(), ...shown, ...Object.fromEntries(changed.map((field) => [field, next![field]])), shared: shown ? JOURNAL_DETAIL_FIELDS.filter(canShareDetail) : changed }
}

/** O texto de onde sai a nova cópia dos jogadores. Ainda passa pela limpeza de segredos, como qualquer outro. */
export async function approvedDraft(campaignId: string, was: JournalPublication, before: JournalEntryContent, next: JournalEntryContent, session: ClientSession): Promise<JournalEntryContent> {
    const secrets = [...new Set([...secretNames(next), ...(was.sealed?.secrets ?? [])])]
    const hidden = new Set(secrets.map(nameKey))
    const known = new Set([...before.relations, ...was.relations].map((relation) => relation.entryId))
    return {
        status: was.status,
        title: next.title !== before.title && was.title === before.title ? next.title : was.title,
        body: await approvedBody(campaignId, was.sealed?.body ?? was.body, before.body, next.body, secrets, session),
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
