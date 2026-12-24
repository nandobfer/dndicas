import { PLAN_KIND_LABELS, PLAN_SECTION_LABELS } from "../plan/constants"
import { planBlockSchema, planChangesSchema, type PlanBlock, type PlanChanges } from "../plan/schema"
import type { PlanNode } from "../plan/types"
import { PREP_BLOCK_LABELS } from "../session-prep/constants"
import { prepContentSchema, type PrepContent } from "../session-prep/schema"
import { fieldsOf, fieldValue, withField } from "../session-prep/types"

/**
 * O texto de um item, campo a campo (DND-134). Só o texto entra aqui: ids, mapa, imagem, elenco e ligações nunca fazem parte de um
 * ajuste, então continuam como estão por construção. Módulo puro.
 */
export type Fields = Record<string, string>
export type Subject = { kind: "node"; node: PlanNode } | { kind: "brief"; block: PlanBlock } | { kind: "script"; content: PrepContent }

type Row = { id: string; text: string }
const rowsAs = (prefix: string, rows: readonly Row[]): [string, string][] => rows.map((row) => [`${prefix}:${row.id}`, row.text])
const withRows = <T extends Row>(prefix: string, rows: readonly T[], fields: Fields): T[] => rows.map((row) => ({ ...row, text: fields[`${prefix}:${row.id}`] ?? row.text }))

export function readFields(subject: Subject): Fields {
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
export function fieldLabels(subject: Subject): Record<string, string> {
    const own = subject.kind === "script" ? Object.fromEntries(fieldsOf(subject.content.kind).map((row) => [row.key, row.label])) : {}
    const names = subject.kind === "script" && subject.content.kind === "encounter" ? new Map(subject.content.participants.map((row) => [`role:${row.id}`, `Papel de ${row.name}`])) : new Map<string, string>()
    return Object.fromEntries(Object.keys(readFields(subject)).map((key) => [key, key === "title" ? "Nome" : key === "summary" ? "Resumo" : (own[key] ?? names.get(key) ?? ROW_LABELS[key.split(":")[0]!] ?? "Texto")]))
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
        ...(milestone ? { milestone: { conditions: withRows("condition", milestone.conditions, fields), choices: withRows("choice", milestone.choices, fields), consequences: withRows("consequence", milestone.consequences, fields) } } : {}),
    })
    return changes.success ? changes.data : null
}
export function writeBrief(block: PlanBlock, fields: Fields): PlanBlock | null {
    const next = planBlockSchema.safeParse({ ...block, title: fields.title ?? block.title, text: fields.text ?? block.text, ways: withRows("way", block.ways, fields) })
    return next.success ? next.data : null
}
export function writeScript(content: PrepContent, fields: Fields): PrepContent | null {
    let next: PrepContent = { ...content, title: fields.title ?? content.title }
    for (const { key } of fieldsOf(content.kind)) if (fields[key] !== undefined) next = withField(next, key, fields[key])
    if (next.kind === "clue") next = { ...next, ways: withRows("way", next.ways, fields) }
    if (next.kind === "encounter") next = { ...next, checks: withRows("check", next.checks, fields), participants: next.participants.map((row) => ({ ...row, role: fields[`role:${row.id}`] ?? row.role })) }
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
