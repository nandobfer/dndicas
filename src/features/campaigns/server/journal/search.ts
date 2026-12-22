import { excerptAround, foldAccents, plainText } from "@/features/campaign-shared/journal/search"
import { Assets } from "../../models/media"
import { CampaignModel, MemberModel } from "../../models"
import { JournalEntries, JournalNotes, JournalStates, type JournalEntryDoc, type JournalNoteDoc, type JournalStateDoc } from "../../models/journal"
import { JOURNAL_ENTRY_KINDS, JOURNAL_LIMITS, type JournalEntryKind } from "../../journal/constants"
import type { JournalGalleryItem, JournalSearchDto, JournalSummaryDto, JournalTimelineItem } from "../../journal/types"
import { userLabels } from "../dto"
import { assetsOf, projectTexts, searchText } from "./dto"
import { contentOf, kindField, kindOf, recentSort, journalVisibilityFilter, noteVisibilityFilter, type JournalViewer } from "./visibility"
import { withoutJournalLinks } from "./markdown"
import { stateDto } from "./state"
import { withBasePath } from "@/lib/base-path"

/** Busca, cronologia, galeria e resumo do diário (DND-102): o filtro de visibilidade entra na própria consulta. */

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&")
/** Corpo que o leitor recebe, por entrada: o jogador nunca vê um apelido que virou secreto depois da publicação. */
async function readableBodies(viewer: JournalViewer, docs: JournalEntryDoc[]): Promise<string[]> {
    const bodies = docs.map((doc) => contentOf(doc, viewer)?.body ?? "")
    if (viewer.owner) return bodies
    return (await projectTexts(viewer, bodies, [], true)).items.map((item) => item.text)
}

/** O campo `search` já está sem acentos: o termo também. */
export const searchPattern = (query: string) => escapeRegex(foldAccents(query.trim()))

/** `onEntry` recebe o texto de cada entrada devolvida: quem guarda o resultado registra de que trechos ele depende. */
export async function searchJournal(viewer: JournalViewer, query: string, limit: number = JOURNAL_LIMITS.searchGroup, onEntry?: (entryId: string, body: string) => void): Promise<JournalSearchDto> {
    const pattern = searchPattern(query)
    const field = viewer.owner ? "draft.search" : "publication.search"
    const [entries, notes, state] = await Promise.all([
        JournalEntries.find({ ...journalVisibilityFilter(viewer), [field]: { $regex: pattern } })
            .sort(recentSort(viewer))
            .limit(limit + 1)
            .lean<JournalEntryDoc[]>(),
        JournalNotes.find({ ...noteVisibilityFilter(viewer), search: { $regex: pattern } })
            .sort({ updatedAt: -1, _id: -1 })
            .limit(limit + 1)
            .lean<JournalNoteDoc[]>(),
        JournalStates.findOne({ campaignId: viewer.campaignId }).lean<JournalStateDoc>(),
    ])
    const [stateFields, bodies] = await Promise.all([stateDto(viewer, state), readableBodies(viewer, entries)])
    const term = foldAccents(query.trim())
    const hits = entries.flatMap((doc, index) => {
        const content = contentOf(doc, viewer)
        const body = bodies[index]!
        // O índice é o da publicação: se o termo só estava num rótulo que hoje é secreto, a entrada não pode aparecer.
        return content && (viewer.owner || searchText({ ...content, body }).includes(term)) ? [{ doc, content, body }] : []
    })
    hits.slice(0, limit).forEach(({ doc, body }) => onEntry?.(String(doc._id), body))
    const stateSource = viewer.owner && stateFields.draft ? stateFields.draft : stateFields
    const stateText = [stateSource.scene, stateSource.location, stateSource.situation, stateSource.pendingDecision].map(withoutJournalLinks).join("\n")
    return {
        query,
        entries: {
            hasMore: entries.length > limit,
            items: hits.slice(0, limit).map(({ doc, content, body }) => ({ id: String(doc._id), kind: kindOf(doc, viewer), title: content.title, status: content.status ?? null, excerpt: excerptAround(withoutJournalLinks(body) || content.title, query), ...(viewer.owner && !doc.publication ? { draft: true } : {}) })),
        },
        notes: {
            hasMore: notes.length > limit,
            items: notes.slice(0, limit).map((doc) => ({ id: String(doc._id), title: doc.title, excerpt: excerptAround(withoutJournalLinks(doc.body) || doc.title, query), shared: doc.memberId !== viewer.memberId })),
        },
        state: foldAccents(stateText).includes(term) ? { excerpt: excerptAround(stateText, query) } : null,
    }
}

export async function timeline(viewer: JournalViewer): Promise<JournalTimelineItem[]> {
    const path = viewer.owner ? "draft.timeline" : "publication.timeline"
    const docs = await JournalEntries.find({ ...journalVisibilityFilter(viewer), [path]: { $ne: null } })
        .sort({ [`${path}.order`]: 1, _id: 1 })
        .limit(300)
        .lean<JournalEntryDoc[]>()
    const bodies = await readableBodies(viewer, docs)
    return docs.flatMap((doc, index) => {
        const content = contentOf(doc, viewer)
        if (!content?.timeline) return []
        return [{ id: String(doc._id), kind: kindOf(doc, viewer), title: content.title, label: content.timeline.label, order: content.timeline.order, excerpt: plainText(withoutJournalLinks(bodies[index]!)).slice(0, 240) }]
    })
}

const imageFilter = { status: "ready", mime: { $regex: "^image/" } }

export async function gallery(viewer: JournalViewer): Promise<JournalGalleryItem[]> {
    const root = viewer.owner ? "draft" : "publication"
    const docs = await JournalEntries.find({ ...journalVisibilityFilter(viewer), $and: [{ $or: [{ [`${root}.attachments.0`]: { $exists: true } }, { [`${root}.body`]: { $regex: "#diario-imagem:" } }] }] })
        .sort(recentSort(viewer))
        .limit(200)
        .lean<JournalEntryDoc[]>()
    const files = docs.map((doc) => {
        const content = contentOf(doc, viewer)
        return content ? assetsOf(content) : []
    })
    const ids = files.flat()
    if (!ids.length) return []
    const assets = new Map((await Assets.find({ ...imageFilter, campaignId: viewer.campaignId, _id: { $in: [...new Set(ids)] } }).select({ name: 1, thumbnail: 1 }).lean()).map((asset) => [String(asset._id), asset]))
    const seen = new Set<string>()
    return docs.flatMap((doc, index) => {
        const content = contentOf(doc, viewer)
        const entryId = String(doc._id)
        return files[index]!.flatMap((assetId) => {
            const asset = assets.get(assetId)
            if (!asset || seen.has(`${entryId}:${assetId}`)) return []
            seen.add(`${entryId}:${assetId}`)
            const url = withBasePath(`/api/campaigns/${viewer.campaignId}/journal/entries/${entryId}/attachments/${assetId}`)
            return [{ id: `${entryId}-${assetId}`, entryId, entryKind: kindOf(doc, viewer), entryTitle: content!.title, name: asset.name, url, thumbnailUrl: asset.thumbnail ? `${url}?thumbnail=1` : null }]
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
    const [campaign, me, grouped, notes, state, quests, images] = await Promise.all([
        CampaignModel.findById(viewer.campaignId).select({ name: 1, status: 1 }).lean(),
        MemberModel.findById(viewer.memberId).select({ primaryColor: 1 }).lean(),
        JournalEntries.aggregate<{ _id: JournalEntryKind; count: number }>([{ $match: filter }, { $group: { _id: `$${kindField(viewer)}`, count: { $sum: 1 } } }]),
        JournalNotes.countDocuments(noteVisibilityFilter(viewer)),
        JournalStates.findOne({ campaignId: viewer.campaignId }).lean<JournalStateDoc>(),
        JournalEntries.find({ ...filter, [kindField(viewer)]: "quest", [statusPath]: "active" }).sort(recentSort(viewer)).limit(12).lean<JournalEntryDoc[]>(),
        gallery(viewer),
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
        state: await stateDto(viewer, state),
        activeQuests: quests.flatMap((doc) => {
            const content = contentOf(doc, viewer)
            return content ? [{ id: String(doc._id), title: content.title }] : []
        }),
    }
    if (viewer.owner) {
        const players = await MemberModel.find({ campaignId: viewer.campaignId, status: "joined", role: "player" }).sort({ joinedAt: 1 }).select({ userId: 1 }).lean()
        const labels = await userLabels(players.map((player) => player.userId))
        dto.members = players.map((player) => ({ memberId: String(player._id), name: labels.get(player.userId)?.name ?? "Jogador" }))
    }
    return dto
}
