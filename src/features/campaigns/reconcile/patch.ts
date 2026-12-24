import { PLAN_KIND_LABELS, PLAN_SECTION_LABELS } from "../plan/constants"
import { planBlockSchema, planChangesSchema, type PlanBlock, type PlanChanges } from "../plan/schema"
import type { PlanNode } from "../plan/types"
import { PREP_BLOCK_LABELS } from "../session-prep/constants"
import { prepContentSchema, type PrepContent, type PrepRef } from "../session-prep/schema"
import { fieldsOf, fieldValue, withField } from "../session-prep/types"

/**
 * O texto de um item, campo a campo (DND-134), e quem ou o que ele liga: a fonte de uma pista, quem participa, a recompensa (DND-143). Mapa,
 * imagem e fichas nunca fazem parte de um ajuste, então continuam como estão por construção. Módulo puro.
 */
export type Fields = Record<string, string>
export type Subject = { kind: "node"; node: PlanNode } | { kind: "brief"; block: PlanBlock } | { kind: "script"; content: PrepContent }

type Row = { id: string; text: string }
const rowsAs = (prefix: string, rows: readonly Row[]): [string, string][] => rows.map((row) => [`${prefix}:${row.id}`, row.text])
const withRows = <T extends Row>(prefix: string, rows: readonly T[], fields: Fields): T[] => rows.map((row) => ({ ...row, text: fields[`${prefix}:${row.id}`] ?? row.text }))

/* ------------------------------------------------------------------ ligações */

/**
 * Uma ligação também é um campo, com a chave `link:`. O valor é `entry:<id>`, `catalog:<tipo>:<id>`, `node:<id>` ou vazio; uma linha de encontro ou
 * de recompensa leva o nome junto (`entry:<id>|Tobias`), para os dois mudarem sempre ao mesmo tempo.
 */
const LINK = "link:"
export const isLink = (key: string) => key.startsWith(LINK)
export type LinkShape = "record" | "scene" | "row" | "records"
export const linkShape = (key: string): LinkShape => (key.startsWith("link:scene:") ? "scene" : key.startsWith("link:row:") ? "row" : key === "link:involved" ? "records" : "record")
export const entryLink = (id: string | null) => (id ? `entry:${id}` : "")
export const sceneLink = (id: string | null) => (id ? `node:${id}` : "")
export const refLink = (ref: PrepRef | null) => (!ref ? "" : ref.type === "entry" ? entryLink(ref.id) : `catalog:${ref.kind}:${ref.id}`)
export const rowLink = (link: string, name: string) => `${link}|${name}`
/** A ligação e o nome escrito de uma linha. */
export function splitRow(value: string): { link: string; name: string } {
    const at = value.indexOf("|")
    return at < 0 ? { link: value, name: "" } : { link: value.slice(0, at), name: value.slice(at + 1) }
}
/** O id de um valor deste tipo; nulo, sem ligação. Um valor malformado vira um id inválido, que as regras do item recusam. */
const idIn = (type: "entry" | "node", value: string) => (value === "" ? null : value.startsWith(`${type}:`) ? value.slice(type.length + 1) : "?")
const refIn = (value: string): PrepRef | null => {
    if (!value.startsWith("catalog:")) return value === "" ? null : { type: "entry", id: idIn("entry", value)! }
    const [, kind, id] = value.split(":")
    return { type: "catalog", kind, id } as PrepRef
}
/** A quem os campos se ligam: registros do diário e itens do catálogo. */
export const linkRefs = (fields: Fields): PrepRef[] =>
    Object.entries(fields).flatMap(([key, value]) => {
        const shape = isLink(key) ? linkShape(key) : null
        if (!shape || shape === "scene") return []
        return shape === "records" ? value.split(",").flatMap((one) => refIn(one) ?? []) : (refIn(shape === "row" ? splitRow(value).link : value) ?? [])
    })
const has = (fields: Fields, key: string) => fields[key] !== undefined

function linksOf(subject: Subject): [string, string][] {
    if (subject.kind === "node") return [["link:involved", subject.node.involved.map(entryLink).join(",")]]
    if (subject.kind === "brief") return [["link:about", entryLink(subject.block.entryId)], ...subject.block.ways.map((way): [string, string] => [`link:source:${way.id}`, entryLink(way.entryId)])]
    const { content } = subject
    if (content.kind === "npc") return [["link:about", refLink(content.ref)]]
    if (content.kind === "clue") return content.ways.flatMap((way): [string, string][] => [[`link:source:${way.id}`, refLink(way.source)], [`link:scene:${way.id}`, sceneLink(way.sceneId)]])
    const rows = content.kind === "encounter" ? content.participants : content.kind === "reward" ? content.items : []
    return rows.map((row) => [`link:row:${row.id}`, rowLink(refLink(row.ref), row.name)])
}
const withRow = <T extends { id: string; name: string; ref: PrepRef | null }>(row: T, fields: Fields): T => {
    if (!has(fields, `link:row:${row.id}`)) return row
    const { link, name } = splitRow(fields[`link:row:${row.id}`]!)
    return { ...row, ref: refIn(link), name }
}

/** O campo de uma linha do desfazer, que vem como `<item>:<campo>`. */
export const fieldOf = (id: string) => id.slice(id.indexOf(":") + 1)

/** O texto e as ligações. As ligações vêm por último. */
export const readFields = (subject: Subject): Fields => ({ ...readTexts(subject), ...Object.fromEntries(linksOf(subject)) })
export const textsIn = (fields: Fields): Fields => Object.fromEntries(Object.entries(fields).filter(([key]) => !isLink(key)))
function readTexts(subject: Subject): Fields {
    if (subject.kind === "node") {
        const { title, summary, milestone } = subject.node
        return Object.fromEntries([["title", title], ["summary", summary], ...(milestone ? [...rowsAs("condition", milestone.conditions), ...rowsAs("choice", milestone.choices), ...rowsAs("consequence", milestone.consequences)] : [])])
    }
    if (subject.kind === "brief") return Object.fromEntries([["title", subject.block.title], ["text", subject.block.text], ...rowsAs("way", subject.block.ways)])
    const { content } = subject
    return Object.fromEntries([
        ["title", content.title],
        ...fieldsOf(content.kind).map(({ key }): [string, string] => [key, fieldValue(content, key)]),
        ...(content.kind === "clue" ? rowsAs("way", content.ways) : []),
        ...(content.kind === "encounter" ? [...rowsAs("check", content.checks), ...content.participants.map((row): [string, string] => [`role:${row.id}`, row.role])] : []),
    ])
}

const ROW_LABELS: Record<string, string> = { condition: "Condição", choice: "Escolha", consequence: "Consequência", way: "Forma de chegar", check: "Teste", role: "Papel" }
function linkLabels(subject: Subject): Record<string, string> {
    const seen = { source: 0, scene: 0, row: 0 }
    return Object.fromEntries(
        linksOf(subject).map(([key]) => {
            const shape = key.split(":")[1]!
            if (shape === "involved") return [key, "Envolvidos"]
            if (shape === "about") return [key, "De quem ou do que fala"]
            const at = ++seen[shape as keyof typeof seen]
            return [key, shape === "source" ? `Fonte da forma ${at}` : shape === "scene" ? `Cena da forma ${at}` : subject.kind === "script" && subject.content.kind === "reward" ? `Recompensa ${at}` : `Participante ${at}`]
        }),
    )
}
export function fieldLabels(subject: Subject): Record<string, string> {
    const own = subject.kind === "script" ? Object.fromEntries(fieldsOf(subject.content.kind).map((row) => [row.key, row.label])) : {}
    const names = subject.kind === "script" && subject.content.kind === "encounter" ? new Map(subject.content.participants.map((row) => [`role:${row.id}`, `Papel de ${row.name}`])) : new Map<string, string>()
    const texts = Object.keys(readTexts(subject)).map((key) => [key, key === "title" ? "Nome" : key === "summary" ? "Resumo" : (own[key] ?? names.get(key) ?? ROW_LABELS[key.split(":")[0]!] ?? "Texto")])
    return { ...Object.fromEntries(texts), ...linkLabels(subject) }
}
export function subjectLabel(subject: Subject): string {
    if (subject.kind === "node") return PLAN_KIND_LABELS[subject.node.kind]
    return subject.kind === "brief" ? PLAN_SECTION_LABELS[subject.block.section] : PREP_BLOCK_LABELS[subject.content.kind]
}

/** O item com os campos trocados; `null` se o resultado não couber nas regras dele. Campo que ele não tem é ignorado. */
export function writeNode(node: PlanNode, fields: Fields): PlanChanges | null {
    const { milestone } = node
    const changes = planChangesSchema.safeParse({
        title: fields.title ?? node.title,
        summary: fields.summary ?? node.summary,
        ...(has(fields, "link:involved") ? { involved: [...new Set(fields["link:involved"]!.split(",").flatMap((value) => idIn("entry", value.trim()) ?? []))] } : {}),
        ...(milestone ? { milestone: { conditions: withRows("condition", milestone.conditions, fields), choices: withRows("choice", milestone.choices, fields), consequences: withRows("consequence", milestone.consequences, fields) } } : {}),
    })
    return changes.success ? changes.data : null
}
export function writeBrief(block: PlanBlock, fields: Fields): PlanBlock | null {
    const next = planBlockSchema.safeParse({ ...block, title: fields.title ?? block.title, text: fields.text ?? block.text, entryId: has(fields, "link:about") ? idIn("entry", fields["link:about"]!) : block.entryId, ways: withRows("way", block.ways, fields).map((way) => (has(fields, `link:source:${way.id}`) ? { ...way, entryId: idIn("entry", fields[`link:source:${way.id}`]!) } : way)) })
    return next.success ? next.data : null
}
export function writeScript(content: PrepContent, fields: Fields): PrepContent | null {
    let next: PrepContent = { ...content, title: fields.title ?? content.title }
    for (const { key } of fieldsOf(content.kind)) if (fields[key] !== undefined) next = withField(next, key, fields[key])
    if (next.kind === "npc" && has(fields, "link:about")) next = { ...next, ref: refIn(fields["link:about"]!) }
    if (next.kind === "clue")
        next = {
            ...next,
            ways: withRows("way", next.ways, fields).map((way) => ({
                ...way,
                ...(has(fields, `link:source:${way.id}`) ? { source: refIn(fields[`link:source:${way.id}`]!) } : {}),
                ...(has(fields, `link:scene:${way.id}`) ? { sceneId: idIn("node", fields[`link:scene:${way.id}`]!) } : {}),
            })),
        }
    if (next.kind === "reward") next = { ...next, items: next.items.map((row) => withRow(row, fields)) }
    if (next.kind === "encounter") next = { ...next, checks: withRows("check", next.checks, fields), participants: next.participants.map((row) => withRow({ ...row, role: fields[`role:${row.id}`] ?? row.role }, fields)) }
    const parsed = prepContentSchema.safeParse(next)
    return parsed.success ? parsed.data : null
}

/** Os campos que o item tem, aceita e que ficam diferentes. `null`: algum deles não cabe. */
export function usable(subject: Subject, fields: Fields): Fields | null {
    const before = readFields(subject)
    const known = Object.fromEntries(Object.entries(fields).filter(([key]) => key in before))
    const after = ((): Fields | null => {
        if (subject.kind === "node") {
            const changes = writeNode(subject.node, known)
            return changes && readFields({ kind: "node", node: { ...subject.node, ...changes } as PlanNode })
        }
        if (subject.kind === "brief") {
            const block = writeBrief(subject.block, known)
            return block && readFields({ kind: "brief", block })
        }
        const content = writeScript(subject.content, known)
        return content && readFields({ kind: "script", content })
    })()
    return after && changed(before, after)
}

/** O que `after` tem de diferente. */
export const changed = (before: Fields, after: Fields): Fields => Object.fromEntries(Object.entries(after).filter(([key, value]) => key in before && before[key] !== value))

/** Campos que mudaram depois de a proposta ser escrita, a não ser para o mesmo texto que ela traz. */
export const clashes = (base: Fields, now: Fields, next: Fields): string[] => Object.keys(next).filter((key) => now[key] !== base[key] && now[key] !== next[key])
/** Os campos trazidos pela proposta que ninguém mudou desde `base`. No que mudou, vale o texto de agora até o mestre escolher outro. */
export const untouched = (proposed: Fields, base: Fields, now: Fields): Fields => Object.fromEntries(Object.entries(proposed).filter(([key]) => now[key] === base[key]))
export const sameFields = (a: Fields, b: Fields) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([key, value]) => b[key] === value)

export interface Rollback {
    /** Campos que voltam. */
    back: Fields
    /** Campos que alguém mudou depois da aplicação: só o mestre decide. */
    edited: string[]
}
/** Desfazer em três vias: só volta sozinho o campo que ainda está como a aplicação o deixou. */
export function rollback(before: Fields, after: Fields, now: Fields): Rollback {
    const back: Fields = {}
    const edited: string[] = []
    for (const [key, value] of Object.entries(before)) {
        if (!(key in now) || now[key] === value) continue
        if (now[key] === after[key]) back[key] = value
        else edited.push(key)
    }
    return { back, edited }
}
