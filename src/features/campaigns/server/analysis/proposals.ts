import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import type { AnalysisAlert } from "../../analysis/constants"
import { nameScore, type WikiRecord } from "../../analysis/matching"
import type { WikiProposal } from "../../analysis/types"
import { type Addition, contribute, correctedBody, isIntact, revise } from "../../analysis/contribution"
import { contradicts, wikiDetailsOf, wikiGroupOf, type WikiContent } from "../../analysis/wiki"
import { mentions, nameKey } from "../../journal/aliases"
import { isStoryFact, type JournalEntryKind } from "../../journal/constants"
import { DETAIL_TARGET_KINDS } from "../../journal/details"
import type { JournalSource } from "../../models/journal"
import type { Applied, ItemDoc, Waiting } from "../../models/session-analysis"
import { missing } from "../access"
import type { JournalViewer } from "../journal/visibility"
import { effective } from "./dto"
import { createFrom, entrySources, fieldsOf, liveEntry, nextOrder, saveFields, type Done } from "./entry-fields"
import { editWith } from "./epochs"
import { laterThan, type Later } from "./later"
import { approvalOf, type Approval } from "./legacy"
import { loadRecords, recordOf } from "./records"
import { evidenceKey, loadSource, type AnalysisSource } from "./source"

/** Propostas para o diário (DND-103): como estão diante do diário de agora, e a aplicação na entrada. */
export const wikiOf = (item: Pick<ItemDoc, "machine" | "edit">) => effective(item) as unknown as WikiContent

/**
 * Destino da proposta com os registros de agora. "Entrada nova" só vale se não surgiu, depois da proposta ou da última
 * edição do mestre, um registro com o mesmo nome; registro excluído pede outra escolha.
 */
export function settleProposal(item: Pick<ItemDoc, "machine" | "edit" | "applied">, records: WikiRecord[]) {
    const content = wikiOf(item)
    const known = (id: string) => recordOf(records, id)?.id
    const options = [...new Set(content.options.flatMap((id) => known(id) ?? []))]
    const applied = item.applied && records.find((record) => record.entry?.id === item.applied!.entryId)
    if (applied) return { content, record: applied, target: applied.id as string | null, options }
    const record = recordOf(records, content.target)
    if (record) return { content, record, target: record.id as string | null, options }
    if (content.target !== "new") return { content, record: undefined, target: null, options }
    const twins = records.filter((r) => !options.includes(r.id) && wikiGroupOf(r.kind) === wikiGroupOf(content.kind) && nameScore(content.title, r) === 1).map((r) => r.id)
    return { content, record: undefined, target: twins.length ? null : "new", options: [...options, ...twins] }
}

export function proposalDto(item: ItemDoc, records: WikiRecord[], later?: Later, approval?: Approval): { proposal: WikiProposal; alerts: AnalysisAlert[] } {
    const { content, record, target, options } = settleProposal(item, records)
    const entry = record?.entry ?? null
    const open = item.status === "pending"
    const { made, unknown } = (item.applied && entry && approval) || {}
    const intact = !unknown && (!entry || !made || isIntact(entry.body, made))
    const alerts: AnalysisAlert[] = [
        ...item.alerts.filter((alert) => alert === "evidence" || alert === "private"),
        ...(open && !target ? (["ambiguous"] as const) : []),
        ...(open && entry && (content.conflict || contradicts(entry.status, content.status)) ? (["divergent"] as const) : []),
        ...(open && entry && !item.applied && content.base !== null && content.base !== entry.revision ? (["changed"] as const) : []),
    ]
    return {
        proposal: {
            title: content.title,
            kind: content.kind,
            text: content.text,
            status: content.status,
            aliases: content.aliases.map(({ name, secret }) => ({ name, secret })),
            relations: content.relations.map(({ name, label, type }) => ({ name, label, ...(type ? { type } : {}), known: !!entryNamed(records, name) })),
            timeline: content.timeline ? { order: content.timeline.order, label: content.timeline.label } : null,
            details: content.details ?? null,
            attachments: [...content.attachments],
            mode: content.mode,
            target,
            options: [...new Set([...(record ? [record.id] : []), ...options])].flatMap((id) => {
                const option = recordOf(records, id)
                return option ? [{ id, title: option.title, kind: option.kind, entry: !!option.entry }] : []
            }),
            conflict: content.conflict,
            current: entry && record ? { entryId: entry.id, revision: entry.revision, kind: record.kind, title: record.title, body: entry.body, status: entry.status, details: entry.details ?? null, pending: entry.pending, visibility: entry.visibility.mode } : null,
            applied: item.applied ? { entryId: item.applied.entryId, intact, ...(unknown ? { unknown } : {}), created: !!item.applied.created, ...(open && entry && made ? { next: correctedBody(entry.body, made, intact ? content : { ...content, mode: "append" }) } : {}) } : null,
            waiting: (item.waiting ?? []).map((link) => link.name),
            locked: entry ? [...(later?.fields.get(entry.id) ?? [])] : [],
        },
        alerts,
    }
}

/** Entrada única com esse nome; mais de uma, ou nenhuma, deixa a relação de fora. */
function entryNamed(records: WikiRecord[], name: string) {
    const found = records.filter((record) => record.entry && nameScore(name, record) === 1)
    return found.length === 1 ? found[0]! : undefined
}

/** Entradas aprovadas nesta revisão que contam o mesmo que um item do roteiro: as que citam as mesmas fontes, da mais parecida à menos. */
export function planSuggestions(item: Pick<ItemDoc, "machine" | "edit" | "evidence">, rows: ItemDoc[], records: WikiRecord[]): { entryId: string; title: string }[] {
    const session = effective(item).kind === "session"
    const cited = new Set(item.evidence.map(evidenceKey))
    return rows
        .flatMap((row) => {
            if (row.group !== "wiki" || row.status !== "approved" || !row.applied) return []
            const record = records.find((r) => r.entry?.id === row.applied!.entryId)
            if (!record || record.kind !== (session ? "chapter" : "event")) return []
            const shared = row.evidence.filter((e) => cited.has(evidenceKey(e))).length
            return shared || session ? [{ entryId: row.applied.entryId, title: record.title, shared }] : []
        })
        .sort((a, b) => b.shared - a.shared)
        .map(({ entryId, title }) => ({ entryId, title }))
}

export type SensitiveNames = { unpublished: { name: string; key: string }[]; secret: { name: string; key: string }[] }
/** Nomes que os jogadores podem não conhecer: NPC sem entrada que eles vejam e apelido secreto. */
export function sensitiveNames(records: WikiRecord[]): SensitiveNames {
    const named = (names: string[]) => names.map((name) => ({ name, key: nameKey(name) })).filter(({ key }) => key.length > 1)
    const secrets = (record: WikiRecord) => (record.entry?.aliases ?? []).filter((alias) => alias.secret).map((alias) => alias.name)
    return {
        unpublished: records
            .filter((record) => record.kind === "npc" && (!record.entry || record.entry.visibility.mode === "master"))
            .flatMap((record) => named(record.names.filter((name) => !secrets(record).includes(name)))),
        secret: records.flatMap((record) => named(secrets(record))),
    }
}
export function nameAlerts(texts: (string | undefined)[], names: SensitiveNames): AnalysisAlert[] {
    const text = texts.filter(Boolean).join("\n")
    const key = nameKey(text)
    const cited = (list: SensitiveNames["secret"]) => list.some((row) => key.includes(row.key) && mentions(text, row.name))
    return [...(cited(names.unpublished) ? (["unpublished"] as const) : []), ...(cited(names.secret) ? (["secret"] as const) : [])]
}

const refuse = (message: string, code?: string) => new DomainError(409, message, code)
const stale = () => refuse("O diário mudou desde que você abriu a proposta. Confira a comparação e aprove de novo.", "REVISION_CONFLICT")
/** O mestre mexeu no trecho depois de aprovar: só ele decide o que fazer com o texto que está lá. */
export const textChanged = () => refuse("O trecho desta proposta foi alterado ou repetido no diário. Confira a comparação e escolha o que fazer com ele.", "TEXT_CHANGED")
/** Aprovação antiga, sem registro do que acrescentou: o texto pode ser do mestre, e nada sai sem ele escolher. */
export const textUnknown = () => refuse("Este texto está no diário, mas não dá para saber se foi a aprovação que o acrescentou. Escolha o que fazer com ele.", "TEXT_UNKNOWN")

/** `keep`: o texto do diário fica como está; `append`: o da proposta entra assim mesmo. */
export type OnChanged = "keep" | "append"
export interface ApplyContext {
    source: AnalysisSource
    records: WikiRecord[]
    later: Later
}
export const applyContext = async (viewer: Pick<JournalViewer, "campaignId">, session: ClientSession, id: string): Promise<ApplyContext> => {
    const source = await loadSource(viewer.campaignId, id, session)
    if (!source) throw missing()
    return { source, records: await loadRecords(viewer.campaignId, id, session), later: await laterThan(source, session) }
}

/** Os nomes citados, trocados pelas entradas. O que ainda não tem entrada fica à espera de uma proposta desta revisão. */
function resolveNames(records: WikiRecord[], { relations, details = null }: Pick<WikiContent, "relations" | "details">, self: string | undefined, since: JournalSource | undefined) {
    const waiting: Waiting[] = []
    const linked = relations.flatMap(({ name, label, type }) => {
        // Começou na sessão que está sendo revisada.
        const extra = { ...(type ? { type } : {}), ...(since ? { since } : {}) }
        const id = entryNamed(records, name)?.entry?.id
        if (!id) waiting.push({ field: "relation", name, label, ...extra })
        return id && id !== self ? [{ entryId: id, label, ...extra }] : []
    })
    const target = (field: "holder" | "location") => {
        const name = details?.[field]
        if (!name) return null
        const record = entryNamed(records, name)
        if (!record) waiting.push({ field, name, label: "" })
        return record && acceptsKind(field, record.kind) && record.entry!.id !== self ? record.entry!.id : null
    }
    return { relations: linked, details: details && { ...details, holder: target("holder"), location: target("location") }, waiting }
}
export const acceptsKind = (field: "holder" | "location", kind: JournalEntryKind) => (DETAIL_TARGET_KINDS[field] as readonly JournalEntryKind[]).includes(kind)

/** Só troca o título da entrada quando o mestre escreveu outro na proposta. */
function titleFor(item: ItemDoc, current: string): string | null {
    const wanted = typeof item.edit?.title === "string" && item.edit.title ? item.edit.title : null
    if (!item.applied || item.applied.made?.title?.after === current) return wanted
    return wanted === item.applied.title ? null : wanted
}

/**
 * Leva a proposta à entrada, na transação da revisão. `seen` é a revisão da entrada que o mestre comparou. A que já tinha sido aplicada
 * troca o que acrescentou, no mesmo lugar, em vez de acrescentar de novo.
 */
export async function applyProposal(viewer: JournalViewer, session: ClientSession, item: ItemDoc, { source, records, later }: ApplyContext, seen: number | null, changed?: OnChanged): Promise<{ applied: Applied; waiting: Waiting[]; done: Done; names: string[]; kind: JournalEntryKind }> {
    const { content, record, target } = settleProposal(item, records)
    if (!target) throw refuse("Escolha a que registro a proposta se refere antes de aprovar.", "AMBIGUOUS")
    if ((record?.entry?.revision ?? null) !== seen) throw stale()
    const before = record?.entry ? await liveEntry(viewer.campaignId, record.entry.id, session) : null
    if (record?.entry && !before) throw missing()
    const sources = entrySources(source, item.evidence)
    const { relations, details, waiting } = resolveNames(records, content, record?.entry?.id, sources[0])
    const kind = before?.kind ?? content.kind
    const timed = content.timeline && !before?.draft.timeline ? { order: content.timeline.order ?? (await nextOrder(viewer.campaignId, later, session)), label: content.timeline.label } : null
    const add: Addition = {
        title: before ? titleFor(item, before.draft.title) : null,
        mode: content.mode,
        text: content.text,
        status: content.status,
        aliases: content.aliases,
        relations,
        attachments: content.attachments,
        sources,
        timeline: timed,
        details: details && wikiDetailsOf(kind, details),
        // Veio do que foi jogado; o que não é acontecimento mantém a marca que tinha.
        happened: isStoryFact(kind, before?.draft.timeline ?? timed),
    }
    const names = [content.title, ...content.aliases.map((alias) => alias.name), ...(record?.names ?? [])]
    if (!before) {
        const created = await createFrom(viewer, session, source, item, kind, content.title, add, record?.subject ?? null)
        return { ...created, waiting, names, kind }
    }
    const fields = fieldsOf(before)
    const held = later.fields.get(String(before._id)) ?? new Set()
    const again = item.applied?.entryId === String(before._id) ? item.applied : undefined
    const { made, unknown } = (again && (await approvalOf(viewer.campaignId, item, session))) || {}
    // Sem saber de quem é o trecho, manter o texto vale também para as épocas.
    const edit = editWith({ ...add, ...(unknown && changed === "keep" ? { text: "" } : {}) }, changed === "append", made, unknown)
    if (made && (unknown || !isIntact(fields.body, made))) {
        if (!changed) throw unknown ? textUnknown() : textChanged()
        // Nenhuma das escolhas apaga o que o mestre escreveu no lugar do trecho.
        Object.assign(add, { mode: "append", ...(changed === "keep" ? { text: "" } : {}) })
    }
    // A cronologia que veio desta proposta sai junto com ela e volta no mesmo lugar.
    if (made?.timeline && fields.timeline) Object.assign(add, { timeline: { order: fields.timeline.order, label: content.timeline?.label || fields.timeline.label }, happened: true })
    const { entry, contribution } = made ? revise(fields, made, add, held) : contribute(fields, add, held)
    const done = await saveFields(viewer, session, before, entry, { source, item: item._id, made: contribution, edit }, { release: true })
    const revision = before.revision + 1
    return { applied: { entryId: String(before._id), at: Date.now(), made: contribution, title: entry.title, ...(again?.created ? { created: true, ...(again.revision === before.revision ? { revision } : {}) } : { revision }) }, waiting, done, names, kind }
}
