import type { ClientSession } from "mongoose"
import { diffRows } from "../../analysis/diff"
import { hideAliases, nameKey } from "../../journal/aliases"
import { parseMarkdown, textOf, type MdNode } from "../../journal/blocks"
import { canShareDetail, emptyDetails, hasDetail, JOURNAL_DETAIL_FIELDS, type JournalDetailField, type JournalDetails } from "../../journal/details"
import { relationKey, sameRelation, type JournalRelation } from "../../journal/relations"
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

interface Title {
    level: number
    text: string
    row: number
}

/**
 * Títulos do texto, lidos com a mesma gramática da tela: `## Vigias`, sublinhado, ou uma linha inteira em negrito (abaixo de todos).
 * O que está num bloco de código, numa citação ou em HTML não é título.
 */
function titlesOf(rows: string[], secrets: string[]): Title[] {
    const source = rows.join("\n\n")
    const ends: number[] = []
    for (const row of rows) ends.push((ends.at(-1) ?? -2) + 2 + row.length)
    return (parseMarkdown(source).children ?? []).flatMap((block) => {
        const bold = (node: MdNode) => {
            const { start, end } = node.position!
            return node.type === "strong" && !source.slice(start.offset, end.offset).includes("\n") && !source.slice(source.lastIndexOf("\n", start.offset! - 1) + 1, start.offset).trim() && /^:?[ \t]*(?:\n|$)/.test(source.slice(end.offset))
        }
        const titles = block.type === "heading" ? [block] : block.type === "paragraph" ? block.children!.filter(bold) : []
        return titles.map((node) => ({ level: node.depth ?? 7, text: hideAliases(textOf(node), secrets).trim(), row: ends.findIndex((end) => node.position!.start.offset! <= end) }))
    })
}

/** Uma seção do texto: a hierarquia inteira de títulos (`path`), os parágrafos dela e onde começa o título mais alto (`root`). */
interface Section {
    path: string
    start: number
    end: number
    root: number
}
function sectionsOf(rows: string[], titles: Title[]): Section[] {
    const sections: Section[] = [{ path: "[]", start: 0, end: 0, root: 0 }]
    let open: Title[] = []
    rows.forEach((_, i) => {
        const own = titles.filter((title) => title.row === i)
        for (const title of own) open = [...open.filter((above) => above.level < title.level), title]
        if (own.length) sections.push({ path: JSON.stringify(open.map(({ level, text }) => [level, text])), start: i, end: i, root: open[0]!.row })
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

/** Um texto dividido em parágrafos (`keys`, como os jogadores os leriam), com os títulos e as seções dele. */
interface Outline {
    keys: string[]
    titled: Set<number>
    sections: Section[]
}
function outlineOf(rows: string[], keys: string[], secrets: string[]): Outline {
    const titles = titlesOf(rows, secrets)
    return { keys, titled: new Set(titles.map((title) => title.row)), sections: sectionsOf(rows, titles) }
}

/**
 * Seções que só mudaram de título: o caminho em `to` e o que ela tem em `from`. As duas ficam sob o mesmo título reconhecido (o que não
 * mudou ou o que já foi reconhecido aqui, de cima para baixo) e quem as identifica é o corpo: cada uma é a que mais tem parágrafos da
 * outra, vista dos dois lados, sem empate e sem parágrafo que tenha ido para uma terceira (blocos podem ter trocado de seção). O que a
 * terceira já tinha nos dois textos é só repetição, desde que se saiba qual ela é nos dois.
 */
function renamedSections(from: Outline, to: Outline): Map<string, string> {
    type Body = [path: string, rows: string[]]
    const bodies = ({ keys, titled, sections }: Outline) => {
        const found = new Map<string, string[]>()
        for (const { path, start, end } of sections) {
            const rows = keys.slice(start, end).filter((row, i) => row && !titled.has(start + i))
            found.set(path, [...(found.get(path) ?? []), ...rows])
        }
        return found
    }
    const common = (rows: string[], others: string[]) => {
        const rest = [...others]
        return rows.filter((row) => {
            const at = rest.indexOf(row)
            if (at >= 0) rest.splice(at, 1)
            return at >= 0
        }).length
    }
    const ranked = (rows: string[], others: Body[]) => others.map(([path, body]) => ({ path, body, shared: common(rows, body) })).sort((a, b) => b.shared - a.shared)
    // `peers`: as seções do mesmo texto que `rows`, a de caminho `self`; `others`: as do outro texto.
    const best = (rows: string[], others: Body[]) => {
        const [first, second] = ranked(rows, others)
        return first && first.shared > (second?.shared ?? 0) ? first : null
    }
    const closest = (self: string, rows: string[], peers: Body[], others: Body[]) => {
        const first = best(rows, others)
        if (!first) return null
        const [restPeers, restOthers] = [peers.filter(([path]) => path !== self), others.filter(([path]) => path !== first.path)]
        const count = (body: string[], row: string) => body.filter((one) => one === row).length
        // Cada seção serve de prova para uma só: ou o corpo dela não mudou (e há tantas iguais num texto quanto no outro), ou a correspondência vale vista dos dois lados.
        const already = ([path, body]: Body, row: string) => {
            const equal = (all: Body[]) => all.filter((one) => same(one[1], body)).length
            if (equal(restPeers) === equal(restOthers)) return true
            const twin = best(body, restPeers)
            return twin !== null && best(twin.body, restOthers)?.path === path && count(twin.body, row) >= count(body, row)
        }
        const moved = rows.some((row) => !first.body.includes(row) && restOthers.some((other) => other[1].includes(row) && !already(other, row)))
        return moved ? null : first.path
    }
    // O próprio caminho e os títulos acima dele, do mais fundo ao mais alto.
    const lineage = (path: string) => {
        const titles = JSON.parse(path) as unknown[]
        return titles.map((_, i) => JSON.stringify(titles.slice(0, titles.length - i)))
    }
    const [old, now] = [bodies(from), bodies(to)]
    const [before, after] = [old, now].map((found) => new Set([...found.keys()].flatMap(lineage))) as [Set<string>, Set<string>]
    const gone = [...old].filter(([path]) => !now.has(path))
    const came = [...now].filter(([path]) => !old.has(path))
    const renamed = new Map<string, string>()
    for (const depth of [...new Set(came.map(([path]) => lineage(path).length))].sort((a, b) => a - b)) {
        const matched = new Set(renamed.values())
        const above = (path: string) => lineage(path).find((one) => matched.has(one) || (before.has(one) && after.has(one)))
        const aboveNew = (path: string) => lineage(path).map((one) => renamed.get(one) ?? (before.has(one) ? one : undefined)).find((one) => one !== undefined)
        const found = came.filter(([path]) => lineage(path).length === depth).flatMap(([path, rows]) => {
            const [olds, news] = [gone.filter(([one]) => above(one) === aboveNew(path)), came.filter(([one]) => aboveNew(one) === aboveNew(path))]
            const match = closest(path, rows, news, olds)
            return match !== null && closest(match, old.get(match)!, olds, news) === path ? [[path, match] as const] : []
        })
        for (const [path, match] of found) renamed.set(path, match)
    }
    return renamed
}

/** Um trecho num dos textos: onde está, a seção dele e as outras ocorrências, fora da seção. */
interface Passage {
    text: Outline
    section: Section
    start: number
    end: number
    others: number[]
}

/**
 * Quantos parágrafos separam o trecho que vai de `start` a `end` do primeiro `row` acima (`-1`) ou abaixo (`1`) dele, na mesma seção.
 * Os que não existem no outro texto (`known`) não contam. `Infinity` = não está desse lado.
 */
function gap({ keys, sections }: Outline, start: number, end: number, side: -1 | 1, row: string, known: Set<string>) {
    const section = sections.find((one) => within(one, start))!
    let between = 0
    for (let i = side < 0 ? start - 1 : end; within(section, i); i += side) {
        if (keys[i] === row) return between
        if (known.has(keys[i]!)) between++
    }
    return Infinity
}

/**
 * O que a sequência de vizinhos do trecho, acima e abaixo e na mesma seção, diz dele no outro texto. Vizinho que também acompanha outra
 * ocorrência do trecho não prova nada: vale o seguinte. `agree` = só acompanha este trecho (`sure`: e não existe em outra seção);
 * `gone` = aqui só existe em outra seção, e a busca só para nele se tiver saído de alguma delas (o repetido, que continua
 * nas mesmas seções nos dois textos, mesmo com outro título, não esconde o vizinho seguinte); `elsewhere` = lá está mais perto de outra ocorrência do trecho.
 */
function neighbours(from: Passage, to: Passage) {
    const [mine, theirs] = [new Set(from.text.keys), new Set(to.text.keys)]
    const own = from.text.keys.slice(from.start, from.end)
    const aside = ({ text, others, start, end }: Passage, side: -1 | 1, row: string, known: Set<string>) =>
        Math.min(...others.map((other) => gap(text, other, other + end - start, side, row, known)), Infinity)
    // As outras seções em que o parágrafo está, uma vez para cada ocorrência.
    const outside = ({ text, section }: Passage, row: string) =>
        text.keys.flatMap((key, i) => (key === row && !within(section, i) ? [text.sections.find((one) => within(one, i))!.path] : []))
    const renamed = renamedSections(from.text, to.text)
    const left = (row: string) => {
        const kept = outside(from, row)
        return outside(to, row).some((path) => {
            const at = kept.indexOf(renamed.get(path) ?? path)
            if (at >= 0) kept.splice(at, 1)
            return at < 0
        })
    }
    const votes = { agree: 0, sure: 0, gone: 0, elsewhere: 0 }
    for (const side of [-1, 1] as const) {
        let agree = 0
        for (let i = side < 0 ? from.start - 1 : from.end; within(from.section, i); i += side) {
            const row = from.text.keys[i]!
            if (!row || !theirs.has(row) || own.includes(row) || from.text.titled.has(i)) continue
            const [here, there] = [gap(to.text, to.start, to.end, side, row, mine), aside(to, side, row, mine)]
            if (there < here) votes.elsewhere++
            if (here === Infinity) votes.gone++
            if (there < here || (here === Infinity && left(row))) break
            if (here === Infinity || there < Infinity || aside(from, side, row, theirs) < Infinity) continue
            agree = 1
            if (outside(from, row).length || outside(to, row).length) continue
            votes.sure++
            break
        }
        votes.agree += agree
    }
    return votes
}

/** Os vizinhos do trecho, vistos dos dois textos, indicam que ele é outro: o texto mudou de seção e o título ficou. */
function pointsAway(mine: Passage, theirs: Passage) {
    const [a, b] = [neighbours(mine, theirs), neighbours(theirs, mine)]
    const elsewhere = a.elsewhere + b.elsewhere
    return (elsewhere > 0 && elsewhere >= a.agree + b.agree) || (!a.sure && !b.sure && a.gone > 0 && b.gone > 0)
}

/**
 * Acha no texto dos jogadores (`shown`) o trecho que está em `start` no do mestre (`before`). O mesmo texto pode estar em seções
 * diferentes: primeiro vem a seção, pela hierarquia inteira de títulos, e só depois o trecho dentro dela. A ordem das outras seções não
 * importa. `null` = não está lá; `"ambiguous"` = não dá para saber.
 */
function locate(master: Outline, readers: Outline, start: number, old: string[], form: string[]): number | "ambiguous" | null {
    const [before, shown] = [master.keys, readers.keys]
    const [all, own] = [occurrences(shown, form), occurrences(before, old)]
    if (!all.length) return null
    const after = start + old.length
    const { path, root } = master.sections.find((section) => within(section, start))!
    const [mine, theirs] = [master, readers].map(({ sections }) => sections.filter((section) => section.path === path)) as [Section[], Section[]]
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
    if (places.length !== 1 || copies !== 1) return "ambiguous"
    const at = places[0]!
    // O título é a própria seção: não há vizinho que o desminta.
    if (master.titled.has(start)) return at
    const outside = (sections: Section[], found: number[]) => found.filter((i) => !sections.some((section) => within(section, i)))
    const [ours, read] = [
        { text: master, section: mine[0]!, start, end: after, others: outside(mine, own) },
        { text: readers, section: theirs[0]!, start: at, end: at + form.length, others: outside(theirs, all) },
    ]
    return pointsAway(ours, read) ? "ambiguous" : at
}

/** `null` = não dá para saber com certeza onde a mudança entra no texto dos jogadores. */
async function approvedBody(campaignId: string, shown: string, before: string, next: string, secrets: string[], session: ClientSession): Promise<string | null> {
    const key = (row: string) => withoutJournalLinks(hideAliases(row, secrets)).trim()
    const [own, rows] = [paragraphs(before), paragraphs(shown)]
    const [ownKeys, keys] = [own.map(key), rows.map(key)]
    const [master, readers] = [outlineOf(own, ownKeys, secrets), outlineOf(rows, keys, secrets)]
    const edits: { at: number; drop: number; added: string[] }[] = []
    for (const { start, removed, added } of changesOf(own, paragraphs(next))) {
        const old = removed.map(key)
        // O trecho antigo pode estar inteiro (com os blocos do mestre) ou como os jogadores o leem.
        const visible = publicText(removed.join("\n\n"), secrets)
        const forms = [old, paragraphs(maskLabels(visible, await targetSecrets(campaignId, visible, session))).map(key)]
        const form = forms.find((rows) => occurrences(keys, rows).length)
        const at = form ? locate(master, readers, start, old, form) : null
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
            if (readers.titled.size) place = Math.min(...readers.titled)
            for (let i = start - 1; i >= 0; i--) {
                const found = locate(master, readers, i, [ownKeys[i]!], [ownKeys[i]!])
                if (found === "ambiguous") return null
                // Numa seção que os jogadores ainda não leem, não há lugar certo para ele.
                if (found === null && master.titled.has(i)) return null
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

/** Na cópia dos jogadores entra, muda ou sai só a relação em que a gravação mexeu. */
function approvedRelations(shown: JournalRelation[], before: JournalRelation[], next: JournalRelation[]): JournalRelation[] {
    const [old, now] = [before, next].map((rows) => new Map(rows.map((row) => [relationKey(row), row]))) as [Map<string, JournalRelation>, Map<string, JournalRelation>]
    const changed = new Map(next.flatMap((row) => (old.has(relationKey(row)) && sameRelation(old.get(relationKey(row))!, row) ? [] : [[relationKey(row), row] as const])))
    const kept = shown.flatMap((row) => {
        const key = relationKey(row)
        return old.has(key) && !now.has(key) ? [] : [changed.get(key) ?? row]
    })
    const known = new Set(kept.map(relationKey))
    return [...kept, ...[...changed.values()].filter((row) => !known.has(relationKey(row)))]
}

/**
 * O texto de onde sai a nova cópia dos jogadores. Ainda passa pela limpeza de segredos, como qualquer outro. `next` é o texto aprovado
 * com o compartilhamento que já vale para eles. `null` = a mudança não tem lugar certo no texto deles: fica o anterior.
 */
export async function approvedDraft(campaignId: string, was: JournalPublication, before: JournalEntryContent, next: JournalEntryContent, session: ClientSession): Promise<JournalEntryContent | null> {
    const secrets = [...new Set([...secretNames(next), ...(was.sealed?.secrets ?? [])])]
    const hidden = new Set(secrets.map(nameKey))
    const body = await approvedBody(campaignId, was.sealed?.body ?? was.body, before.body, next.body, secrets, session)
    if (body === null) return null
    return {
        status: was.status,
        title: next.title !== before.title && was.title === before.title ? next.title : was.title,
        body,
        tags: was.tags,
        aliases: [...(was.aliases ?? []).filter((alias) => !hidden.has(nameKey(alias.name))), ...secrets.map((name) => ({ name, secret: true }))],
        relations: approvedRelations(was.relations, before.relations, next.relations),
        attachments: was.sealed?.attachments ?? was.attachments,
        subject: was.subject,
        sources: was.sources,
        timeline: was.timeline,
        details: approvedDetails(was.details ?? null, before.details ?? null, next.details ?? null),
        search: "",
    }
}
