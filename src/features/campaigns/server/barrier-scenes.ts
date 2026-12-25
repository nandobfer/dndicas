import { randomUUID } from "node:crypto"
import { isDeepStrictEqual as same } from "node:util"
import type { ClientSession } from "mongoose"
import { Barriers, type BarrierRow } from "../models/barriers"
import { wallReviews } from "../models/wall-review"
import { emptyGraph, graph, type Graph, type Portal, type Projection } from "../barriers/schema"
import { doorReach } from "../barriers/doors"
import type { View } from "../tokens/schema"
import { span, wallsOf, resolveBlockingSegments } from "../barriers/geometry"
import { validateBarrierGraph } from "../barriers/graph"
import { MergeConflict, mergeGraph as merge } from "../barriers/merge"
import { DomainError } from "@/lib/api/route"
import { retire } from "./table-history"
export type Scope = { campaignId: string; sceneId: string }
export const changed = () => new DomainError(409, "A cena mudou ou a ação está indisponível. Confira a mesa e tente novamente.")
export async function loadBarriers(scope: Scope, session?: ClientSession): Promise<BarrierRow> {
    return (
        (await Barriers.findOne(scope)
            .session(session ?? null)
            .lean()) ?? { ...scope, live: emptyGraph(), stamp: "" }
    )
}
/**
 * Projeção por destinatário. O mestre recebe todas as portas; o jogador só as não secretas e só com a interação
 * de portas ligada (DND-119). A visão e o movimento continuam usando o grafo privado completo.
 */
export function projectBarriers(g: Graph, stamp: string, owner: boolean): Projection {
    const walls = wallsOf(g)
    return {
        stamp,
        enabled: g.enabled,
        ...(owner ? { graph: g } : {}),
        doors: g.doors
            .filter((d) => owner || (g.enabled && !d.secret))
            .map((d) => ({ id: d.id, revision: d.revision, open: d.open, locked: d.locked, ...span(walls.get(d.wall)!, d) })),
    }
}
/**
 * Acrescenta a cada porta já autorizada ao jogador os tokens dele que conseguem operá-la (`canReachDoor`, a
 * mesma regra do `operate`). Só sai o resultado: o grafo privado e as paredes no caminho ficam no servidor.
 */
export function withReach(doors: Portal[], g: Graph, items: View[], size: number): Portal[] {
    const byId = new Map(g.doors.map((d) => [d.id, d])),
        movers = items.filter((t) => t.canMove && (t.kind === "character" || t.kind === "npc"))
    return doors.map((p) => {
        const d = byId.get(p.id)
        if (!d || !movers.length) return { ...p, reach: [] }
        const reaches = doorReach(g, d, size, p)
        return { ...p, reach: movers.filter(reaches).map((t) => t.id) }
    })
}
/** Contrato privado da cena publicada para visão e iluminação. */
export async function readBarrierGeometry(scope: Scope, session?: ClientSession) {
    const { live, stamp, draft } = await loadBarriers(scope, session)
    if (!validateBarrierGraph(live)) throw changed()
    return { graph: live, stamp, segments: resolveBlockingSegments(live), ...(draft ? { pending: true } : {}) } as {
        graph: Graph
        stamp: string
        segments: ReturnType<typeof resolveBlockingSegments>
        pending?: boolean
    }
}
export function checked(g: Graph, before: Graph, sequence: number) {
    if (g.ambient == null) delete g.ambient
    if (!graph.safeParse(g).success || !validateBarrierGraph(g))
        throw new DomainError(400, "Confira as conexões das paredes e os limites das portas.")
    const old = new Map([...before.vertices, ...before.walls, ...before.doors].map((o) => [o.id, o]))
    for (const o of [...g.vertices, ...g.walls, ...g.doors]) {
        const prev = old.get(o.id)
        o.revision = prev && same({ ...o, revision: prev.revision }, prev) ? prev.revision : sequence
    }
    return g
}
/** Junta duas edições da mesma geometria, ou recusa quando elas mexeram no mesmo ponto. */
export function mergeGraph(base: Graph, next: Graph, current: Graph): Graph {
    try {
        return merge(base, next, current)
    } catch (error) {
        if (error instanceof MergeConflict) throw changed()
        throw error
    }
}
/** O rascunho sobre o que está em jogo. A cópia leva o rascunho inteiro quando os dois mudaram no mesmo ponto: nada do mestre se perde. */
function copying({ base, draft, live }: BarrierRow, duplicate: boolean): Graph {
    try {
        return mergeGraph(base!, draft!, live)
    } catch (error) {
        if (!duplicate) throw error
        return structuredClone(draft!)
    }
}
export async function sceneBarriers(scope: Scope, action: string, id: string, session: ClientSession, sequence: number) {
    if (action === "delete") {
        await Barriers.deleteOne(scope, { session })
        await wallReviews().deleteOne({ _id: scope.sceneId, campaignId: scope.campaignId }, { session })
        return
    }
    if (action !== "duplicate" && action !== "activate") return
    const row = await loadBarriers(scope, session)
    if (action === "activate") await retire({ ...scope, version: -1 }, session)
    if (!row.draft && action === "activate") return
    const live = row.draft ? checked(copying(row, action === "duplicate"), row.live, sequence) : row.live
    if (action === "duplicate") {
        const ids = new Map([...live.vertices, ...live.walls, ...live.doors].map((o) => [o.id, randomUUID()]))
        for (const o of [...live.vertices, ...live.walls, ...live.doors]) {
            o.id = ids.get(o.id)!
            o.revision = 1
        }
        for (const w of live.walls) {
            w.a = ids.get(w.a)!
            w.b = ids.get(w.b)!
        }
        for (const d of live.doors) d.wall = ids.get(d.wall)!
        if (!live.walls.length && !live.enabled && !live.ambient) return
    }
    await Barriers.updateOne(
        { ...scope, sceneId: id },
        { $set: { live, stamp: randomUUID() }, $unset: { base: 1, baseMap: 1, draft: 1, draftStamp: 1 } },
        { session, upsert: true },
    )
}
