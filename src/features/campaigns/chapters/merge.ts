import type { PlanSection } from "../plan/constants"
import { changedFields, keepClauseIds, keepClauses, matchDrafts } from "../structure/merge"
import { isCast, type ChapterAlert, type ChapterPartKind } from "./constants"
import { effectivePart, type ChapterPart, type PartContent } from "./types"

/**
 * O que acontece com cada parte quando o capítulo é preparado de novo (DND-129): o que o mestre escreveu, bloqueou, recusou, tirou
 * do plano ou já jogou nunca é trocado em silêncio. Módulo puro.
 */

export interface PartDraft {
    /** Parte que a IA disse estar atualizando. */
    id: string | null
    kind: ChapterPartKind
    section: PlanSection | null
    content: PartContent
    alerts: ChapterAlert[]
    target: string | null
    options: string[]
}

/** Seções com um texto só; as demais têm vários blocos, reconhecidos pelo nome. */
const SINGLE: ReadonlySet<string> = new Set<PlanSection>(["opening", "together", "success", "partial", "failure", "future"])

export const matchParts = (parts: readonly ChapterPart[], drafts: readonly PartDraft[]) => matchDrafts(parts, drafts, (section) => SINGLE.has(section))

/** O tempo de mesa e o ponto de parada só servem para dividir em sessões: mudar só isso não é novidade para o mestre. */
function novelty(before: PartContent, after: PartContent): Partial<PartContent> | null {
    const { minutes: _minutes, stop: _stop, required: _required, beat: _beat, ...fields } = changedFields(before, after) ?? {}
    return Object.keys(fields).length ? fields : null
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** `held`: o que já aconteceu ou está acontecendo. */
export function mergePart(part: ChapterPart, draft: PartDraft, held: ReadonlySet<string> = new Set()): ChapterPart {
    if (part.locked || part.status === "rejected" || held.has(part.id)) return part
    const before = part.status === "approved" ? effectivePart(part) : part.machine
    const content = { ...keepClauseIds(before, draft.content), ways: keepClauses(before.ways, draft.content.ways) }
    if (part.status === "approved") {
        // A ficha aplicada agora é um registro da campanha, comum a outros capítulos: só o mestre a muda.
        if (isCast(part.kind)) return part
        const update = novelty(before, content)
        const { take, ...rest } = part
        return { ...rest, machine: { ...part.machine, minutes: content.minutes, stop: content.stop, ...(content.required === undefined ? {} : { required: content.required, beat: content.beat }) }, update, ...(take !== undefined && same(update, part.update) ? { take } : {}), alerts: draft.alerts }
    }
    const changed = novelty(part.machine, content) !== null
    const choice = part.target ? { target: part.target, options: part.options } : { target: draft.target, options: draft.options }
    return { ...part, ...choice, machine: content, news: part.edit ? part.news || changed : false, alerts: draft.alerts }
}

/** Parte que a nova preparação não trouxe mais; `null` = sai da proposta. */
export function missingPart(part: ChapterPart, held: ReadonlySet<string> = new Set()): ChapterPart | null {
    if (part.status === "rejected" || part.locked || held.has(part.id)) return part
    if (part.status === "pending" && !part.edit) return null
    if (part.status === "approved" && isCast(part.kind)) return part
    return part.alerts.includes("gone") ? part : { ...part, alerts: [...part.alerts, "gone"] }
}

/** Parte que nasce de um rascunho novo. */
export const newPart = (draft: PartDraft, id: string): ChapterPart => ({ id, kind: draft.kind, section: draft.section, machine: draft.content, edit: null, update: null, news: false, alerts: draft.alerts, status: "pending", locked: false, target: draft.target, options: draft.options, last: null })

/** Refazer uma parte só: o que passou do espaço dela continua em partes novas, logo depois. A que o mestre fechou não muda nem ganha continuação. */
export function redoPart(parts: readonly ChapterPart[], id: string, [first, ...rest]: readonly PartDraft[], create: (draft: PartDraft) => string, held: ReadonlySet<string> = new Set()): ChapterPart[] {
    return parts.flatMap((part) => {
        if (part.id !== id || !first) return [part]
        const closed = part.locked || part.status === "rejected" || held.has(id) || (part.status === "approved" && isCast(part.kind))
        return [mergePart(part, first, held), ...(closed ? [] : rest.map((draft) => newPart(draft, draft.id ?? create(draft))))]
    })
}

export function mergeParts(parts: readonly ChapterPart[], drafts: readonly PartDraft[], create: (draft: PartDraft) => string, held: ReadonlySet<string> = new Set()): ChapterPart[] {
    const matches = matchParts(parts, drafts)
    const seen = new Set(matches.flatMap((part) => (part ? [part.id] : [])))
    return [
        ...drafts.map((draft, i): ChapterPart => {
            const part = matches[i]
            return part ? mergePart(part, draft, held) : newPart(draft, create(draft))
        }),
        ...parts.filter((part) => !seen.has(part.id)).flatMap((part) => missingPart(part, held) ?? []),
    ]
}
