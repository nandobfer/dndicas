import { deployment } from "@/lib/integrations/deployment"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { CONCLUSION_SECTIONS } from "../../conclusion/constants"
import type { ConclusionDto, ConclusionItemDto, ConclusionRunDto, StoryDto } from "../../conclusion/types"
import { CampaignModel, MemberModel } from "../../models"
import { conclusionItems, conclusions, type ConclusionDoc, type ConclusionItemDoc } from "../../models/conclusion"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { plays } from "../../models/plays"
import { sessions } from "../../models/recordings"
import { analyses } from "../../models/session-analysis"
import { awaitsRequest } from "../../play/closing"
import { analysisIdOf } from "../analysis/source"
import { planningOf } from "../defaults"
import { userLabels } from "../dto"
import type { Master } from "../materials/access"
import { costSum, paidRows } from "../structure/costs"
import { CONCLUSION_ORIGIN } from "./job"
import { loadPeople } from "./people"

/** Leituras do mestre (DND-173). Sem registro, a história está em andamento e nada foi escrito. */
async function storyDto({ campaignId, status, kind }: Master, doc: ConclusionDoc | null): Promise<StoryDto> {
    const [campaign, recording] = await Promise.all([
        CampaignModel.findById(campaignId).select("format").lean(),
        sessions().findOne({ campaignId, instance: deployment("livekit").instance, open: true }, { projection: { _id: 1 } }),
    ])
    return {
        campaignId,
        status: doc?.status ?? "ongoing",
        choice: doc?.choice ?? null,
        decidedAt: doc?.decidedAt ?? null,
        revision: doc?.revision ?? 0,
        format: planningOf(campaign).format,
        canEdit: status === "active" && kind !== "adventure",
        recording: Boolean(recording),
    }
}
export const readStory = async (master: Master) => storyDto(master, await conclusions().findOne({ _id: master.campaignId }))

async function runDto(campaignId: string, doc: ConclusionDoc | null): Promise<ConclusionRunDto> {
    const [available, paid] = await Promise.all([
        loadCampaignStructurer().then(({ settings }) => structurerAvailability(settings)).then((row) => row.available, () => false),
        paidRows(CONCLUSION_ORIGIN, campaignId),
    ])
    const state = doc?.state ?? "idle"
    return {
        state,
        round: doc?.round ?? 0,
        failure: state === "failed" ? (doc?.failure ?? "internal") : null,
        progress: state === "running" ? doc!.progress : null,
        finishedAt: doc?.finishedAt ?? null,
        left: doc?.left ?? 0,
        available,
        cost: costSum(paid),
    }
}

/** A última sessão jogada, se a revisão dela ainda não foi publicada: o final pode sair sem o que falta conferir. */
async function unreviewedPlay(campaignId: string): Promise<ConclusionDto["unreviewed"]> {
    const [last] = await plays().find({ campaignId, status: "closed" }).sort({ startedAt: -1, _id: -1 }).limit(1).toArray()
    if (!last || awaitsRequest(last)) return null
    const analysisId = await analysisIdOf(last)
    const analysis = await analyses().findOne({ _id: analysisId, campaignId }, { projection: { published: 1 } })
    return analysis?.published ? null : { analysisId, title: last.title }
}

export async function readConclusion(master: Master): Promise<ConclusionDto> {
    const { campaignId } = master
    const [doc, rows, people, members] = await Promise.all([
        conclusions().findOne({ _id: campaignId }),
        conclusionItems().find({ campaignId }).toArray(),
        loadPeople(campaignId),
        MemberModel.find({ campaignId, status: "joined", role: "player" }).select({ userId: 1 }).sort({ joinedAt: 1, _id: 1 }).lean(),
    ])
    const cited = rows.flatMap((row) => [row.entryId ?? [], row.subject?.kind === "npc" ? row.subject.id : [], row.sources.flatMap((source) => (source.kind === "entry" ? source.id : []))].flat())
    const [story, run, unreviewed, labels, docs] = await Promise.all([
        storyDto(master, doc),
        runDto(campaignId, doc),
        unreviewedPlay(campaignId),
        userLabels(members.map((member) => member.userId)),
        JournalEntries.find({ campaignId, deletedAt: null, _id: { $in: [...new Set(cited)] } }).select({ kind: 1, visibility: 1, "draft.title": 1, "draft.body": 1 }).lean<Pick<JournalEntryDoc, "_id" | "kind" | "visibility" | "draft">[]>(),
    ])
    const entries = new Map(docs.map((entry) => [String(entry._id), entry]))
    const characters = new Map(people.characters.map((row) => [row.id, row]))
    const itemDto = (row: ConclusionItemDoc): ConclusionItemDto => {
        const entry = row.status === "published" ? entries.get(row.entryId ?? "") : undefined
        const character = row.subject?.kind === "character" ? characters.get(row.subject.id) : undefined
        return {
            id: row._id,
            section: row.section,
            subject: row.subject && { ...row.subject, name: character?.name ?? entries.get(row.subject.id)?.draft.title ?? "Quem não está mais na campanha", memberId: character?.memberId ?? null },
            origin: row.origin,
            edited: row.edited,
            status: row.status === "published" && !entry ? "withdrawn" : row.status,
            // Depois de publicado, vale o que está no Diário.
            title: entry?.draft.title ?? row.title,
            body: entry?.draft.body ?? row.body,
            sources: row.sources.map((source) => {
                const readers = source.kind === "entry" ? entries.get(source.id)?.visibility : undefined
                // A entrada citada pode ter sido excluída: ninguém a lê mais.
                return { ...source, readers: source.kind !== "entry" ? null : { mode: readers?.mode ?? "master", memberIds: readers?.memberIds ?? [] } }
            }),
            revision: row.revision,
            entry: entry ? { id: String(entry._id), kind: entry.kind, visibility: { mode: entry.visibility.mode, memberIds: entry.visibility.memberIds } } : null,
        }
    }
    return {
        story,
        run,
        items: rows.sort((a, b) => CONCLUSION_SECTIONS.indexOf(a.section) - CONCLUSION_SECTIONS.indexOf(b.section) || a.order - b.order || a.createdAt - b.createdAt).map(itemDto),
        ...people,
        players: members.map((member) => ({ id: String(member._id), name: labels.get(member.userId)?.name ?? "Jogador" })),
        unreviewed,
    }
}
