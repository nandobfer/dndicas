import { createHash } from "node:crypto"
import { CampaignModel } from "../../models"
import { copyOrigins } from "../../models/adventures"
import { CombatFacts } from "../../models/combat-facts"
import { encounters } from "../../models/encounters"
import { CampaignPlans } from "../../models/plan"
import { plays, type PlayDoc } from "../../models/plays"
import { sessionVersions, type SessionVersionDoc } from "../../models/session-prep"
import { timeOf } from "../../play/pacing"
import { publicWhen } from "../../play/when"
import type { ScriptBlock, ScriptScene } from "../../session-routes/types"
import { sceneRun, versionOf, type Night, type NightScript } from "../../timing/measure"
import { TIMING, type TimingVersion } from "../../timing/constants"
import type { TimingFight, TimingRun, TimingSample } from "../../timing/types"
import { fightMinutes } from "../encounters/measure"
import { isMaster } from "../materials/access"

/**
 * As execuções de uma aventura (DND-180): as campanhas do mestre em que cenas com a mesma origem foram jogadas. Quem diz que uma cena é a
 * mesma é `campaign_copy_origins`, e não o nome nem a campanha de onde a cópia saiu. Notas, resumos e jogadores nunca são lidos aqui.
 */

/** Um item de agora, com o id dele na primeira campanha em que existiu. */
export interface Kin {
    id: string
    identity: string
}
export async function kinOf(campaignId: string, ids: readonly string[]): Promise<Kin[]> {
    const rows = await copyOrigins().find({ campaignId, itemId: { $in: [...ids] } }, { projection: { itemId: 1, origin: 1 } }).toArray()
    const origins = new Map(rows.map((row) => [row.itemId, row.origin]))
    return ids.map((id) => ({ id, identity: origins.get(id) ?? id }))
}

/** O id de cada item, pela origem, numa campanha: o da cópia ou, na primeira, o próprio. */
export interface Relative {
    campaignId: string
    name: string
    kind: "adventure" | "campaign"
    active: boolean
    idOf: (kin: Kin) => string
}
/** Tudo que é do mestre e tem alguma destas cenas. */
export async function relativesOf(userId: string, campaignId: string, scenes: readonly Kin[], others: readonly Kin[] = []): Promise<Relative[]> {
    if (!scenes.length) return []
    const owned = await CampaignModel.find({ ownerId: userId }).select("name kind status").lean()
    const ids = owned.map((row) => String(row._id))
    const wanted = scenes.map((scene) => scene.identity)
    const [copied, first] = await Promise.all([
        copyOrigins().find({ campaignId: { $in: ids }, origin: { $in: [...wanted, ...others.map((item) => item.identity)] } }, { projection: { campaignId: 1, origin: 1, itemId: 1 } }).toArray(),
        CampaignPlans.find({ campaignId: { $in: ids }, "nodes.id": { $in: wanted } }).select("campaignId").lean<{ campaignId: unknown }[]>(),
    ])
    const known = new Set(wanted)
    const came = Map.groupBy(copied, (row) => row.campaignId)
    const kin = new Set([campaignId, ...copied.flatMap((row) => (known.has(row.origin) ? [row.campaignId] : [])), ...first.map((row) => String(row.campaignId))])
    return owned.flatMap((row): Relative[] => {
        const id = String(row._id)
        if (!kin.has(id)) return []
        const items = new Map(came.get(id)?.map(({ origin, itemId }) => [origin, itemId]))
        return [{ campaignId: id, name: row.name, kind: row.kind === "adventure" ? "adventure" : "campaign", active: row.status === "active", idOf: (item) => (id === campaignId ? item.id : (items.get(item.identity) ?? item.identity)) }]
    })
}

export interface SceneNow extends Kin {
    scene: ScriptScene
    blocks: readonly ScriptBlock[]
    encounters: readonly Kin[]
}
export interface Execution {
    run: TimingRun
    samples: Map<string, TimingSample>
    fights: Map<string, TimingFight[]>
}

type PlayRow = Pick<PlayDoc, "_id" | "sessionId" | "status" | "startedAt" | "endedAt" | "when" | "pace" | "scenes" | "versions" | "closing">
const PLAY = { sessionId: 1, status: 1, startedAt: 1, endedAt: 1, when: 1, "pace.track": 1, "pace.legacy": 1, scenes: 1, "versions.version": 1, "versions.at": 1, "closing.finished": 1 }
type VersionRow = Pick<SessionVersionDoc, "sessionId" | "version" | "scenes" | "blocks" | "route">
const VERSION = { sessionId: 1, version: 1, "scenes.id": 1, "scenes.title": 1, "scenes.summary": 1, "scenes.involved": 1, "blocks.id": 1, "blocks.sceneId": 1, "blocks.order": 1, "blocks.content": 1, "blocks.locked": 1, "blocks.removed": 1, route: 1 }

async function scriptsOf(campaignId: string, rows: readonly PlayRow[]): Promise<Map<string, NightScript[]>> {
    const wanted = Map.groupBy(rows.flatMap(({ sessionId, versions }) => versions.flatMap(({ version }) => (sessionId && version !== null ? [{ sessionId, version }] : []))), (row) => row.sessionId)
    const docs = wanted.size ? await sessionVersions().find<VersionRow>({ campaignId, $or: [...wanted].map(([sessionId, list]) => ({ sessionId, version: { $in: list.map((row) => row.version) } })) }, { projection: VERSION }).toArray() : []
    const byKey = new Map(docs.map((doc) => [`${doc.sessionId}:${doc.version}`, doc]))
    return new Map(
        rows.map(({ _id, sessionId, versions }) => [
            _id,
            versions.flatMap(({ version, at }): NightScript[] => {
                const doc = byKey.get(`${sessionId}:${version}`)
                return doc ? [{ at, scenes: doc.scenes, blocks: doc.blocks, ...(doc.route ? { route: doc.route } : {}) }] : []
            }),
        ]),
    )
}

const nightOf = ({ startedAt, endedAt, closing, pace, scenes }: PlayRow, scripts: readonly NightScript[]): Night => ({ startedAt, endedAt: endedAt ?? startedAt, finished: closing?.finished === true, ...(pace?.track.length ? { pace } : {}), marks: scenes ?? {}, scripts })
async function readPlays(campaignId: string) {
    const rows = await plays().find<PlayRow>({ campaignId }, { projection: PLAY }).sort({ startedAt: 1, _id: 1 }).toArray()
    return { rows, scripts: await scriptsOf(campaignId, rows) }
}

/** As cenas que esta campanha já jogou até o fim, com o que estava previsto. `at`: a noite em que cada uma começou. */
export async function finishedScenes(campaignId: string): Promise<{ identity: string; planned: number; played: number; at: number }[]> {
    const { rows, scripts } = await readPlays(campaignId)
    const nights = rows.flatMap((row) => (row.status === "closed" ? [nightOf(row, scripts.get(row._id)!)] : []))
    const kin = await kinOf(campaignId, [...new Set(nights.flatMap((night) => night.scripts.flatMap((script) => script.scenes.map((scene) => scene.id))))])
    return kin.flatMap(({ id, identity }) => {
        const run = sceneRun(nights, id)
        const at = nights.find((night) => night.pace?.track.some((moment) => moment.sceneId === id))?.startedAt
        return run?.state === "done" && !run.resized && run.planned !== null && at !== undefined ? [{ identity, planned: run.planned, played: run.played, at }] : []
    })
}

/** Uma campanha medida. `null`: nada desta aventura foi jogado nela. `open`: há uma partida dela em andamento, que ainda não conta. */
export async function readExecution(viewed: string, relative: Relative, now: readonly SceneNow[]): Promise<{ execution: Execution | null; open: boolean }> {
    const { campaignId, idOf } = relative
    const { rows, scripts } = await readPlays(campaignId)
    if (!rows.length) return { execution: null, open: false }
    const here = new Set(now.map(idOf))
    const isHere = ({ _id, pace, scenes }: PlayRow) => scripts.get(_id)!.some((script) => script.scenes.some((scene) => here.has(scene.id))) || (pace?.track.some((moment) => moment.sceneId && here.has(moment.sceneId)) ?? false) || Object.keys(scenes ?? {}).some((id) => here.has(id))
    const related = rows.filter(isHere)
    const open = related.some((row) => row.status === "open")
    const played = related.filter((row) => row.status === "closed")
    const nights = played.map((row) => nightOf(row, scripts.get(row._id)!))

    // Só separa uma execução da outra: o id da campanha não sai do servidor.
    const key = createHash("sha256").update(`${viewed}:${campaignId}`).digest("hex").slice(0, 16)
    const samples = new Map<string, TimingSample>()
    for (const item of now) {
        const id = idOf(item)
        const read = sceneRun(nights, id)
        if (!read) continue
        const { script, resized, ...times } = read
        const before = script?.scenes.find((scene) => scene.id === id)
        const near = before ? versionOf({ scene: before, blocks: script!.blocks }, item) : null
        const version: TimingVersion | null = near && near !== "changed" && resized ? "resized" : near
        samples.set(item.id, { run: key, version, ...times })
    }
    if (![...samples.values()].some((sample) => sample.state !== "unplayed")) return { execution: null, open }

    const times = nights.flatMap(({ pace, endedAt }) => (pace ? [timeOf(pace, endedAt)] : []))
    const sum = (part: "idle" | "unknown") => times.reduce((total, time) => total + time[part], 0)
    const date = ({ startedAt, when }: PlayRow) => ({ at: startedAt, ...(when ? { when: publicWhen(when)! } : {}) })
    return {
        execution: {
            run: { key, from: date(played[0]!), to: date(played.at(-1)!), nights: nights.length, unmeasured: nights.filter((night) => !night.pace).length, idle: sum("idle"), unknown: sum("unknown"), elsewhere: new Set(times.flatMap((time) => [...time.scenes.keys()].filter((id) => !here.has(id)))).size },
            samples,
            fights: await readFights(key, relative, now, nights, samples),
        },
        open,
    }
}

/** As lutas com início, fim e estimativa conhecidos. A que juntou dois encontros não mede nenhum deles. */
async function readFights(run: string, { campaignId, idOf }: Relative, now: readonly SceneNow[], nights: readonly Night[], samples: ReadonlyMap<string, TimingSample>): Promise<Map<string, TimingFight[]>> {
    const found = new Map<string, TimingFight[]>()
    const wanted = now.flatMap((scene) => scene.encounters.map((item) => ({ item, scene: scene.id, id: idOf(item) })))
    if (!wanted.length) return found
    const docs = await encounters().find({ campaignId, _id: { $in: wanted.map((row) => row.id) }, "started.estimate": { $type: "object" }, "started.joined": false }, { projection: { started: 1 } }).toArray()
    const combats = docs.flatMap((doc) => doc.started?.combat ?? [])
    if (!combats.length) return found
    const [shared, ends] = await Promise.all([
        encounters().find({ campaignId, "started.combat": { $in: combats } }, { projection: { "started.combat": 1 } }).toArray(),
        CombatFacts.find({ campaignId, kind: "end", encounter: { $in: combats } }).select("encounter at").sort({ at: 1 }).lean(),
    ])
    const ended = new Map(ends.map((fact) => [fact.encounter, fact.at.getTime()]))
    for (const { item, scene, id } of wanted) {
        const started = docs.find((doc) => doc._id === id)?.started
        const to = started && ended.get(started.combat)
        if (!started?.estimate || !to || shared.filter((doc) => doc.started?.combat === started.combat).length > 1) continue
        const from = started.at.getTime()
        const pace = nights.find((night) => night.startedAt <= from && night.endedAt >= to)?.pace
        if (pace) found.set(item.id, [{ run, version: samples.get(scene)?.version ?? null, minutes: fightMinutes(pace, from, to), estimate: { min: started.estimate.min, max: started.estimate.max } }])
    }
    return found
}

/** Em lotes, e com o acesso conferido depois da leitura: o que o mestre deixou de poder ler enquanto isso não sai daqui. */
export async function eachRelative<T>(userId: string, relatives: readonly Relative[], read: (relative: Relative) => Promise<T>): Promise<T[]> {
    const found: T[] = []
    for (let at = 0; at < relatives.length; at += TIMING.batch) {
        const part = await Promise.all(
            relatives.slice(at, at + TIMING.batch).map(async (relative) => {
                const value = await read(relative)
                return (await isMaster(relative.campaignId, userId)) ? [value] : []
            }),
        )
        for (const rows of part) found.push(...rows)
    }
    return found
}
