import type { ClientSession } from "mongoose"
import { isDeepStrictEqual as same } from "node:util"
import { graphDifference } from "../barriers/difference"
import type { Graph } from "../barriers/schema"
import { Barriers, type BarrierRow } from "../models/barriers"
import { Places } from "../models/floors"
import { Tokens, type Row } from "../models/tokens"
import { entering } from "../scenes/publish"
import type { PendingChanges, SceneProblem } from "../scenes/schema"
import type { Token } from "../tokens/schema"
import { mergeGraph } from "./barrier-scenes"
import { currentCast } from "./cast/sync"
import { reservedTokens } from "./encounters/reserved"
import { prepared } from "./token-scenes"

type StoredToken = Row & { sceneId: string }
type Linked = { name: string; mapId: string; mapVersionId: string }
interface SceneFacts extends Linked {
    id: string
    /** `null`: o mapa, a versão ou o arquivo dela não existem mais. */
    calibrated: boolean | null
}

const equal = (a: Token | null | undefined, b: Token | null | undefined) => same(a ? { ...a, revision: 0 } : null, b ? { ...b, revision: 0 } : null)

function merged(row: Pick<BarrierRow, "base" | "draft" | "live"> | undefined): { graph: Graph; conflict: boolean } | null {
    if (!row?.draft) return null
    try {
        return { graph: mergeGraph(row.base!, row.draft, row.live), conflict: false }
    } catch {
        return { graph: row.draft, conflict: true }
    }
}

/**
 * Situação de cada cena, só para o mestre (DND-159): o que a impede de ir para a mesa e o que ela guarda que os jogadores não veem. Lê os
 * rascunhos de verdade: revisões diferentes não querem dizer que algo mudou. Nada é gravado.
 */
export async function readiness(campaignId: string, scenes: readonly SceneFacts[], onTable: ReadonlyMap<string, Linked>, versionOf: (link: Linked) => string, session: ClientSession) {
    const ids = scenes.map((scene) => scene.id)
    const places = await Places.find({ campaignId, "floors.sceneId": { $in: ids } }).session(session).lean()
    // Os outros andares do lugar também decidem se a cena pode ir para a mesa.
    const wanted = [...new Set([...ids, ...places.flatMap((place) => place.floors.map((floor) => floor.sceneId))])]
    const tokens = await Tokens.find({ campaignId, sceneId: { $in: wanted }, draft: { $exists: true } }).select("sceneId id live base draft").session(session).lean<StoredToken[]>()
    const barriers = await Barriers.find({ campaignId, sceneId: { $in: wanted }, draft: { $exists: true } }).session(session).lean<BarrierRow[]>()
    const readCast = currentCast(campaignId, session)
    const own = new Map<string, { pending: PendingChanges | null; reasons: SceneProblem["reason"][] }>()
    for (const sceneId of wanted) {
        const scene = scenes.find((row) => row.id === sceneId),
            entry = onTable.get(sceneId)
        const drafts = tokens.filter((row) => row.sceneId === sceneId && (prepared(row).conflict || !equal(row.draft, row.live)))
        // Só quem tem algo a decidir paga a leitura do roteiro.
        const reserved = drafts.length ? await reservedTokens(campaignId, sceneId, session, readCast) : () => false
        const held = drafts.filter((row) => !(entry && row.live) && reserved(prepared(row).value, !!row.live)),
            free = drafts.filter((row) => !held.includes(row))
        const row = barriers.find((item) => item.sceneId === sceneId),
            graph = merged(row)
        const difference = graph ? graphDifference(graph.graph, row!.live) : { walls: 0, doors: 0, settings: [] }
        const clash = { tokens: free.some((item) => prepared(item).conflict), barriers: !!graph?.conflict }
        const reasons: SceneProblem["reason"][] = []
        if (scene && scene.calibrated === null) reasons.push("map")
        else if (scene && !scene.calibrated) reasons.push("grid")
        if (clash.tokens) reasons.push("tokens")
        if (clash.barriers) reasons.push("barriers")
        const pending: PendingChanges = {
            tokens: {
                added: free.filter((item) => !item.live && item.draft).length,
                changed: free.filter((item) => item.live && item.draft).length,
                removed: free.filter((item) => item.live && !item.draft).length,
            },
            walls: difference.walls,
            doors: difference.doors,
            settings: difference.settings.map((item) => item.label),
            ...(entry && scene && entry.name !== scene.name ? { name: { from: entry.name, to: scene.name } } : {}),
            ...(entry && scene && (entry.mapId !== scene.mapId || entry.mapVersionId !== scene.mapVersionId) ? { map: { from: versionOf(entry), to: versionOf(scene) } } : {}),
            reserved: held.length,
            conflict: clash.tokens || clash.barriers,
        }
        const { added, changed, removed } = pending.tokens
        const some = added + changed + removed + pending.walls + pending.doors + pending.settings.length > 0 || pending.name || pending.map || pending.conflict
        own.set(sceneId, { pending: some ? pending : null, reasons })
    }
    const published = [...onTable.keys()]
    return new Map(
        ids.map((id) => {
            const place = places.find((row) => row.floors.some((floor) => floor.sceneId === id))
            const missing = entering(id, place, published).flatMap((sceneId) =>
                (own.get(sceneId)?.reasons ?? []).map((reason): SceneProblem => ({ reason, sceneId, ...(sceneId === id ? {} : { floor: place!.floors.find((floor) => floor.sceneId === sceneId)!.name }) })),
            )
            return [id, { pending: own.get(id)!.pending, missing }]
        }),
    )
}
