import { createHash } from "node:crypto"
import type { ClientSession } from "mongoose"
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
import { isSteady, nightTotals, runVersion, sceneRun, type Night, type NightScript } from "../../timing/measure"
import { TIMING } from "../../timing/constants"
import type { TimingFight, TimingNight, TimingRun, TimingSample } from "../../timing/types"
import { fightMinutes } from "../encounters/measure"
import { isMaster } from "../materials/access"

/**
 * As execuções de uma aventura (DND-180): as campanhas do mestre em que cenas com a mesma origem foram jogadas. Quem diz que uma cena é a
 * mesma é `campaign_copy_origins`, e não o nome nem a campanha de onde a cópia saiu. Notas, resumos e jogadores nunca são lidos aqui.
 */

/** Leituras juntas; dentro de uma transação, uma por vez, que é o que o MongoDB aceita nela. */
export async function together<const T extends readonly (() => PromiseLike<unknown>)[]>(session: ClientSession | undefined, ...reads: T): Promise<{ -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
    const found: unknown[] = []
    if (session) for (const read of reads) found.push(await read())
    else found.push(...(await Promise.all(reads.map((read) => read()))))
    return found as { -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }
}

/** Um item de agora, com o id dele na primeira campanha em que existiu. */
export interface Kin {
    id: string
    identity: string
}
export async function kinOf(campaignId: string, ids: readonly string[], session?: ClientSession): Promise<Kin[]> {
    const rows = await copyOrigins().find({ campaignId, itemId: { $in: [...ids] } }, { session, projection: { itemId: 1, origin: 1 } }).toArray()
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
export async function relativesOf(userId: string, campaignId: string, scenes: readonly Kin[], others: readonly Kin[] = [], session?: ClientSession): Promise<Relative[]> {
    if (!scenes.length) return []
    const owned = await CampaignModel.find({ ownerId: userId }).select("name kind status").session(session ?? null).lean()
    const ids = owned.map((row) => String(row._id))
    const wanted = scenes.map((scene) => scene.identity)
    const [copied, first] = await together(
        session,
        () => copyOrigins().find({ campaignId: { $in: ids }, origin: { $in: [...wanted, ...others.map((item) => item.identity)] } }, { session, projection: { campaignId: 1, origin: 1, itemId: 1 } }).toArray(),
        () => CampaignPlans.find({ campaignId: { $in: ids }, "nodes.id": { $in: wanted } }).select("campaignId").session(session ?? null).lean<{ campaignId: unknown }[]>(),
    )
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
    /** A sessão em que ela está agora. */
    session: string
    scene: ScriptScene
    blocks: readonly ScriptBlock[]
    encounters: readonly Kin[]
}
export interface Execution {
    run: TimingRun
    samples: Map<string, TimingSample>
    fights: Map<string, TimingFight[]>
    /** Pela sessão de agora. */
    nights: Map<string, TimingNight[]>
}

type PlayRow = Pick<PlayDoc, "_id" | "sessionId" | "origin" | "status" | "startedAt" | "endedAt" | "when" | "pace" | "scenes" | "versions" | "closing">
const PLAY = { sessionId: 1, origin: 1, status: 1, startedAt: 1, endedAt: 1, when: 1, "pace.track": 1, "pace.legacy": 1, scenes: 1, "versions.version": 1, "versions.at": 1, "versions.sessionId": 1, "closing.finished": 1 }
type VersionRow = Pick<SessionVersionDoc, "sessionId" | "version" | "scenes" | "blocks" | "route">
const VERSION = { sessionId: 1, version: 1, "scenes.id": 1, "scenes.title": 1, "scenes.summary": 1, "scenes.involved": 1, "blocks.id": 1, "blocks.sceneId": 1, "blocks.order": 1, "blocks.content": 1, "blocks.locked": 1, "blocks.removed": 1, route: 1 }

/** Uma partida com o que valeu nela. `sessionId` indefinido: ela foi ligada a outra sessão antes de guardarmos a de antes. */
interface Played {
    row: PlayRow
    sessionId: string | null | undefined
    scripts: NightScript[]
}
const scenesIn = ({ pace, scenes }: PlayRow) => [...new Set([...(pace?.track.flatMap((moment) => moment.sceneId ?? []) ?? []), ...Object.keys(scenes ?? {})])]
/**
 * As versões usadas na noite. Ligar a partida a outra sessão depois de encerrada (`linkPlan`) acrescenta uma versão que ninguém jogou: a
 * conduzida no Escudo continua com o roteiro dela. Na registrada depois ou importada, que nunca teve um em jogo, vale o último vínculo.
 */
function usedIn({ sessionId, origin, status, startedAt, endedAt, versions }: PlayRow): { sessionId: string | null | undefined; versions: PlayRow["versions"] } {
    const end = status === "open" ? Infinity : (endedAt ?? startedAt)
    const used = versions.filter((row) => row.at <= end)
    if (used.length === versions.length) return { sessionId, versions }
    return origin === "manual" || origin === "import" ? { sessionId, versions: versions.slice(-1) } : { sessionId: used.at(-1)?.sessionId, versions: used }
}
async function withScripts(campaignId: string, rows: readonly PlayRow[], session?: ClientSession): Promise<Played[]> {
    const found = rows.map((row) => ({ row, ...usedIn(row) }))
    const wanted = found.flatMap(({ row, sessionId, versions }) => {
        const numbers = versions.flatMap(({ version }) => version ?? [])
        if (!numbers.length || sessionId === null) return []
        // Sem a sessão guardada, as cenas jogadas dizem de qual roteiro a versão é.
        return [sessionId ? { sessionId, version: { $in: numbers } } : { kind: "play" as const, "scenes.id": { $in: scenesIn(row) }, version: { $in: numbers } }]
    })
    const docs = wanted.length ? await sessionVersions().find<VersionRow>({ campaignId, $or: wanted }, { session, projection: VERSION }).toArray() : []
    return found.map(({ row, sessionId, versions }) => {
        const known = new Set(sessionId === undefined ? scenesIn(row) : [])
        const from = sessionId === undefined ? docs.find((doc) => versions.some(({ version }) => version === doc.version) && doc.scenes.some((scene) => known.has(scene.id)))?.sessionId : sessionId
        const scripts = versions.flatMap(({ version, at }): NightScript[] => {
            const doc = docs.find((item) => item.sessionId === from && item.version === version)
            return doc ? [{ at, scenes: doc.scenes, blocks: doc.blocks, ...(doc.route ? { route: doc.route } : {}) }] : []
        })
        return { row, sessionId: from, scripts }
    })
}

const nightOf = ({ row: { startedAt, endedAt, closing, pace, scenes }, scripts }: Played): Night => ({ startedAt, endedAt: endedAt ?? startedAt, finished: closing?.finished ?? null, ...(pace?.track.length ? { pace } : {}), marks: scenes ?? {}, scripts })
const readPlays = async (campaignId: string, session?: ClientSession) => withScripts(campaignId, await plays().find<PlayRow>({ campaignId }, { session, projection: PLAY }).sort({ startedAt: 1, _id: 1 }).toArray(), session)

/** As cenas que esta campanha já jogou até o fim, com o que estava previsto. `at`: a noite em que cada uma começou. */
export async function finishedScenes(campaignId: string): Promise<{ identity: string; planned: number; played: number; at: number }[]> {
    const nights = (await readPlays(campaignId)).flatMap((play) => (play.row.status === "closed" ? [nightOf(play)] : []))
    const kin = await kinOf(campaignId, [...new Set(nights.flatMap((night) => night.scripts.flatMap((script) => script.scenes.map((scene) => scene.id))))])
    return kin.flatMap(({ id, identity }) => {
        const run = sceneRun(nights, id)
        const at = nights.find((night) => night.pace?.track.some((moment) => moment.sceneId === id))?.startedAt
        return run?.state === "done" && !run.resized && isSteady(run, id) && run.planned !== null && at !== undefined ? [{ identity, planned: run.planned, played: run.played, at }] : []
    })
}

/** Uma campanha medida. `null`: nada desta aventura foi jogado nela. `open`: há uma partida dela em andamento, que ainda não conta. */
export async function readExecution(viewed: string, relative: Relative, now: readonly SceneNow[], sessions: readonly Kin[], session?: ClientSession): Promise<{ execution: Execution | null; open: boolean }> {
    const { campaignId, idOf } = relative
    const here = new Map(now.map((item) => [idOf(item), item.session]))
    const places = new Map(sessions.map((item) => [idOf(item), item.id]))
    const related = (await readPlays(campaignId, session)).flatMap((play) => {
        const scenes = [...play.scripts.flatMap((script) => script.scenes.map((scene) => scene.id)), ...scenesIn(play.row)]
        const found = scenes.find((id) => here.has(id))
        // Importada, ou registrada sem roteiro: só o vínculo diz de que sessão ela é, e nada diz que cenas foram jogadas.
        const place = play.sessionId ? places.get(play.sessionId) : undefined
        if (!found && (scenes.length || !place)) return []
        return [{ ...play, linked: !found, place: place ?? here.get(found!)! }]
    })
    const open = related.some((play) => play.row.status === "open")
    const played = related.filter((play) => play.row.status === "closed")
    const nights = played.map(nightOf)

    // Só separa uma execução da outra: o id da campanha não sai do servidor.
    const key = createHash("sha256").update(`${viewed}:${campaignId}`).digest("hex").slice(0, 16)
    const samples = new Map<string, TimingSample>()
    for (const item of now) {
        const id = idOf(item)
        const read = sceneRun(nights, id)
        if (!read) continue
        const { scripts, resized, ...times } = read
        samples.set(item.id, { run: key, version: runVersion({ scripts, resized }, id, item), ...times })
    }
    if (!played.some((play) => play.linked) && ![...samples.values()].some((sample) => sample.state !== "unplayed")) return { execution: null, open }

    const times = nights.flatMap(({ pace, endedAt }) => (pace ? [timeOf(pace, endedAt)] : []))
    const sum = (part: "idle" | "unknown") => times.reduce((total, time) => total + time[part], 0)
    const date = ({ row: { startedAt, when } }: Played) => ({ at: startedAt, ...(when ? { when: publicWhen(when)! } : {}) })
    const totals = nightTotals(nights).map((total, index) => ({ place: played[index]!.place, night: { run: key, ...date(played[index]!), ...total } }))
    return {
        execution: {
            run: { key, from: date(played[0]!), to: date(played.at(-1)!), nights: nights.length, unmeasured: nights.filter((night) => !night.pace).length, idle: sum("idle"), unknown: sum("unknown"), elsewhere: new Set(times.flatMap((time) => [...time.scenes.keys()].filter((id) => !here.has(id)))).size },
            samples,
            fights: await readFights(key, relative, now, nights, samples, session),
            nights: new Map([...Map.groupBy(totals, (row) => row.place)].map(([place, rows]) => [place, rows.map((row) => row.night)])),
        },
        open,
    }
}

/** As lutas com início, fim e estimativa conhecidos. A que juntou dois encontros não mede nenhum deles. */
async function readFights(run: string, { campaignId, idOf }: Relative, now: readonly SceneNow[], nights: readonly Night[], samples: ReadonlyMap<string, TimingSample>, session?: ClientSession): Promise<Map<string, TimingFight[]>> {
    const found = new Map<string, TimingFight[]>()
    const wanted = now.flatMap((scene) => scene.encounters.map((item) => ({ item, scene: scene.id, id: idOf(item) })))
    if (!wanted.length) return found
    const docs = await encounters().find({ campaignId, _id: { $in: wanted.map((row) => row.id) }, "started.estimate": { $type: "object" }, "started.joined": false }, { session, projection: { started: 1 } }).toArray()
    const combats = docs.flatMap((doc) => doc.started?.combat ?? [])
    if (!combats.length) return found
    const [shared, ends] = await together(
        session,
        () => encounters().find({ campaignId, "started.combat": { $in: combats } }, { session, projection: { "started.combat": 1 } }).toArray(),
        () => CombatFacts.find({ campaignId, kind: "end", encounter: { $in: combats } }).select("encounter at").sort({ at: 1 }).session(session ?? null).lean(),
    )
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

/** Em lotes, e com o acesso conferido depois da leitura: o que o mestre deixou de poder ler enquanto isso não sai daqui. Numa transação, uma por vez. */
export async function eachRelative<T>(userId: string, relatives: readonly Relative[], read: (relative: Relative) => Promise<T>, session?: ClientSession): Promise<T[]> {
    const found: T[] = []
    const batch = session ? 1 : TIMING.batch
    for (let at = 0; at < relatives.length; at += batch) {
        const part = await Promise.all(
            relatives.slice(at, at + batch).map(async (relative) => {
                const value = await read(relative)
                // Sem a transação, de propósito: vale o acesso deste instante.
                return (await isMaster(relative.campaignId, userId)) ? [value] : []
            }),
        )
        for (const rows of part) found.push(...rows)
    }
    return found
}
