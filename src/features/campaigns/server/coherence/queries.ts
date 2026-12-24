import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { findingsIn } from "../../coherence/check"
import type { CoherenceDto, CoherenceRunDto, FindingDto, SimulationDto } from "../../coherence/dto"
import { whereOf } from "../../coherence/context"
import { hypothesisProblem } from "../../coherence/hypothesis"
import { optionsOf } from "../../coherence/options"
import { locatePlace, placeKey } from "../../coherence/places"
import { simulate } from "../../coherence/simulate"
import type { Place } from "../../coherence/types"
import { coherenceChecks, coherenceDecisions, coherenceRuns, simulations } from "../../models/coherence"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { reconcileRequests } from "../../models/reconcile"
import { mentionDtos } from "../journal/dto"
import { loadViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { openTargets } from "../reconcile/requests"
import { costSum, paidRows } from "../structure/costs"
import { loadCoherence, type CoherenceSource } from "./source"
import { simulationStamp } from "./stages"

/** As telas de coerência e simulação (DND-143): tudo é refeito a cada leitura, e nada é gravado. */
async function runDto(campaignId: string, unread: number): Promise<CoherenceRunDto> {
    const [run, available, paid] = await Promise.all([
        coherenceRuns().findOne({ _id: campaignId }),
        loadCampaignStructurer().then(({ settings }) => structurerAvailability(settings)).then((row) => row.available, () => false),
        paidRows("campaign-coherence", campaignId),
    ])
    return {
        state: run?.state ?? "idle",
        revision: run?.revision ?? 0,
        failure: run?.state === "failed" ? (run.failure ?? "internal") : null,
        progress: run?.state === "running" ? run.progress : null,
        simulation: Boolean(run?.simulation),
        finishedAt: run?.finishedAt ?? null,
        unread,
        available,
        cost: costSum(paid),
    }
}

async function shared(master: Master, { base, context, unread }: CoherenceSource, places: readonly Place[], targets: readonly string[], entryIds: readonly string[]) {
    const { campaignId } = master
    const ids = [...new Set(entryIds)].filter((id) => base.entries.has(id))
    const [viewer, run, docs] = await Promise.all([
        loadViewer(campaignId, master.userId),
        runDto(campaignId, unread.length),
        ids.length ? JournalEntries.find({ campaignId, deletedAt: null, _id: { $in: ids } }).select({ kind: 1, visibility: 1, "draft.title": 1, "draft.status": 1, "draft.subject": 1, "publication.version": 1 }).lean<JournalEntryDoc[]>() : [],
    ])
    return {
        campaignId,
        canEdit: master.status === "active",
        places: Object.fromEntries(places.flatMap((place) => {
            const at = locatePlace(base, place)
            return at ? [[placeKey(place), at] as const] : []
        })),
        targets: Object.fromEntries(targets.flatMap((id) => {
            const target = base.targets.get(id)
            return target ? [[id, { title: target.title, where: whereOf(context, target), hold: target.hold }] as const] : []
        })),
        entries: await mentionDtos(viewer, docs),
        run,
    }
}

export async function readCoherence(master: Master): Promise<CoherenceDto> {
    const { campaignId } = master
    const source = await loadCoherence(campaignId)
    const [checked, decided, requests] = await Promise.all([coherenceChecks().findOne({ _id: campaignId }), coherenceDecisions().find({ campaignId }).toArray(), reconcileRequests().find({ campaignId }).toArray()])
    const found = findingsIn(source.context)
    const decisions = new Map(decided.map((row) => [row.key, row]))
    const waiting = new Set(requests.flatMap((row) => (row.finding && openTargets(row, source.loaded).length ? [row.finding] : [])))
    const before = checked && new Set((checked.before ?? checked.findings).map((row) => row.key))
    const now = new Set(found.map((row) => row.key))
    const seen = new Map(checked?.findings.map((row) => [row.key, row.at]))
    const findings = found.map((row): FindingDto => {
        const decision = decisions.get(row.key)
        const holds = decision?.stamp === row.stamp
        return { ...row, fresh: before ? !before.has(row.key) : false, checkedAt: seen.get(row.key) ?? null, ignored: decision && holds ? { reason: decision.reason, at: decision.at } : null, reopened: decision && !holds ? decision.reason : null, revision: decision?.revision ?? 0, forwarded: waiting.has(row.key) }
    })
    // O que foi encaminhado depois da última verificação também pode ser conferido, mesmo sem estar nela.
    const sent = requests.flatMap((row) => (row.finding && row.at > (checked?.at ?? 0) ? [{ key: row.finding, title: row.title }] : []))
    const gone = new Map([...sent, ...(checked?.findings ?? []), ...(checked?.before ?? [])].flatMap(({ key, title }) => (now.has(key) ? [] : [[key, title] as const])))
    return {
        ...(await shared(master, source, found.flatMap((row) => [...row.evidence, ...row.targets.map((id) => ({ kind: "target" as const, id }))]), found.flatMap((row) => row.targets), found.flatMap((row) => row.entryIds))),
        findings,
        checked: checked && { at: checked.at },
        solved: [...gone].map(([key, title]) => ({ key, title, confirmed: !seen.has(key) && Boolean(before?.has(key)) })),
    }
}

export async function readSimulationArea(master: Master): Promise<SimulationDto> {
    const { campaignId } = master
    const source = await loadCoherence(campaignId)
    const open = await simulations().findOne({ _id: campaignId })
    const problem = open ? hypothesisProblem(source.base, open.hypothesis) : null
    const result = open && !problem ? simulate(source.base, open.hypothesis) : null
    const impacts = result?.impacts ?? []
    return {
        ...(await shared(master, source, impacts.flatMap((row) => [...(row.place ? [row.place] : []), ...row.targets.map((id) => ({ kind: "target" as const, id }))]), impacts.flatMap((row) => row.targets), impacts.flatMap((row) => (row.place?.kind === "entry" ? [row.place.id] : [])))),
        options: optionsOf(source.context),
        revision: open?.revision ?? 0,
        current: open && { hypothesis: open.hypothesis, context: open.context, result, problem, ideas: open.reading?.ideas ?? null, aged: Boolean(open.reading && result && open.reading.stamp !== simulationStamp(result, open.context)) },
    }
}
