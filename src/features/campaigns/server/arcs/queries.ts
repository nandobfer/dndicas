import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { ARC_LIMITS as L } from "../../arcs/constants"
import { elapsed, walk } from "../../arcs/clocks"
import type { ArcRunDto, ArcsDto } from "../../arcs/dto"
import { propose } from "../../arcs/propose"
import { readArcs, readClocks } from "../../arcs/view"
import { AtlasJourneys } from "../../models/atlas"
import { arcRuns } from "../../models/arcs"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { arcEntries } from "../../plan/view"
import { mentionDtos } from "../journal/dto"
import { loadViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { costSum, paidRows } from "../structure/costs"
import { hasReading, loadStory, readingHash, type Story } from "./source"

/** Leitura da área "Arcos e tempo" (DND-141): as propostas são refeitas a cada vez, e nada é gravado. */
const MOVES = 200

async function runDto(story: Story): Promise<ArcRunDto> {
    const [run, available, paid] = await Promise.all([
        arcRuns().findOne({ _id: story.campaignId }),
        loadCampaignStructurer().then(({ settings }) => structurerAvailability(settings)).then((row) => row.available, () => false),
        paidRows("campaign-arcs", story.campaignId),
    ])
    const busy = run?.state === "waiting" || run?.state === "running"
    return {
        state: run?.state ?? "idle",
        revision: run?.revision ?? 0,
        auto: run?.auto ?? true,
        failure: run?.state === "failed" ? (run.failure ?? "internal") : null,
        progress: run?.state === "running" ? run.progress : null,
        finishedAt: run?.finishedAt ?? null,
        pending: !busy && hasReading(story) && run?.facts !== readingHash(story),
        available,
        cost: costSum(paid),
    }
}

export async function readArcsArea(master: Master): Promise<ArcsDto> {
    const { campaignId } = master
    const story = await loadStory(campaignId)
    const [viewer, run, routes] = await Promise.all([
        loadViewer(campaignId, master.userId),
        runDto(story),
        AtlasJourneys.find({ campaignId }).select({ name: 1 }).sort({ name: 1 }).lean<{ _id: unknown; name: string }[]>(),
    ])
    const { content, revision } = story.plan
    const arcs = readArcs(content, story)
    const proposals = propose(story)
    const moves = [...story.moves].reverse().slice(0, MOVES)
    const cited = new Set(
        [
            ...content.arcs.flatMap(arcEntries),
            ...arcs.flatMap((arc) => [arc.ending?.entryId, ...arc.steps.map((step) => step.factId)]),
            ...story.spans.map((span) => span.entryId),
            ...story.dates.map((date) => date.entryId),
            ...proposals.map((row) => row.factId),
            ...moves.flatMap((move) => [move.entryId, move.factId]),
        ].filter((id): id is string => Boolean(id)),
    )
    const docs = cited.size ? await JournalEntries.find({ campaignId, deletedAt: null, _id: { $in: [...cited] } }).select({ kind: 1, visibility: 1, "draft.title": 1, "draft.status": 1, "draft.subject": 1, "publication.version": 1 }).lean<JournalEntryDoc[]>() : []
    const nodes = new Set([...content.arcs.flatMap((arc) => (arc.steps ?? []).map((step) => step.nodeId)), ...story.dates.map((date) => date.nodeId)])
    return {
        campaignId,
        canEdit: master.status === "active",
        planRevision: revision,
        calendar: { value: story.time.calendar, revision: story.time.revision },
        now: elapsed(story.spans),
        arcs,
        clocks: readClocks(story),
        spans: walk(story.spans).map(({ span, from, to }) => ({ ...span, from, to })),
        dates: [...story.dates],
        proposals,
        moves,
        entries: await mentionDtos(viewer, docs),
        nodes: content.nodes.flatMap((node) => (nodes.has(node.id) ? [{ id: node.id, title: node.title }] : [])),
        plays: story.plays.map(({ id, title, startedAt, when }) => ({ id, title, startedAt, ...(when ? { when } : {}) })),
        routes: routes.map((row) => ({ id: String(row._id), name: row.name })),
        ideas: story.readings.ideas.flatMap(({ arcId, items }) => (items.length ? [{ arcId, items: items.slice(0, L.ideas) }] : [])),
        run,
    }
}
