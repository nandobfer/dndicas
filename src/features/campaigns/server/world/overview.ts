import { deployment } from "@/lib/integrations/deployment"
import { logger } from "@/lib/logger"
import { CampaignModel, MemberModel } from "../../models"
import { JournalEntries, JournalStates, type JournalEntryDoc, type JournalStateDoc } from "../../models/journal"
import { plays } from "../../models/plays"
import { sessions } from "../../models/recordings"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import { Scenes } from "../../models/scenes"
import { analyses, items } from "../../models/session-analysis"
import { nextSession } from "../../plan/view"
import { WORLD_KINDS } from "../../world/constants"
import { nextAction } from "../../world/next-action"
import type { OverviewBlock, PreparationOverviewDto } from "../../world/types"
import { analysisIdOf, playOfRecording } from "../analysis/source"
import { stateDto } from "../journal/state"
import type { JournalViewer } from "../journal/visibility"
import { livedEntries } from "../plan/facts"
import { contentOf } from "../plan/plan"
import { excerptOf, worldCounts } from "./records"

/** Tudo conferido e nada aprovado para os jogadores: não resta o que revisar nem o que publicar. */
async function settled(session: string) {
    const rows = await items().find({ session, group: { $ne: "outside" } }, { projection: { status: 1, group: 1, "visibility.mode": 1 } }).toArray()
    return rows.length > 0 && !rows.some((row) => row.status === "pending" || (row.status === "approved" && !["wiki", "plan", "state"].includes(row.group) && row.visibility.mode !== "master"))
}

/** Visão geral da preparação (DND-124): onde o grupo parou e a próxima ação útil. Um bloco que falha não derruba os outros. */

type Row = Pick<JournalEntryDoc, "_id" | "kind" | "draft">
const line = (row: Row) => ({ id: String(row._id), kind: row.kind, title: row.draft.title })

export async function readOverview(viewer: JournalViewer): Promise<PreparationOverviewDto> {
    const { campaignId } = viewer
    const live = { campaignId, deletedAt: null }
    const failed: OverviewBlock[] = []
    async function block<T>(name: OverviewBlock, load: () => Promise<T>): Promise<T | null> {
        try {
            return await load()
        } catch (err) {
            failed.push(name)
            logger.warn({ err, campaignId, block: name }, "Falha ao carregar um bloco da preparação")
            return null
        }
    }
    const [state, session, chapter, table, world, planned] = await Promise.all([
        block("state", async () => {
            const doc = await JournalStates.findOne({ campaignId }).lean<(JournalStateDoc & { updatedAt: Date }) | null>()
            return { dto: await stateDto(viewer, doc), at: doc ? new Date(doc.updatedAt).getTime() : null, dirty: Boolean(doc?.dirty) }
        }),
        block("session", async () => {
            const scope = { instance: deployment("livekit").instance, campaignId }
            const last = await sessions().findOne({ ...scope, open: false }, { sort: { startedAt: -1 }, projection: { startedAt: 1, endedAt: 1 } })
            const newest = await plays().findOne({ campaignId, status: "closed" }, { sort: { startedAt: -1 } })
            if (!last && !newest) return { last: null }
            // A partida da última gravação; ou a mais recente, se ela não foi gravada.
            const play = newest && (!last || newest.startedAt >= last.startedAt) ? newest : last && (await playOfRecording(campaignId, last._id))
            const id = play ? await analysisIdOf(play) : last!._id
            const startedAt = play?.startedAt ?? last!.startedAt
            const recording = play ? (last && play.recordings.includes(last._id) ? last._id : (play.recordings.at(-1) ?? null)) : last!._id
            const analysis = await analyses().findOne({ ...scope, _id: id }, { projection: { status: 1, published: 1 } })
            const ready = Boolean(analysis && !analysis.published && (analysis.status === "review" || analysis.status === "partial"))
            const review = ready && !(await settled(id))
            return { last: { id, recording, title: play?.title ?? "", startedAt, ...(play?.when && !play.recordings.length ? { when: play.when } : {}), endedAt: (play ? play.endedAt : last!.endedAt) ?? null, review } }
        }),
        block("chapter", async () => {
            const row = await JournalEntries.findOne({ ...live, kind: "chapter" }).sort({ createdAt: -1, _id: -1 }).select({ kind: 1, "draft.title": 1, "draft.body": 1, visibility: 1 }).lean<Row & Pick<JournalEntryDoc, "visibility">>()
            return { row: row ? { id: String(row._id), title: row.draft.title, excerpt: excerptOf(row.draft.body, 280), masterOnly: row.visibility.mode === "master" } : null }
        }),
        block("table", async () => {
            const [campaign, players, scenes] = await Promise.all([
                CampaignModel.findById(campaignId).select({ kind: 1, "table.activeScene.sceneId": 1, "table.activeScene.name": 1 }).lean(),
                MemberModel.countDocuments({ campaignId, status: "joined", role: "player" }),
                Scenes.countDocuments({ campaignId }),
            ])
            const active = campaign?.table?.activeScene
            return { scene: active ? { id: String(active.sceneId), name: String(active.name ?? "Cena") } : null, players, scenes, adventure: campaign?.kind === "adventure" }
        }),
        block("world", async () => {
            const select = { kind: 1, "draft.title": 1 } as const
            const [counts, recent] = await Promise.all([
                worldCounts(viewer),
                JournalEntries.find({ ...live, kind: { $in: [...WORLD_KINDS] } }).sort({ updatedAt: -1 }).limit(6).select(select).lean<Row[]>(),
            ])
            return { counts, recent: recent.map(line) }
        }),
        block("plan", async () => {
            const doc = await CampaignPlans.findOne({ campaignId }).select({ nodes: 1, paths: 1, arcs: 1, currentNodeId: 1 }).lean<CampaignPlanDoc>()
            const plan = contentOf(doc)
            const next = doc && nextSession(plan, await livedEntries(campaignId, plan))
            return { next: next ? { id: next.id, title: next.title, summary: excerptOf(next.summary, 280), chapter: plan.nodes.find((node) => node.id === next.parentId)?.title ?? "", prepared: next.status === "prepared" } : null }
        }),
    ])
    const next =
        state && session && table && world
            ? nextAction({
                  archived: viewer.status !== "active",
                  adventure: table.adventure,
                  players: table.players,
                  review: session.last?.review ?? false,
                  lastSessionAt: session.last ? (session.last.endedAt ?? session.last.startedAt) : null,
                  stateAt: state.at,
                  stateDirty: state.dirty,
                  scenes: table.scenes,
                  records: Object.values(world.counts).reduce((sum, count) => sum + count, 0),
              })
            : null
    return {
        campaignId,
        status: viewer.status,
        failed,
        state: state?.dto ?? null,
        session: session?.last ?? null,
        chapter: chapter?.row ?? null,
        scene: table?.scene ?? null,
        nextSession: planned?.next ?? null,
        counts: world?.counts ?? null,
        recent: world?.recent ?? [],
        next,
    }
}
