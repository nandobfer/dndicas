import { excerptAround, foldAccents } from "@/features/campaign-shared/journal/search"
import { hasRecollection } from "../conclusion/recollection"
import { Assets } from "../../models/media"
import { CampaignModel, MemberModel } from "../../models"
import { JournalEntries, JournalNotes, JournalStates, type JournalEntryDoc, type JournalNoteDoc, type JournalStateDoc } from "../../models/journal"
import { JOURNAL_ENTRY_KINDS, JOURNAL_LIMITS, type JournalEntryKind } from "../../journal/constants"
import type { JournalGalleryItem, JournalSearchDto, JournalSummaryDto } from "../../journal/types"
import { userLabels } from "../dto"
import { authorizedUsers } from "../table-realtime"
import { secretNames } from "./blocks"
import { fileName, fileUrl, projectTexts, searchText } from "./dto"
import { knowledgeMatching, knownText, type Known } from "./knowledge-view"
import { contentOf, kindField, kindOf, recentSort, journalVisibilityFilter, noteVisibilityFilter, type JournalViewer } from "./visibility"
import { withoutJournalLinks } from "./markdown"
import { stateDto } from "./state"

/** Busca, galeria e resumo do diário (DND-102): o filtro de visibilidade entra na própria consulta. */

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&")
/** Corpo que o leitor recebe, por entrada: o jogador nunca vê um apelido que virou secreto depois de o texto ser salvo. */
async function readableBodies(viewer: JournalViewer, docs: JournalEntryDoc[]): Promise<string[]> {
    const bodies = docs.map((doc) => contentOf(doc, viewer)?.body ?? "")
    if (viewer.owner) return bodies
    return (await projectTexts(viewer, bodies, [], true)).items.map((item) => item.text)
}

/** O campo `search` já está sem acentos: o termo também. */
export const searchPattern = (query: string) => escapeRegex(foldAccents(query.trim()))

const SEARCH_BATCH = 40
interface EntryHit {
    doc: JournalEntryDoc
    title: string
    excerpt: string
    /** Informações sem as quais a entrada não estaria no resultado. */
    known: Known[]
}
/**
 * Até `limit + 1` entradas que casam com o que o leitor recebe. O índice é o da cópia pública e pode ter um rótulo que hoje é secreto: esse
 * resultado cai aqui, antes de contar, para que "há mais" não o denuncie.
 */
async function entryHits(viewer: JournalViewer, query: string, limit: number, offset: number): Promise<EntryHit[]> {
    const told = await knowledgeMatching(viewer, query)
    const term = foldAccents(query.trim())
    const field = viewer.owner ? "draft.search" : "publication.search"
    const filter = { $and: [journalVisibilityFilter(viewer), { $or: [{ [field]: { $regex: searchPattern(query) } }, ...(told.size ? [{ _id: { $in: [...told.keys()] } }] : [])] }] }
    const hits: EntryHit[] = []
    for (let skip = 0; hits.length <= limit; skip += SEARCH_BATCH) {
        const docs = await JournalEntries.find(filter).sort(recentSort(viewer)).skip(skip).limit(SEARCH_BATCH).lean<JournalEntryDoc[]>()
        const bodies = await readableBodies(viewer, docs)
        docs.forEach((doc, index) => {
            const content = contentOf(doc, viewer)
            if (!content) return
            const body = bodies[index]!
            const { title } = content
            const matches = viewer.owner ? content.search.includes(term) : searchText({ ...content, body }).includes(term)
            const known = told.get(String(doc._id))
            // Só uma correspondência legível conta para o deslocamento.
            if (!matches && !known) return
            if (offset > 0) {
                offset--
                return
            }
            if (matches) return void hits.push({ doc, title, excerpt: excerptAround(withoutJournalLinks(body) || title, query), known: [] })
            if (known) hits.push({ doc, title, excerpt: excerptAround(knownText(known[0]!.dto), query), known: known.slice(0, 1) })
        })
        if (docs.length < SEARCH_BATCH) break
    }
    return hits.slice(0, limit + 1)
}

/** `onEntry` recebe o documento de cada entrada devolvida e o que o leitor sabe dela: quem guarda o resultado registra de que trechos ele depende. */
export async function searchJournal(viewer: JournalViewer, query: string, limit: number = JOURNAL_LIMITS.searchGroup, onEntry?: (doc: JournalEntryDoc, known: Known[]) => void, offset = 0): Promise<JournalSearchDto> {
    const pattern = searchPattern(query)
    const [hits, notes, state] = await Promise.all([
        entryHits(viewer, query, limit, offset),
        JournalNotes.find({ ...noteVisibilityFilter(viewer), search: { $regex: pattern } })
            .sort({ updatedAt: -1, _id: -1 })
            .skip(offset)
            .limit(limit + 1)
            .lean<JournalNoteDoc[]>(),
        JournalStates.findOne({ campaignId: viewer.campaignId }).lean<JournalStateDoc>(),
    ])
    const stateFields = await stateDto(viewer, state)
    const term = foldAccents(query.trim())
    hits.slice(0, limit).forEach(({ doc, known }) => onEntry?.(doc, known))
    const stateSource = viewer.owner && stateFields.draft ? stateFields.draft : stateFields
    const stateText = [stateSource.scene, stateSource.location, stateSource.situation, stateSource.pendingDecision].map(withoutJournalLinks).join("\n")
    return {
        query,
        entries: {
            hasMore: hits.length > limit,
            items: hits.slice(0, limit).map(({ doc, title, excerpt }) => ({ id: String(doc._id), kind: kindOf(doc, viewer), title, status: contentOf(doc, viewer)!.status ?? null, excerpt, ...(viewer.owner && doc.visibility.mode === "master" ? { masterOnly: true } : {}) })),
        },
        notes: {
            hasMore: notes.length > limit,
            items: notes.slice(0, limit).map((doc) => ({ id: String(doc._id), title: doc.title, excerpt: excerptAround(withoutJournalLinks(doc.body) || doc.title, query), shared: doc.memberId !== viewer.memberId })),
        },
        state: foldAccents(stateText).includes(term) ? { excerpt: excerptAround(stateText, query) } : null,
    }
}

const imageFilter = { status: "ready", mime: { $regex: "^image/" } }

/** Parte de `images`, calculado ao gravar: não lê o corpo das entradas, e o limite conta só as que têm imagem da campanha. */
export async function gallery(viewer: JournalViewer): Promise<JournalGalleryItem[]> {
    const root = viewer.owner ? "draft" : "publication"
    const path = `${root}.images`
    const filter = journalVisibilityFilter(viewer)
    const ids = await JournalEntries.distinct(path, filter)
    if (!ids.length) return []
    const assets = new Map((await Assets.find({ ...imageFilter, campaignId: viewer.campaignId, _id: { $in: ids } }).select({ name: 1, thumbnail: 1 }).lean()).map((asset) => [String(asset._id), asset]))
    if (!assets.size) return []
    const docs = await JournalEntries.find({ ...filter, [path]: { $in: [...assets.keys()] } })
        .sort(recentSort(viewer))
        .limit(200)
        .select({ kind: 1, "publication.kind": 1, "draft.aliases": 1, [`${root}.title`]: 1, [path]: 1 })
        .lean<JournalEntryDoc[]>()
    return docs.flatMap((doc) => {
        const content = contentOf(doc, viewer)
        const entryId = String(doc._id)
        return (content?.images ?? []).flatMap((assetId) => {
            const asset = assets.get(assetId)
            if (!asset) return []
            return [{ id: `${entryId}-${assetId}`, entryId, entryKind: kindOf(doc, viewer), entryTitle: content!.title, name: fileName(viewer, { name: asset.name, mime: "image/" }, secretNames(doc.draft)), url: fileUrl(viewer, entryId, assetId), thumbnailUrl: asset.thumbnail ? fileUrl(viewer, entryId, assetId, true) : null }]
        })
    })
}

/** Ids de tudo o que o leitor vê: quem devolve contagens a partir daqui sabe exatamente de quais fontes elas dependem. */
export async function visibleSources(viewer: JournalViewer): Promise<{ entries: { id: string; kind: JournalEntryKind }[]; notes: string[] }> {
    const [entries, notes] = await Promise.all([
        JournalEntries.find(journalVisibilityFilter(viewer)).select({ kind: 1, "publication.kind": 1 }).lean(),
        JournalNotes.find(noteVisibilityFilter(viewer)).select({ _id: 1 }).lean(),
    ])
    return { entries: entries.map((row) => ({ id: String(row._id), kind: kindOf(row, viewer) })), notes: notes.map((row) => String(row._id)) }
}

export async function summary(viewer: JournalViewer): Promise<JournalSummaryDto> {
    const filter = journalVisibilityFilter(viewer)
    const statusPath = viewer.owner ? "draft.status" : "publication.status"
    const [campaign, me, grouped, notes, state, quests, images, recollection] = await Promise.all([
        CampaignModel.findById(viewer.campaignId).select({ name: 1, status: 1 }).lean(),
        MemberModel.findById(viewer.memberId).select({ primaryColor: 1 }).lean(),
        JournalEntries.aggregate<{ _id: JournalEntryKind; count: number }>([{ $match: filter }, { $group: { _id: `$${kindField(viewer)}`, count: { $sum: 1 } } }]),
        JournalNotes.countDocuments(noteVisibilityFilter(viewer)),
        JournalStates.findOne({ campaignId: viewer.campaignId }).lean<JournalStateDoc>(),
        JournalEntries.find({ ...filter, [kindField(viewer)]: "quest", [statusPath]: "active" }).sort(recentSort(viewer)).limit(12).lean<JournalEntryDoc[]>(),
        gallery(viewer),
        hasRecollection(viewer),
    ])
    const counts = Object.fromEntries(JOURNAL_ENTRY_KINDS.map((kind) => [kind, grouped.find((row) => row._id === kind)?.count ?? 0])) as Record<JournalEntryKind, number>
    const dto: JournalSummaryDto = {
        campaignId: viewer.campaignId,
        name: campaign?.name ?? viewer.name,
        color: me?.primaryColor ?? "#60a5fa",
        status: (campaign?.status as "active" | "archived") ?? viewer.status,
        canEdit: viewer.owner && viewer.status === "active",
        myMemberId: viewer.memberId,
        counts: { ...counts, notes, images: images.length },
        ...(recollection ? { recollection } : {}),
        state: await stateDto(viewer, state),
        activeQuests: quests.flatMap((doc) => {
            const content = contentOf(doc, viewer)
            return content ? [{ id: String(doc._id), title: content.title }] : []
        }),
    }
    if (viewer.owner) {
        const players = await MemberModel.find({ campaignId: viewer.campaignId, status: "joined", role: "player" }).sort({ joinedAt: 1 }).select({ userId: 1 }).lean()
        const [labels, active] = await Promise.all([userLabels(players.map((player) => player.userId)), authorizedUsers(viewer.campaignId)])
        dto.members = players.map((player) => ({ memberId: String(player._id), name: labels.get(player.userId)?.name ?? "Jogador", ...(active.includes(player.userId) ? {} : { blocked: true as const }) }))
    }
    return dto
}
