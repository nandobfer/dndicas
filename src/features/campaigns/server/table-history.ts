import type { ClientSession } from "mongoose"
import { isDeepStrictEqual as same } from "node:util"
import { Changes, TableOps, type DrawingChange, type Scope } from "../models/table-operations"
import { conflict } from "./token-scenes"
import type { Drawing } from "../drawings/schema"
import type { Change } from "../models/tokens"
import type { Token } from "../tokens/schema"

export function tokenFields(changes: Change[]) {
    return changes.flatMap(({ id, before, after }) => {
        const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]) as Set<keyof Token>
        const fields: string[] = []
        for (const key of keys) {
            if (key !== "revision" && !same(before?.[key], after?.[key])) fields.push(`${id}:${key}`)
        }
        return fields
    })
}

export async function tableStack(scope: Scope, session: ClientSession) {
    const rows = await TableOps.find({ ...scope, state: { $in: ["undo", "redo"] } })
        .select("operation state sequence")
        .sort({ sequence: -1 })
        .session(session)
        .lean()
    return { rows, undo: rows.find((r) => r.state === "undo"), redo: rows.findLast((r) => r.state === "redo") }
}
export async function retire(
    filter: { campaignId: string; sceneId: string; version?: number; operation?: { $in: string[] } },
    session: ClientSession,
    remove = false,
) {
    await Changes.deleteMany(filter, { session })
    if (remove) await TableOps.deleteMany(filter, { session })
    else await TableOps.updateMany({ ...filter, state: { $ne: "done" } }, { $set: { state: "done" } }, { session })
}
// Guardar apenas os nomes dos campos permite detectar azul → vermelho → azul
// mesmo depois que o histórico reversível do outro participante expirar.
export function drawingFields(changes: DrawingChange[]) {
    return changes.flatMap(({ id, before, after }) => {
        const a = before?.shape,
            b = after?.shape
        const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]) as Set<keyof Drawing["shape"]>
        const fields: string[] = []
        for (const key of keys) {
            if (same(a?.[key], b?.[key])) continue
            if (key !== "options") fields.push(`${id}:${key}`)
            else {
                const options = new Set([...Object.keys(a?.options ?? {}), ...Object.keys(b?.options ?? {})])
                for (const option of options as Set<keyof NonNullable<Drawing["shape"]["options"]>>) {
                    if (!same(a?.options?.[option], b?.options?.[option])) fields.push(`${id}:options.${option}`)
                }
            }
        }
        return fields
    })
}
export function reverseDrawing(change: DrawingChange, undo: boolean, current: Drawing | null): DrawingChange {
    const base = undo ? change.after : change.before,
        next = undo ? change.before : change.after
    if (!base || !next || !current) {
        if (!same(base && { ...base, revision: 0 }, current && { ...current, revision: 0 })) throw conflict()
        return { id: change.id, before: current, after: next }
    }
    if (base.author !== current.author) throw conflict()
    const shape = { ...current.shape }
    for (const k of new Set([...Object.keys(base.shape), ...Object.keys(next.shape)]) as Set<keyof Drawing["shape"]>) {
        if (k === "options" && base.shape.options && next.shape.options && current.shape.options) continue
        if (same(base.shape[k], next.shape[k])) continue
        if (!same(current.shape[k], base.shape[k])) throw conflict()
        if (next.shape[k] === undefined) Reflect.deleteProperty(shape, k)
        else Object.assign(shape, { [k]: next.shape[k] })
    }
    if (base.shape.options && next.shape.options && current.shape.options) {
        const options = { ...current.shape.options }
        for (const k of Object.keys(options) as (keyof typeof options)[]) {
            if (base.shape.options[k] === next.shape.options[k]) continue
            if (options[k] !== base.shape.options[k]) throw conflict()
            Object.assign(options, { [k]: next.shape.options[k] })
        }
        shape.options = options
    }
    return { id: change.id, before: current, after: { ...current, shape } }
}
