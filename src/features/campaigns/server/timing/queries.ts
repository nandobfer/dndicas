import type { ClientSession } from "mongoose"
import { sessionBlocks, sessionPreps } from "../../models/session-prep"
import { planTree } from "../../plan/tree"
import type { PlanContent } from "../../plan/types"
import { hasHappened } from "../../plan/view"
import { paceOf } from "../../session-routes/effective"
import type { ScriptBlock } from "../../session-routes/types"
import type { TimingDto, TimingScene, TimingTarget } from "../../timing/types"
import { planDocOf } from "../chapters/round"
import { loadPlanning, pacingOf } from "../defaults"
import type { Master } from "../materials/access"
import { livedEntries } from "../plan/facts"
import { contentOf } from "../plan/plan"
import { isPlayed } from "../session-prep/access"
import { scenesOf } from "../session-prep/blocks"
import { minutesOf } from "../session-prep/queries"
import { routesIn } from "../session-routes/access"
import { eachRelative, kinOf, readExecution, relativesOf, together, type Kin, type Relative, type SceneNow } from "./family"

/** Previsto e real de uma aventura (DND-180), só do mestre e relido a cada consulta: nada agregado fica guardado. */

const sessionsOf = (content: PlanContent) => planTree(content).sequence.filter((node) => node.kind === "session")

/** `tx`: a transação que vai gravar com base nesta conta, para a conta e a escrita verem os mesmos dados. */
export async function readTiming(master: Master, tx?: ClientSession): Promise<TimingDto> {
    const { campaignId, userId } = master
    const plan = await planDocOf(campaignId, tx)
    const content = contentOf(plan)
    const sessions = sessionsOf(content).flatMap((session) => {
        const scenes = scenesOf(content, session.id)
        return scenes.length ? [{ session, scenes }] : []
    })
    const ids = sessions.flatMap(({ scenes }) => scenes.map((scene) => scene.id))
    const [stored, lived, routes, preps, { format }, { pacing }] = await together(
        tx,
        () => sessionBlocks().find({ campaignId, removed: false, sceneId: { $in: ids } }, { session: tx, projection: { sceneId: 1, order: 1, content: 1, locked: 1, revision: 1 } }).toArray(),
        () => livedEntries(campaignId, content, tx),
        () => routesIn(campaignId, tx),
        () => sessionPreps().find({ campaignId }, { session: tx, projection: { config: 1 } }).toArray(),
        () => loadPlanning(campaignId, tx),
        () => pacingOf(campaignId, plan?.pacing),
    )
    const blocks = Map.groupBy(stored, (block) => block.sceneId!)
    const fights = stored.filter((block) => block.content.kind === "encounter")
    const kin = new Map((await kinOf(campaignId, [...ids, ...fights.map((block) => block._id), ...sessions.map(({ session }) => session.id)], tx)).map((item) => [item.id, item]))
    const places = sessions.map(({ session }) => kin.get(session.id)!)
    const now = sessions.flatMap(({ session, scenes }) =>
        scenes.map((scene): SceneNow => ({
            ...kin.get(scene.id)!,
            session: session.id,
            scene,
            blocks: (blocks.get(scene.id) ?? []).map(({ _id: id, ...block }) => ({ id, ...block }) as ScriptBlock),
            encounters: fights.filter((block) => block.sceneId === scene.id).map((block) => kin.get(block._id)!),
        })),
    )
    const relatives = await relativesOf(userId, campaignId, now, [...now.flatMap((scene) => scene.encounters), ...places], tx)
    const read = await eachRelative(userId, relatives.filter((row) => row.kind === "campaign"), async (relative) => ({ own: relative.campaignId === campaignId, ...(await readExecution(campaignId, relative, now, places, tx)) }), tx)
    const executions = read.flatMap(({ own, execution }) => (execution ? [{ own, ...execution }] : [])).sort((a, b) => a.run.from.at - b.run.from.at || a.run.key.localeCompare(b.run.key))
    const mine = executions.find((execution) => execution.own)
    const configs = new Map(preps.map((doc) => [doc._id, doc.config]))

    const result = sessions.map(({ session, scenes }) => {
        const route = routes.get(session.id)
        return {
            id: session.id,
            title: session.title,
            target: route?.plan?.target ?? minutesOf(configs.get(session.id), pacing),
            route: route && route.key !== "planned" ? route.key : null,
            nights: executions.flatMap(({ nights }) => nights.get(session.id) ?? []),
            scenes: scenes.map((scene): TimingScene => {
                const own = blocks.get(scene.id) ?? []
                const block = own.find((row) => row.content.kind === "pace")
                const pace = paceOf(own.map(({ _id: id, ...row }) => ({ id, ...row }) as ScriptBlock), scene.id)
                return {
                    id: scene.id,
                    title: scene.title,
                    minutes: pace?.minutes ?? null,
                    required: pace?.required ?? true,
                    revision: block?.revision ?? null,
                    locked: block?.locked ?? false,
                    played: isPlayed(content, scene.id, lived) || hasHappened(session, lived) || mine?.samples.get(scene.id)?.state === "done",
                    samples: executions.flatMap(({ samples }) => samples.get(scene.id) ?? []),
                    encounters: own.flatMap((row) => {
                        const found = row.content.kind === "encounter" ? executions.flatMap((execution) => execution.fights.get(row._id) ?? []) : []
                        return found.length ? [{ id: row._id, title: row.content.title, fights: found }] : []
                    }),
                }
            }),
        }
    })
    const settled = master.status !== "active" || result.every((session) => session.scenes.every((scene) => scene.played))
    return {
        campaignId,
        name: relatives.find((row) => row.campaignId === campaignId)?.name ?? "",
        kind: master.kind === "adventure" ? "adventure" : "campaign",
        oneShot: format === "one_shot",
        canEdit: master.status === "active",
        open: read.some((row) => row.open),
        runs: executions.map((execution) => execution.run),
        sessions: result,
        targets: settled && executions.length ? await targetsOf(userId, relatives.filter((row) => row.active && row.campaignId !== campaignId), now) : [],
    }
}

/** Onde o mestre ainda pode aplicar: aventuras e campanhas ativas dele com estas cenas por jogar. */
async function targetsOf(userId: string, relatives: readonly Relative[], scenes: readonly Kin[]): Promise<TimingTarget[]> {
    const found = await eachRelative(userId, relatives, async ({ campaignId, name, kind, idOf }): Promise<TimingTarget> => {
        const content = contentOf(await planDocOf(campaignId))
        const lived = await livedEntries(campaignId, content)
        const here = new Set(scenes.map(idOf))
        const waiting = sessionsOf(content).flatMap((session) => (hasHappened(session, lived) ? [] : scenesOf(content, session.id).filter((scene) => here.has(scene.id) && !hasHappened(scene, lived))))
        return { id: campaignId, name, kind, scenes: waiting.length }
    })
    return found.filter((target) => target.scenes > 0).sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, "pt-BR"))
}
