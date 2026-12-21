import { randomUUID } from "node:crypto"
import { daylight } from "../vision/schema"
import { isDeepStrictEqual as same } from "node:util"
import type { ClientSession } from "mongoose"
import { Barriers, type BarrierRow } from "../models/barriers"
import { emptyGraph, graph, type Graph, type Portal, type Projection } from "../barriers/schema"
import { doorReach } from "../barriers/doors"
import type { View } from "../tokens/schema"
import { span, wallsOf, resolveBlockingSegments } from "../barriers/geometry"
import { validateBarrierGraph } from "../barriers/graph"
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
function mergeItems<T extends { id: string; revision: number }>(base: T[], next: T[], live: T[]) {
    const result = new Map(live.map((o) => [o.id, o])),
        desired = new Map(next.map((o) => [o.id, o]))
    for (const b of base) {
        const n = desired.get(b.id),
            c = result.get(b.id)
        desired.delete(b.id)
        if (n && same({ ...b, revision: 0 }, { ...n, revision: 0 })) continue
        if (!c) {
            if (!n) continue
            throw changed()
        }
        if (!n) {
            if (!same({ ...b, revision: 0 }, { ...c, revision: 0 })) throw changed()
            result.delete(b.id)
            continue
        }
        const out = { ...c }
        for (const key of Object.keys(b) as (keyof T)[]) {
            if (key === "revision" || same(b[key], n[key])) continue
            if (!same(c[key], b[key]) && !same(c[key], n[key])) throw changed()
            out[key] = n[key]
        }
        result.set(b.id, out)
    }
    for (const o of desired.values()) {
        if (result.has(o.id)) throw changed()
        result.set(o.id, o)
    }
    return [...result.values()]
}
export function mergeGraph(b: Graph, n: Graph, c: Graph): Graph {
    const normalize = (g: Graph) => ({ manualFog: false, persistent: false, ...(g.ambient ?? daylight) })
    const base = normalize(b),
        next = normalize(n),
        current = normalize(c)
    const ambient = { ...current }
    for (const field of Object.keys({ ...base, ...next }) as (keyof typeof base)[]) {
        if (base[field] === next[field]) continue
        if (current[field] !== base[field] && current[field] !== next[field]) throw changed()
        Object.assign(ambient, { [field]: next[field] })
    }
    const result = {
        ...(b.ambient || n.ambient || c.ambient ? { ambient } : {}),
        enabled: b.enabled === n.enabled ? c.enabled : n.enabled,
        vertices: mergeItems(b.vertices, n.vertices, c.vertices),
        walls: mergeItems(b.walls, n.walls, c.walls),
        doors: mergeItems(b.doors, n.doors, c.doors),
    }
    if (!graph.safeParse(result).success || !validateBarrierGraph(result)) throw changed()
    return structuredClone(result)
}
export async function sceneBarriers(scope: Scope, action: string, id: string, session: ClientSession, sequence: number) {
    if (action === "delete") {
        await Barriers.deleteOne(scope, { session })
        return
    }
    if (action !== "duplicate" && action !== "activate") return
    const row = await loadBarriers(scope, session)
    if (action === "activate") await retire({ ...scope, version: -1 }, session)
    if (!row.draft && action === "activate") return
    const live = row.draft ? checked(mergeGraph(row.base!, row.draft, row.live), row.live, sequence) : row.live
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
