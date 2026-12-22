import type { ClientSession } from "mongoose"
import { TokenOps, type Operation, type Change } from "../models/tokens"
import { conflict, mergeFields } from "./token-scenes"
import type { Token } from "../tokens/schema"
type Filter = Pick<Operation, "campaignId" | "sceneId" | "actor" | "draft">
export async function history(filter: Filter, session: ClientSession) {
    const stack = await TokenOps.find({ ...filter, state: { $in: ["undo", "redo"] } })
        .sort({ sequence: -1 })
        .session(session)
    return { undo: stack.find((o) => o.state === "undo"), redo: stack.findLast((o) => o.state === "redo"), stack }
}
/** `scene`: todos os tokens da cena, para reverter também os acompanhantes que quem age não vê. */
export function reverse(changes: Change[], undo: boolean, current: Map<string, Token>, scene = current): Change[] {
    return changes.map((c) => {
        const base = undo ? c.after : c.before,
            next = undo ? c.before : c.after,
            before = (c.carried ? scene : current).get(c.id) ?? null
        const merged = mergeFields(base, next, before)
        if (merged.conflict) throw conflict()
        return { id: c.id, before, after: merged.value, ...(c.carried ? { carried: true } : {}) }
    })
}
