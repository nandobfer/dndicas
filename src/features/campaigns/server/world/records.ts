import mongoose, { type QueryFilter } from "mongoose"
import { withBasePath } from "@/lib/base-path"
import { UserNpcModel } from "@/features/monsters/models/user-npc"
import { foldAccents } from "@/features/campaign-shared/journal/search"
import { nameScore } from "../../analysis/matching"
import { catalogKindOf, type JournalCatalogKind } from "../../journal/constants"
import { nameKey } from "../../journal/aliases"
import { relationText } from "../../journal/relations"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { Characters, Npcs } from "../../models/preparation"
import { WORLD_KINDS, WORLD_LIMITS, type WorldKind } from "../../world/constants"
import type { WorldFilters } from "../../world/schema"
import type { WorldMatchDto, WorldPage, WorldRecordDetailDto, WorldRecordDto, WorldSheetDto, WorldUnlinkedDto } from "../../world/types"
import { catalogNames } from "../journal/catalog"
import { entryDtos } from "../journal/dto"
import { findVisibleEntry } from "../journal/entries"
import { withoutJournalLinks } from "../journal/markdown"
import { subjectIds, subjectKey } from "../journal/subjects"
import type { JournalViewer } from "../journal/visibility"

/** Registros do mundo para o mestre (DND-124). A rota confere a propriedade da campanha antes de chamar qualquer leitura. */

const key = (kind: string, id: string) => `${kind}:${id}`
const base = (viewer: JournalViewer) => ({ campaignId: viewer.campaignId, deletedAt: null })
export const excerptOf = (body: string, max = 160) => withoutJournalLinks(body).replace(/[#*_>`]+/g, "").replace(/\s+/g, " ").trim().slice(0, max)

interface Sheet extends WorldSheetDto {
    monster: string | null
    /** Instâncias da mesma origem são cópias umas das outras; sem origem, a ficha é única. */
    source: string | null
    origin: WorldUnlinkedDto["origin"]
    memberId: string | null
    detail: string
    portraitUrl: string | null
    createdAt: string | null
}

async function loadSheets(campaignId: string, only?: { characters: string[]; npcs: string[] }): Promise<Sheet[]> {
    const filter = { campaignId, active: true }
    const common = (row: { _id: unknown; portraitKey?: string | null; createdAt?: Date }, section: string) => ({
        id: String(row._id),
        portraitUrl: row.portraitKey ? withBasePath(`/api/campaigns/${campaignId}/${section}/${String(row._id)}/portrait`) : null,
        createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
    })
    const [characters, npcs] = await Promise.all([
        only && !only.characters.length ? [] : Characters.find(only ? { ...filter, _id: { $in: only.characters } } : filter).select({ "sheet.name": 1, "sheet.class": 1, "sheet.level": 1, memberId: 1, portraitKey: 1, createdAt: 1, revision: 1 }).sort({ _id: 1 }).limit(WORLD_LIMITS.unlinked).lean(),
        only && !only.npcs.length ? [] : Npcs.find(only ? { ...filter, _id: { $in: only.npcs } } : filter).select({ "statBlock.name": 1, "statBlock.challengeRating": 1, portraitKey: 1, createdAt: 1, revision: 1, instanceNumber: 1, sourceKind: 1, sourceId: 1 }).sort({ _id: 1 }).limit(WORLD_LIMITS.unlinked).lean(),
    ])
    return [
        ...characters.map((row): Sheet => {
            const sheet = row.sheet as { name?: string; class?: string; level?: number } | undefined
            const detail = [sheet?.class?.trim().slice(0, 60), sheet?.level ? `nível ${sheet.level}` : ""].filter(Boolean).join(", ")
            return { ...common(row, "characters"), kind: "character", name: String(sheet?.name || "Personagem"), revision: row.revision, instanceNumber: null, monster: null, source: null, origin: null, memberId: row.memberId, detail }
        }),
        ...npcs.map((row): Sheet => {
            const block = row.statBlock as { name?: string; challengeRating?: string } | undefined
            const source = row.sourceId ? `${row.sourceKind}:${row.sourceId}` : null
            return { ...common(row, "npcs"), kind: "npc", name: String(block?.name || "NPC"), revision: row.revision, instanceNumber: row.instanceNumber ?? null, monster: row.sourceKind === "monster" ? (row.sourceId ?? null) : null, source, origin: row.sourceKind, memberId: null, detail: block?.challengeRating ? `ND ${block.challengeRating}` : "" }
        }),
    ]
}

async function recordDtos(viewer: JournalViewer, docs: JournalEntryDoc[]): Promise<WorldRecordDto[]> {
    const subjects = docs.flatMap((doc) => (doc.draft.subject ? [doc.draft.subject] : []))
    const relations = [...new Set(docs.flatMap((doc) => doc.draft.relations.map((relation) => relation.entryId)))]
    const [entries, sheets, twins, existing] = await Promise.all([
        entryDtos(viewer, docs),
        loadSheets(viewer.campaignId, { characters: subjects.flatMap((s) => (s.kind === "character" ? [s.id] : [])), npcs: subjects.flatMap((s) => (s.kind === "npc" ? [s.id] : [])) }),
        subjects.length ? JournalEntries.find({ ...base(viewer), "draft.subject.id": subjectIds(subjects.map((s) => s.id)) }).select({ "draft.subject": 1, "draft.title": 1 }).lean() : [],
        relations.length ? JournalEntries.find({ ...base(viewer), _id: { $in: relations } }).distinct("_id") : [],
    ])
    const sheetOf = new Map(sheets.map((sheet) => [key(sheet.kind, sheet.id), sheet]))
    const alive = new Set(existing.map(String))
    // A origem anotada no registro vale antes da origem da ficha.
    const originOf = (doc: JournalEntryDoc): { kind: JournalCatalogKind; id: string } | null => {
        if (doc.draft.catalog) return { kind: doc.draft.catalog.kind, id: doc.draft.catalog.id }
        const subject = doc.draft.subject
        const monster = subject && sheetOf.get(subjectKey(subject))?.monster
        return monster && catalogKindOf(doc.kind) === "monster" ? { kind: "monster", id: monster } : null
    }
    const names = await catalogNames(docs.flatMap((doc) => originOf(doc) ?? []))
    return docs.map((doc, i) => {
        const entry = entries[i]!
        const subject = doc.draft.subject
        const found = subject ? sheetOf.get(subjectKey(subject)) : undefined
        const origin = originOf(doc)
        const image = entry.attachments.find((file) => file.mime.startsWith("image/"))
        return {
            entry,
            imageUrl: entry.portraitUrl ?? image?.thumbnailUrl ?? image?.url ?? null,
            catalog: origin ? { ...origin, name: names.get(key(origin.kind, origin.id))?.name ?? null } : null,
            sheet: found ? { kind: found.kind, id: found.id, name: found.name, revision: found.revision, instanceNumber: found.instanceNumber } : null,
            sheetRemoved: Boolean(subject && !found),
            removedRelations: doc.draft.relations.flatMap((relation) => (alive.has(relation.entryId) ? [] : [{ entryId: relation.entryId, label: relationText({ type: relation.type, label: relation.label ?? "" }) }])),
            duplicates: subject ? twins.flatMap((row) => (row.draft.subject && subjectKey(row.draft.subject) === subjectKey(subject) && String(row._id) !== entry.id ? [{ id: String(row._id), title: row.draft.title }] : [])) : [],
        }
    })
}

export async function worldCounts(viewer: JournalViewer): Promise<Record<WorldKind, number>> {
    const rows = await JournalEntries.aggregate<{ _id: string; count: number }>([{ $match: base(viewer) }, { $group: { _id: "$kind", count: { $sum: 1 } } }])
    return Object.fromEntries(WORLD_KINDS.map((kind) => [kind, rows.find((row) => row._id === kind)?.count ?? 0])) as Record<WorldKind, number>
}

export async function listRecords(viewer: JournalViewer, { kind, status, audience, q, cursor }: WorldFilters): Promise<WorldPage> {
    const filter: QueryFilter<JournalEntryDoc> = {
        ...base(viewer),
        kind: kind ?? { $in: [...WORLD_KINDS] },
        ...(status ? { "draft.status": status } : {}),
        ...(audience ? { "visibility.mode": audience } : {}),
        ...(q ? { "draft.search": { $regex: foldAccents(q).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") } } : {}),
    }
    const [docs, counts] = await Promise.all([
        JournalEntries.find(filter)
            .sort({ updatedAt: -1, _id: -1 })
            .skip(cursor)
            .limit(WORLD_LIMITS.page + 1)
            .lean<JournalEntryDoc[]>(),
        worldCounts(viewer),
    ])
    return { items: await recordDtos(viewer, docs.slice(0, WORLD_LIMITS.page)), next: docs.length > WORLD_LIMITS.page ? String(cursor + WORLD_LIMITS.page) : null, counts }
}

export async function getRecord(viewer: JournalViewer, id: string): Promise<WorldRecordDetailDto> {
    const doc = await findVisibleEntry(viewer, id)
    const [[record], sources] = await Promise.all([
        recordDtos(viewer, [doc]),
        JournalEntries.find({ ...base(viewer), "draft.relations.entryId": id, _id: { $ne: new mongoose.Types.ObjectId(id) } })
            .select({ kind: 1, "draft.title": 1, "draft.relations": 1 })
            .sort({ "draft.title": 1, _id: 1 })
            .limit(100)
            .lean(),
    ])
    return { ...record!, incoming: sources.map((row) => ({ entryId: String(row._id), kind: row.kind, title: row.draft.title, label: row.draft.relations.flatMap((relation) => (relation.entryId === id && !relation.until ? relationText({ type: relation.type, label: relation.label ?? "" }) || [] : [])).join(" · ") })) }
}

interface Named {
    names: string[]
    linked: boolean
    match: Omit<WorldMatchDto, "linkable">
}

/** Todos os registros com os nomes por que são conhecidos: título, apelidos e nome da ficha. */
async function loadNames(viewer: JournalViewer, sheets: Sheet[]): Promise<Named[]> {
    const names = new Map(sheets.map((sheet) => [key(sheet.kind, sheet.id), sheet.name]))
    const docs = await JournalEntries.find({ ...base(viewer), kind: { $in: [...WORLD_KINDS] } })
        .select({ kind: 1, revision: 1, "draft.title": 1, "draft.aliases": 1, "draft.subject": 1, "draft.body": 1 })
        .sort({ updatedAt: -1 })
        .limit(WORLD_LIMITS.names)
        .lean<JournalEntryDoc[]>()
    return docs.map(({ _id, kind, revision, draft }) => {
        const sheet = draft.subject ? names.get(subjectKey(draft.subject)) : undefined
        return { names: [draft.title, ...(draft.aliases ?? []).map((alias) => alias.name), ...(sheet ? [sheet] : [])], linked: Boolean(sheet), match: { id: String(_id), kind, title: draft.title, excerpt: excerptOf(draft.body, 120), revision } }
    })
}

const matching = (rows: Named[], name: string): WorldMatchDto[] =>
    rows
        .filter((row) => nameScore(name, row) === 1)
        .slice(0, WORLD_LIMITS.matches)
        .map((row) => ({ ...row.match, linkable: !row.linked && (row.match.kind === "character" || row.match.kind === "npc") }))

/** Registros que já atendem por este nome; a decisão de ser ou não o mesmo é do mestre. */
export async function findMatches(viewer: JournalViewer, name: string): Promise<WorldMatchDto[]> {
    if (nameKey(name).length < 2) return []
    return matching(await loadNames(viewer, await loadSheets(viewer.campaignId)), name)
}

/** Nome do monstro ou do NPC pessoal de onde cada ficha veio, por `Sheet.source`. */
async function originNames(viewer: JournalViewer, sheets: Sheet[]): Promise<Map<string, string>> {
    const ids = (origin: Sheet["origin"]) => [...new Set(sheets.flatMap((sheet) => (sheet.origin === origin && sheet.source ? [sheet.source.slice(sheet.source.indexOf(":") + 1)] : [])))]
    const own = ids("userNpc")
    const [monsters, npcs] = await Promise.all([
        catalogNames(ids("monster").map((id) => ({ kind: "monster" as const, id }))),
        own.length ? UserNpcModel.find({ _id: { $in: own }, userId: viewer.userId }).select({ name: 1 }).lean() : [],
    ])
    return new Map([...[...monsters].map(([source, { name }]) => [source, name] as const), ...npcs.map((row) => [key("userNpc", String(row._id)), row.name] as const)])
}

/**
 * Fichas da mesa fora do mundo. Cinco cópias do mesmo Goblin aparecem como um grupo; homônimos de origens diferentes são
 * indivíduos distintos e ficam separados. Nada é criado sozinho.
 */
export async function listUnlinked(viewer: JournalViewer): Promise<WorldUnlinkedDto[]> {
    const [sheets, linked] = await Promise.all([loadSheets(viewer.campaignId), JournalEntries.find({ ...base(viewer), "draft.subject": { $ne: null } }).select({ "draft.subject": 1 }).lean()])
    const taken = new Set(linked.map((row) => subjectKey(row.draft.subject!)))
    const free = sheets.filter((sheet) => !taken.has(key(sheet.kind, sheet.id)))
    if (!free.length) return []
    const [names, origins] = await Promise.all([loadNames(viewer, sheets), originNames(viewer, free)])
    const groups = new Map<string, WorldUnlinkedDto>()
    for (const sheet of free) {
        const id = sheet.source ? `${sheet.source}:${nameKey(sheet.name)}` : key(sheet.kind, sheet.id)
        const group = groups.get(id) ?? { kind: sheet.kind, name: sheet.name, origin: sheet.origin, originName: (sheet.source && origins.get(sheet.source)) || null, memberId: sheet.memberId, detail: sheet.detail, sheets: [], matches: matching(names, sheet.name) }
        group.sheets.push({ id: sheet.id, revision: sheet.revision, instanceNumber: sheet.instanceNumber, portraitUrl: sheet.portraitUrl, createdAt: sheet.createdAt })
        groups.set(id, group)
    }
    return [...groups.values()]
}
