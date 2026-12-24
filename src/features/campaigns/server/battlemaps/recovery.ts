import mongoose from "mongoose"
import { randomUUID } from "node:crypto"
import { logger } from "@/lib/logger"
import { headFile } from "@/lib/storage/s3"
import type { Stage } from "../../battlemaps/schema"
import { isAbandoned } from "../../battlemaps/stages"
import { Versions } from "../../models/battlemaps"
import { MapAssets } from "../../models/maps"
import { Jobs } from "../../models/media"
import type { Actor } from "../media/access"
import { schedule } from "../media/generations"
import { interruption } from "./failures"
import { finish, withArt, type Row } from "./jobs"
import { here, isLocal, LEASE } from "./lease"
import { measureRecovery } from "./metrics"
import { notifyBattlemaps } from "./realtime"

/**
 * Retomada das etapas do Battlemaps (DND-158), na subida do servidor, na leitura da tela e na rotina de 1 minuto. O estado e a posse
 * ficam no banco: rodar de novo, ou em dois lugares ao mesmo tempo, não envia nem encerra nada duas vezes.
 */
const REQUEUES = 3
const LIVE = { battlemap: { $exists: true }, status: { $in: ["queued", "running"] } }

/** Quem cuidava caiu: a posse venceu ou, nas etapas anteriores a ela, o prazo inteiro passou. */
function isOrphan(row: Row) {
    if (isLocal(String(row._id))) return false
    return row.until ? row.until.getTime() <= Date.now() : !!row.startedAt && isAbandoned(row.request as Stage, row.startedAt)
}
/** A arte que o processo guardou antes de cair, só se os dois arquivos chegaram inteiros. */
async function savedArt(row: Row) {
    const asset = await MapAssets.findOne({ campaignId: row.campaignId, operation: String(row._id), state: "pending" }).sort({ createdAt: -1 })
    if (!asset) return null
    try {
        await Promise.all([headFile(asset.storageKey), headFile(asset.thumbnailKey)])
        return String(asset._id)
    } catch {
        return null
    }
}
async function reconciled(row: Row) {
    if (row.request !== "image") return false
    const art = await savedArt(row)
    if (!art) return false
    const { campaignId, createdBy: owner, battlemap: id } = row
    const prior = await Versions.findOne({ campaignId, owner, id: id! }).sort({ revision: -1 })
    // Sem acesso ou com o arquivo em limpeza, a etapa se encerra como interrompida logo abaixo.
    return !!prior && finish(row, { result: withArt(prior.data.current, art) }).catch(() => false)
}
async function settle(row: Row) {
    const stage = row.request as Stage,
        sent = !!row.dispatched
    if (row.status === "queued") return schedule(row)
    if (!isOrphan(row)) return
    if (!sent && row.until && (row.requeues ?? 0) < REQUEUES) {
        const back = await Jobs.findOneAndUpdate(
            { _id: row._id, status: "running", claim: row.claim, until: row.until, dispatched: { $ne: true } },
            { $set: { status: "queued" }, $unset: { claim: 1, until: 1, startedAt: 1 }, $inc: { requeues: 1 } },
            { returnDocument: "after" },
        )
        if (!back) return
        measureRecovery(stage, "resumed", sent, row.startedAt)
        schedule(back)
        await notifyBattlemaps(row.campaignId, row.createdBy)
        return
    }
    // Assumir a posse vencida antes de encerrar: se quem cuidava voltou a renovar agora, o trabalho segue com ele.
    if (row.until) {
        const taken = await Jobs.findOneAndUpdate({ _id: row._id, status: "running", claim: row.claim, until: row.until }, { claim: randomUUID(), until: new Date(Date.now() + LEASE) }, { returnDocument: "after" })
        if (!taken) return
        row = taken
    }
    if (sent && (await reconciled(row))) return measureRecovery(stage, "reconciled", sent, row.startedAt)
    if (await finish(row, { code: "interrupted", reason: interruption(sent) })) measureRecovery(stage, "interrupted", sent, row.startedAt)
}
async function settleAll(rows: Row[]) {
    for (const row of rows)
        await settle(row).catch((error: unknown) => logger.warn({ module: "campaign-battlemap", reason: (error as Error)?.name }, "Não foi possível recuperar uma etapa do Battlemaps agora."))
}

/** Leitura da tela: só os trabalhos deste mestre, de qualquer implantação. */
export async function recover(a: Actor, id?: string) {
    await settleAll(await Jobs.find({ ...LIVE, campaignId: a.campaignId, createdBy: a.userId, memberId: a.memberId, ...(id ? { _id: id } : {}) }).limit(50))
}

let timer: ReturnType<typeof setTimeout> | undefined
/**
 * Todas as campanhas desta implantação: o que é de outra pertence a ela. Uma posse que ainda vale pode ser do processo que acabou de cair,
 * então a próxima passada fica marcada para quando ela vencer.
 */
export async function recoverBattlemaps(): Promise<number> {
    if (mongoose.connection.readyState !== 1) return 0
    const instance = here()
    const own = instance ? [{ instance }] : []
    const rows = await Jobs.find({ ...LIVE, $or: [...own, { status: "running", until: { $exists: false } }] }).limit(200)
    const pending = rows.filter((row) => row.status === "queued" || isOrphan(row))
    await settleAll(pending)
    const next = Math.min(...rows.flatMap((row) => (row.until && row.status === "running" && !pending.includes(row) && !isLocal(String(row._id)) ? [row.until.getTime()] : [])))
    clearTimeout(timer)
    if (Number.isFinite(next)) {
        timer = setTimeout(() => void recoverBattlemaps().catch(() => {}), Math.max(1000, next - Date.now() + 500))
        timer.unref?.()
    }
    return pending.length
}
