import type { ClientSession } from "mongoose"
import { randomUUID } from "node:crypto"
import type { BarrierCommand } from "../barriers/schema"
import type { Ambient } from "../vision/schema"
import type { BarrierChange } from "../models/table-operations"
import { Barriers, type BarrierRow } from "../models/barriers"
import { Tokens, type Change } from "../models/tokens"
import { canReachDoor } from "../barriers/doors"
import { validPrefix, validateGroupMovement } from "../barriers/collision"
import { resolveBlockingSegments, diff } from "../barriers/geometry"
import type { Point } from "../maps/geometry"
import { tokenAccess } from "./token-access"
import { changed, checked, loadBarriers, mergeGraph, type Scope } from "./barrier-scenes"
import { forbidden } from "./preparation"
import { DomainError } from "@/lib/api/route"
import { MOVE_BLOCKED } from "../barriers/blocked"

export async function applyBarriers(
    scope: Scope,
    session: ClientSession,
    owner: boolean,
    member: string,
    size: number,
    sequence: number,
    cmd: BarrierCommand | { action: "ambient"; stamp: string; ambient: Ambient } | undefined,
    undo: boolean,
    delta?: BarrierChange,
    stamp?: string,
) {
    const row = await loadBarriers(scope, session),
        before = row.live
    if ((cmd?.stamp ?? stamp) !== row.stamp) throw changed()
    let next
    if (cmd?.action === "operate") {
        next = structuredClone(before)
        const door = next.doors.find((d) => d.id === cmd.door)
        if (!door || door.revision !== cmd.revision || door.open === cmd.open) throw changed()
        const token = (
            await Tokens.findOne({ ...scope, id: cmd.token.id })
                .session(session)
                .lean()
        )?.live
        if (!token || token.revision !== cmd.token.revision || !["character", "npc"].includes(token.kind)) throw changed()
        const access = (await tokenAccess(scope.campaignId, member, false, [token], session, "", 0))(token)
        if (!access.public || !access.view.canMove || !canReachDoor(token, next, door, size)) throw changed()
        door.open = cmd.open
    } else {
        if (!owner) throw forbidden()
        if (delta) next = undo ? mergeGraph(delta.after, delta.before, before) : mergeGraph(delta.before, delta.after, before)
        else if (cmd)
            next = structuredClone(
                cmd.action === "ambient" ? { ...before, ambient: cmd.ambient } : { ...cmd.graph, ambient: before.ambient },
            )
        else throw changed()
    }
    const after = checked(next, before, sequence)
    await Barriers.updateOne(scope, { $set: { live: after, stamp: randomUUID() } }, { session, upsert: true })
    return { before, after }
}
export function checkMovement(row: BarrierRow, changes: Change[], size: number, stamp?: string, path: Point[] = [], undo = false) {
    const moves = changes.flatMap(({ before, after }) =>
        before && after ? [{ token: before, end: diff(after.position, before.position) }] : [],
    )
    if (!moves.length || (!moves.some((m) => m.end.x || m.end.y) && !path.length)) return
    const end = moves[0].end
    if (moves.some((m) => Math.hypot(m.end.x - end.x, m.end.y - end.y) > 1e-6)) throw changed()
    const steps = undo ? [...path].reverse().map((p) => ({ x: p.x + end.x, y: p.y + end.y })) : path
    // Paredes ou portas alteradas durante o arraste são falha real e mantêm o aviso; só a colisão é silenciosa.
    if ((stamp ?? "") !== row.stamp)
        throw new DomainError(409, "As paredes ou portas mudaram. Confira o caminho e tente novamente.")
    if (
        !validateGroupMovement(
            moves.map((m) => m.token),
            [...steps, end],
            size,
            resolveBlockingSegments(row.live),
        )
    )
        throw new DomainError(409, "Movimento bloqueado. Confira o caminho e tente novamente.", MOVE_BLOCKED)
}
/**
 * Soltura recusada pela colisão: o maior trecho válido do caminho, para gravar o grupo inteiro
 * parado no último ponto aceito em vez de devolvê-lo à origem. Sem trecho válido: `undefined`.
 */
export function blockedPrefix(row: BarrierRow, changes: Change[], size: number, path: Point[] = []) {
    const moves = changes.flatMap(({ before, after }) => (before && after ? [{ token: before, end: diff(after.position, before.position) }] : []))
    if (!moves.length) return
    const steps = [...path, moves[0].end]
    const passed = Math.min(
        validPrefix(
            moves.map((m) => m.token),
            steps,
            size,
            resolveBlockingSegments(row.live),
        ),
        path.length,
    )
    if (!passed) return
    return { delta: path[passed - 1], path: path.slice(0, passed) }
}
export function intendedPath(changes: Change[], position: Point, path: Point[] = []) {
    const origin = changes[0]?.before?.position
    if (!origin) return path
    const delta = diff(position, origin),
        last = path.at(-1)
    return last && last.x === delta.x && last.y === delta.y ? path : [...path, delta]
}
