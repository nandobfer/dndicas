import mongoose, { type ClientSession, type mongo } from "mongoose"
import { logger } from "@/lib/logger"
import { copyFile, deleteFile } from "@/lib/storage/s3"
import { COPY_LIMITS as L } from "../../adventures/constants"
import { copyPieces } from "../../models/adventures"
import { marks, parts, versions, type MarkDoc, type PartDoc } from "../../models/materials"
import { mayCopy } from "./access"
import { alive, commit, CopyError, type CopyJob } from "./job"
import { byAcceptance, isAbsent, missingOf } from "./missing"
import { notifyCopy } from "./notify"

/** Arquivos e leitura dos materiais (DND-146): o que pesa entra antes, sem que nada no destino aponte para ele. */

const TOGETHER = 4

/**
 * A primeira falha não começa mais nada, mas espera o que já estava indo: quem a recebe pode limpar, e um arquivo que chegasse depois da
 * limpeza ficaria no armazenamento sem registro nenhum.
 */
export async function inParallel<T>(rows: readonly T[], run: (row: T) => Promise<void>) {
    const queue = [...rows]
    const errors: unknown[] = []
    await Promise.all(
        Array.from({ length: Math.min(TOGETHER, queue.length) }, async () => {
            for (let row = queue.shift(); row !== undefined && !errors.length; row = queue.shift()) await run(row).catch((error: unknown) => void errors.push(error))
        }),
    )
    if (errors.length) throw errors[0]
}

/** Falhar em apagar não impede nada: o arquivo está solto, e nenhum registro aponta para ele. */
export async function dropFiles(keys: readonly string[]) {
    let failed = 0
    await inParallel(keys, (key) => deleteFile(key).catch(() => void failed++))
    if (failed) logger.warn({ module: "campaign-copies", failed }, "Arquivos de uma cópia não foram apagados")
    return failed
}

export async function filesStage(job: CopyJob) {
    const { copy } = job
    const copyId = copy._id
    let done = await copyPieces().countDocuments({ copyId, type: "file", done: true })
    for (;;) {
        const rows = (await copyPieces().find({ copyId, type: "file", done: false, gone: { $ne: true } }).sort({ order: 1 }).limit(TOGETHER * 5).toArray()).filter((row) => row.type === "file")
        if (!rows.length) break
        if (!(await mayCopy(copy))) throw new CopyError("access")
        await inParallel(rows, async (row) => {
            alive(job)
            try {
                await copyFile(row.from, row.to)
            } catch (error) {
                if (!isAbsent(error)) throw new CopyError("storage")
                // Os outros continuam: o mestre decide uma vez só, com tudo o que falta à vista.
                return void (await copyPieces().updateOne({ _id: row._id }, { $set: { gone: true } as object }))
            }
            await copyPieces().updateOne({ _id: row._id }, { $set: { done: true } })
            done++
        })
        await commit(job, { progress: { ...copy.progress, done } })
        await notifyCopy(copyId, copy.ownerId, true)
    }
    const missing = (await copyPieces().find({ copyId, type: "file", gone: true }).sort({ order: 1 }).toArray()).flatMap((row) => (row.type === "file" ? [missingOf(row)] : []))
    if (missing.length) {
        const { known, fresh } = byAcceptance(missing, copy.request.accepted)
        const absent = [...(copy.absent ?? []), ...known]
        // Separa de novo sem eles: a mesma cópia, o mesmo destino e os arquivos que já chegaram.
        if (!fresh.length) return commit(job, { stage: "read", absent })
        await commit(job, { missing: fresh, absent, progress: { ...copy.progress, done } })
        throw new CopyError("missing")
    }
    await commit(job, { stage: "heavy", progress: { ...copy.progress, done } })
}

/** As páginas e as marcas de cada versão que entra: ficam invisíveis até o material existir. */
export async function heavyStage(job: CopyJob) {
    const { copy } = job
    const rows = (await copyPieces().find({ copyId: copy._id, type: "doc", collection: "campaign_material_versions" }).sort({ order: 1 }).toArray()).filter((row) => row.type === "doc")
    const base = await copyPieces().countDocuments({ copyId: copy._id, type: "file" })
    // A origem apagou uma versão depois da separação: o que foi separado não vale mais.
    if ((await versions().countDocuments({ _id: { $in: rows.map((row) => row.from) }, campaignId: copy.sourceId, state: { $ne: "removing" } })) < rows.length) return commit(job, { stage: "read" })
    for (const [i, row] of rows.entries()) {
        const to = String(row.doc._id)
        const now = Date.now()
        await rewrite<PartDoc>(job, parts, row.from, (doc) => ({ ...doc, _id: `${to}:${doc.n}`, campaignId: copy.targetId, version: to, attempts: 0, next: 0, updatedAt: now }))
        await rewrite<MarkDoc>(job, marks, row.from, (doc) => ({ ...doc, _id: `${to}:${doc.order}`, campaignId: copy.targetId, version: to }))
        await commit(job, { progress: { ...copy.progress, done: base + i + 1 } })
        await notifyCopy(copy._id, copy.ownerId, true)
    }
    await commit(job, { stage: "finish" })
}

/**
 * Apaga do destino as páginas e as marcas destas versões, que são ids da própria cópia. `hold` grava a posse na mesma transação e recusa quem já a
 * perdeu: a retomada usa os mesmos ids, e quem voltasse atrasado apagaria o que ela gravou.
 */
export async function dropReading(campaignId: string, versionIds: readonly string[], hold: (session: ClientSession) => Promise<void>) {
    for (const version of versionIds)
        await mongoose.connection.transaction(async (session) => {
            await hold(session)
            await parts().deleteMany({ campaignId, version }, { session })
            await marks().deleteMany({ campaignId, version }, { session })
        })
}

type Rows = PartDoc | MarkDoc
async function rewrite<T extends Rows>(job: CopyJob, rowsOf: () => ReturnType<typeof parts> | ReturnType<typeof marks>, from: string, move: (doc: T) => T) {
    const model = rowsOf() as unknown as ReturnType<typeof parts>
    let batch: T[] = []
    const flush = async () => {
        alive(job)
        if (batch.length) await model.bulkWrite(batch.map((doc) => ({ replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true } })) as unknown as mongo.AnyBulkWriteOperation<PartDoc>[], { ordered: false })
        batch = []
    }
    for await (const doc of model.find({ version: from, campaignId: job.copy.sourceId })) {
        batch.push(move(doc as unknown as T))
        if (batch.length >= L.batch) await flush()
    }
    await flush()
}
