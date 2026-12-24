import { Types, type ClientSession } from "mongoose"
import { isDeepStrictEqual as equal } from "node:util"
import { DomainError } from "@/lib/api/route"
import { Tokens, TokenOps, type Row } from "../models/tokens"
import type { Token } from "../tokens/schema"
import type { CurrentCast } from "./cast/sync"
import { reservedTokens } from "./encounters/reserved"
import { markSeen } from "./encounters/seen"
export const conflict = () => new DomainError(409, "O token ou a cena mudou. Confira a posição atual e tente novamente.")
// Merge por campo: não reproduzir uma posição antiga ao publicar só uma mudança visual.
export function mergeFields(base: Token | null, next: Token | null, current: Token | null) {
    const result = current && { ...current }
    const same = (a: Token | null, b: Token | null) => equal(a && { ...a, revision: 0 }, b && { ...b, revision: 0 })
    if (!base || !next || !result) return { value: next, conflict: !same(base, current) }
    let collision = false
    for (const k of new Set([...Object.keys(base), ...Object.keys(next)]) as Set<keyof Token>) {
        if (k === "revision" || equal(base[k], next[k])) continue
        if (!equal(result[k], base[k])) collision = true
        if (next[k] === undefined) delete result[k]
        else Object.assign(result, { [k]: next[k] })
    }
    result.revision = Math.max(next.revision, result.revision)
    return { value: result, conflict: collision }
}
export function prepared(row: Row) {
    if (row.draft === undefined) return { value: row.live, conflict: false }
    const result = mergeFields(row.base ?? null, row.draft, row.live)
    if (result.conflict) return { value: row.draft ?? row.live, conflict: true }
    return result
}
export async function sceneTokens(
    campaignId: string,
    sceneId: string,
    action: string,
    id: string,
    revision: number,
    session: ClientSession,
    /** A cena já está na mesa: o que os jogadores veem agora não some ao publicar de novo. */
    onTable = false,
    /** O elenco já lido nesta transação, para os andares do mesmo lugar. */
    readCast?: CurrentCast,
) {
    const filter = { campaignId, sceneId }
    if (action === "delete") {
        await Tokens.deleteMany(filter, { session })
        await TokenOps.deleteMany(filter, { session })
        return
    }
    if (action !== "duplicate" && action !== "activate") return
    const rows = await Tokens.find(filter).session(session).lean()
    const reserved = await reservedTokens(campaignId, sceneId, session, readCast)
    for (const row of rows) {
        const { value, conflict: collision } = prepared(row)
        const held = reserved(value, !!row.live)
        if (action === "duplicate") {
            if (value) {
                const key = String(new Types.ObjectId())
                await new Tokens({ campaignId, sceneId: id, id: key, live: { ...value, id: key, revision, ...(held ? { hidden: true } : {}) } }).save({ session })
            }
        } else if (held && !(onTable && row.live)) {
            // Reservado por um encontro: continua na preparação até o mestre iniciar ou chamar o reforço.
            if (row.live) await Tokens.updateOne({ _id: row._id }, { $set: { live: null, base: null, draft: value } }, { session })
        } else if (row.draft !== undefined) {
            if (collision) throw new DomainError(409, "Há tokens que mudaram na preparação e na mesa ao mesmo tempo. Confira a cena antes de continuar.")
            await Tokens.updateOne(
                { _id: row._id },
                { $set: { live: value && { ...value, revision } }, $unset: { draft: 1, base: 1 } },
                { session },
            )
        }
    }
    if (action === "activate") {
        await markSeen(campaignId, sceneId, rows.map((row) => row.id), session)
        await TokenOps.updateMany({ ...filter, draft: true, state: { $ne: "done" } }, { $set: { state: "done", changes: [] } }, { session })
    }
}
