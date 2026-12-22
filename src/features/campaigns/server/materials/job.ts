import { createHash } from "node:crypto"
import mongoose, { type ClientSession } from "mongoose"
import type { MaterialReaderSettings } from "@/features/ai/material-reader"
import type { VersionCounts } from "../../materials/types"
import { properNames } from "../../materials/compare"
import { foldText } from "../../materials/text"
import { parts, versions, type PartDoc, type VersionDoc } from "../../models/materials"

/** Uma passada do worker sobre uma versão, enquanto a posse for dela. */
export const LEASE = 60000
export class LostLease extends Error {}
export interface Job {
    version: VersionDoc
    claim: string
    signal: AbortSignal
    dir: string
    settings: MaterialReaderSettings
    /** Hora de ceder a vez: a próxima passada continua de onde esta parou. */
    slice: number
}
export const sha256 = (...values: (string | Uint8Array)[]) => {
    const hash = createHash("sha256")
    for (const value of values) hash.update(value)
    return hash.digest("hex")
}
export const partId = (version: string, n: number) => `${version}:${n}`

type Change = Partial<VersionDoc>
/** Grava só se a posse ainda for desta passada; as escritas das partes saem na mesma transação. */
export async function commit(job: Job, set: Change, write?: (session: ClientSession) => Promise<void>, unset: (keyof VersionDoc)[] = []) {
    const now = Date.now()
    const saved = await mongoose.connection.transaction(async (session) => {
        const owned = await versions().findOneAndUpdate(
            { _id: job.version._id, claim: job.claim },
            { $set: { until: now + LEASE, updatedAt: now, ...set }, ...(unset.length ? { $unset: Object.fromEntries(unset.map((key) => [key, 1])) } : {}) },
            { session, returnDocument: "after" },
        )
        if (!owned) throw new LostLease()
        await write?.(session)
        return owned
    })
    job.version = saved
}
export function alive(job: Job) {
    if (job.signal.aborted) throw new LostLease()
}

export async function countsOf(version: string): Promise<{ counts: VersionCounts; pending: { pages: number; seconds: number } }> {
    const rows = await parts()
        .aggregate<{ _id: { state: PartDoc["state"]; method: PartDoc["method"] | null }; count: number; pages: number; ms: number; cut: number }>([
            { $match: { version } },
            {
                $group: {
                    _id: { state: "$state", method: { $ifNull: ["$method", null] } },
                    count: { $sum: 1 },
                    pages: { $sum: { $cond: [{ $eq: ["$need", "transcription"] }, 0, 1] } },
                    cut: { $sum: { $ifNull: ["$cut", 0] } },
                    ms: { $sum: { $subtract: [{ $ifNull: ["$range.end", 0] }, { $ifNull: ["$range.start", 0] }] } },
                },
            },
        ])
        .toArray()
    const sum = (test: (row: (typeof rows)[number]) => boolean, key: "count" | "pages" | "ms" | "cut" = "count") => rows.filter(test).reduce((total, row) => total + row[key], 0)
    const waiting = (row: (typeof rows)[number]) => row._id.state === "pending"
    const cut = sum(() => true, "cut")
    return {
        counts: {
            ...(cut ? { cut } : {}),
            total: sum(() => true),
            done: sum((row) => row._id.state === "done"),
            unreadable: sum((row) => row._id.state === "unreadable"),
            failed: sum((row) => row._id.state === "failed"),
            waiting: sum(waiting),
            ai: sum((row) => row._id.state === "done" && !!row._id.method && row._id.method !== "native"),
        },
        pending: { pages: sum(waiting, "pages"), seconds: Math.ceil(sum(waiting, "ms") / 1000) },
    }
}

/** Texto da parte com tudo que a pesquisa e a comparação usam. */
export const textFields = (text: string) => ({ text, fold: foldText(text), names: properNames(text) })

/** Pedido de leitura de uma página: o texto do arquivo entra porque o resultado o contém. */
export const visionHash = (need: string, picture: Uint8Array, text: string) => sha256(need, picture, text)

/** Leitura do mesmo conteúdo em outra versão do mesmo material. */
export async function readBefore(version: VersionDoc, inputHash: string): Promise<PartDoc | null> {
    const siblings = await versions().find({ material: version.material, _id: { $ne: version._id } }).project<{ _id: string }>({ _id: 1 }).toArray()
    if (!siblings.length) return null
    return parts().findOne({ version: { $in: siblings.map((v) => v._id) }, inputHash, state: { $in: ["done", "unreadable"] } })
}
/** Página ou imagem igual: copia o resultado, sem nova chamada paga. */
export async function reuse(version: VersionDoc, inputHash: string): Promise<Partial<PartDoc> | null> {
    const same = await readBefore(version, inputHash)
    if (!same) return null
    const { text, fold, names, headings, tables, visual, state, method, aiFrom } = same
    return { text, fold, names, headings, tables, state, inputHash, ...(method ? { method } : {}), ...(visual ? { visual } : {}), ...(aiFrom !== undefined ? { aiFrom } : {}) }
}
/** Há algo lido por IA nas outras versões? Sem isso, não compensa desenhar as páginas na leitura local. */
export async function hasReusable(version: VersionDoc) {
    if ((version.version ?? 1) < 2) return false
    const siblings = await versions().find({ material: version.material, _id: { $ne: version._id } }).project<{ _id: string }>({ _id: 1 }).toArray()
    return !!(await parts().findOne({ version: { $in: siblings.map((v) => v._id) }, inputHash: { $exists: true } }, { projection: { _id: 1 } }))
}
