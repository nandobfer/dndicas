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

/** Títulos do parágrafo, na ordem: `## Vigias`, sublinhado com `===` ou `---`, ou uma linha inteira em negrito (abaixo de todos). */
function titlesIn(row: string) {
    const lines = row.split("\n").map((line) => line.trim())
    return lines.flatMap((text, i) => {
        const level = /^#{1,6}(?=\s|$)/.exec(text)?.[0].length ?? (/^(\*\*|__)(?:(?!\1).)+\1:?$/.test(text) ? 7 : text && /^=+$/.test(lines[i + 1] ?? "") ? 1 : text && /^-+$/.test(lines[i + 1] ?? "") ? 2 : 0)
        return level ? [{ level, text }] : []
    })
}

/** Uma seção do texto: a hierarquia inteira de títulos (`path`), os parágrafos dela e onde começa o título mais alto (`root`). */
interface Section {
    path: string
    start: number
    end: number
    root: number
}
function sectionsOf(rows: string[]): Section[] {
    const sections: Section[] = [{ path: "[]", start: 0, end: 0, root: 0 }]
    let open: { level: number; text: string; row: number }[] = []
    rows.forEach((row, i) => {
        const titles = titlesIn(row)
        for (const title of titles) open = [...open.filter((above) => above.level < title.level), { ...title, row: i }]
        if (titles.length) sections.push({ path: JSON.stringify(open.map(({ level, text }) => [level, text])), start: i, end: i, root: open[0]!.row })
        sections[sections.length - 1]!.end = i + 1
    })
    return sections
}
const within = (section: Section, i: number) => i >= section.start && i < section.end

/** Parágrafos que só existem uma vez em cada texto: `[posição em before, posição em shown]`. */
function anchorsOf(before: string[], shown: string[]): [number, number][] {
    const once = (rows: string[]) => {
        const found = new Map<string, number>()
        rows.forEach((row, i) => found.set(row, found.has(row) ? -1 : i))
        return found
    }
    const [mine, theirs] = [once(before), once(shown)]
    return before.flatMap((row, i) => (row && mine.get(row) === i && (theirs.get(row) ?? -1) >= 0 ? [[i, theirs.get(row)!] as [number, number]] : []))
}

/**
 * Acha no texto dos jogadores (`shown`) o trecho que está em `start` no do mestre (`before`). O mesmo texto pode estar em seções
 * diferentes: primeiro vem a seção, pela hierarquia inteira de títulos, e só depois o trecho dentro dela. A ordem das outras seções não
 * importa. `null` = não está lá; `"ambiguous"` = não dá para saber.
 */
function locate(before: string[], shown: string[], start: number, old: string[], form: string[]): number | "ambiguous" | null {
    const [all, own] = [occurrences(shown, form), occurrences(before, old)]
    if (!all.length) return null
    const after = start + old.length
    const [mySections, readSections] = [sectionsOf(before), sectionsOf(shown)]
    const { path, root } = mySections.find((section) => within(section, start))!
    const [mine, theirs] = [mySections, readSections].map((sections) => sections.filter((section) => section.path === path)) as [Section[], Section[]]
    const repeated = mine.length > 1 || theirs.length > 1
    const anchors = anchorsOf(before, shown).filter(([i]) => i < start || i >= after)

    // O trecho inteiro entre as âncoras mais próximas é igual nos dois textos. Se a seção se repete, ele precisa incluir os títulos dela.
    const [lo, from] = anchors.findLast(([i]) => i < start) ?? [-1, -1]
    const [hi, to] = anchors.find(([i]) => i >= after) ?? [before.length, shown.length]
    const twin = from + (start - lo)
    const home = theirs.find((section) => within(section, twin))
    if (home && all.includes(twin) && same([...before.slice(lo + 1, start), ...form, ...before.slice(after, hi)], shown.slice(from + 1, to)) && (!repeated || (lo <= root && from <= home.root))) return twin

    const near = all.filter((at) => theirs.some((section) => within(section, at)))
    const inside = own.filter((at) => mine.some((section) => within(section, at)))
    // Fora desta seção, só não é este trecho se o texto do mestre também tiver os outros.
    if (!near.length) return own.length - inside.length >= all.length ? null : "ambiguous"
    if (repeated) return "ambiguous"
    // Dentro da seção, a posição tem de concordar com todas as âncoras dela.
    const around = anchors.filter(([i, at]) => within(mine[0]!, i) && within(theirs[0]!, at))
    const [above, below] = [around.filter(([i]) => i < start), around.filter(([i]) => i >= after)]
    const [first, last] = [Math.max(-1, ...above.map(([, at]) => at)), Math.min(shown.length, ...below.map(([, at]) => at))]
    if (first >= last) return "ambiguous"
    const [top, bottom] = [above.at(-1)?.[0] ?? -1, below[0]?.[0] ?? before.length]
    const places = near.filter((at) => at > first && at + form.length <= last)
    const copies = inside.filter((at) => at > top && at + old.length <= bottom).length
    if (!places.length) return inside.length - copies >= near.length ? null : "ambiguous"
    return places.length === 1 && copies === 1 ? places[0]! : "ambiguous"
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
        // Acréscimo no fim vai para o fim; o resto, para depois do parágrafo anterior mais próximo que os jogadores também leem. Sem
        // nenhum, fica antes do primeiro título.
        let place = rows.length
        if (removed.length || start < own.length) {
            const titled = keys.findIndex((row) => titlesIn(row).length)
            if (titled >= 0) place = titled
            for (let i = start - 1; i >= 0; i--) {
                const found = locate(ownKeys, keys, i, [ownKeys[i]!], [ownKeys[i]!])
                if (found === "ambiguous") return null
                // Numa seção que os jogadores ainda não leem, não há lugar certo para ele.
                if (found === null && titlesIn(ownKeys[i]!).length) return null
                if (found === null) continue
                place = found + 1
                break
            }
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
