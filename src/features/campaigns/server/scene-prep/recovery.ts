import mongoose from "mongoose"
import { logger } from "@/lib/logger"
import { MapAssets } from "../../models/maps"
import { Assets } from "../../models/media"
import { scenePreps } from "../../models/scene-prep"
import { instance } from "../materials/uploads"
import { free } from "../structure/job"
import { wakePlaces } from "./wake"

const waiting = (now: number) => ({ "tasks.0": { $exists: true }, ...free(now) })

/** Retomada (DND-136), na subida do servidor, na leitura da tela e na rotina de 1 minuto: a fila e a posse estão no banco. */
export async function recoverPlaces(): Promise<number> {
    if (mongoose.connection.readyState !== 1) return 0
    const resumed = await scenePreps().countDocuments({ instance: instance(), ...waiting(Date.now()) })
    // Sem esperar: um lote pode levar muitos minutos.
    void import("./worker").then(({ sweepPlaces }) => sweepPlaces()).catch(() => undefined)
    return resumed
}

/** Mapas por passada. As ambientações têm o lote de `cleanFiles`, por campanha. */
const BATCH = 20
/**
 * Rotina de 1 minuto: apaga o que uma queda ou uma parada deixou pendente há mais de um dia, sem depender de outro envio na campanha.
 * Envios em andamento são mais novos que isso, e uma imagem promovida já não está pendente.
 *
 * `failed` é o que foi tentado agora e não saiu; `waiting`, o que não foi tentado: fora do lote ou no prazo da nova tentativa.
 * `unconfirmed`: a exclusão deu erro e a consulta que diria se ela valeu também.
 * `uncounted`: a contagem do que resta falhou. Não muda o resultado das exclusões.
 */
export async function cleanPlaces(): Promise<{ removed: number; failed: number; waiting: number; unconfirmed: number; uncounted: boolean }> {
    const result = { removed: 0, failed: 0, waiting: 0, unconfirmed: 0, uncounted: false }
    if (mongoose.connection.readyState !== 1) return result
    const [{ ABANDONED, cleanFiles }, { discardAsset }] = await Promise.all([import("../media/files"), import("../map-assets")])
    const lost = (error: unknown) => logger.warn({ module: "campaign-scene-prep", reason: (error as Error)?.name }, "Apuração da limpeza de envios abandonados.")
    const countWaiting = async (query: () => PromiseLike<number>) => {
        try {
            result.waiting += await query()
        } catch (error) {
            lost(error)
            result.uncounted = true
        }
    }
    // O erro pode vir depois de a exclusão valer no banco: falha é só o registro que ainda está na fila. `queued` diz isso de cada um que existe.
    const settle = async (tried: number, queued: () => Promise<boolean[]>, ours = true) => {
        if (!tried) return
        try {
            const rows = await queued()
            result.failed += rows.filter(Boolean).length
            if (ours) result.removed += tried - rows.length
        } catch (error) {
            lost(error)
            result.unconfirmed += tried
        }
    }
    const old = { createdAt: { $lt: new Date(Date.now() - ABANDONED) } }
    // "cleanup" é uma limpeza que começou e não terminou: pode ser refeita já.
    const images = { "derived.operation": { $exists: true }, $or: [{ status: "pending", ...old }, { status: "cleanup" }] }
    for (const campaignId of await Assets.distinct("campaignId", images)) {
        const mine = new Set((await Assets.find({ ...images, campaignId }).select("_id").lean()).map((row) => String(row._id)))
        const queued = (ids: string[]) => async () => (await Assets.find({ _id: { $in: ids } }).select("status").lean()).map((row) => row.status !== "ready")
        try {
            const failed: string[] = []
            // O lote é de toda a biblioteca da campanha: aqui só contam os envios da preparação.
            for (const { id, removed } of await cleanFiles(campaignId)) {
                if (!mine.delete(id)) continue
                if (removed) result.removed++
                else failed.push(id)
            }
            await settle(failed.length, queued(failed))
            // Outra limpeza da campanha pode ter apagado algum depois da leitura acima: só conta o que ainda está na fila.
            await countWaiting(() => Assets.countDocuments({ ...images, _id: { $in: [...mine] } }))
        } catch (error) {
            logger.warn({ module: "campaign-scene-prep", campaignId, reason: (error as Error)?.name }, "Limpeza de ambientação abandonada.")
            // Nada foi tentado aqui: o que já saiu foi obra de outra limpeza.
            await settle(mine.size, queued([...mine]), false)
        }
    }
    const maps = { "origin.source": { $exists: true } }
    const due = await MapAssets.find({ ...maps, $or: [{ state: "pending", ...old }, { state: "cleanup", updatedAt: { $lt: new Date(Date.now() - 600000) } }] }).select("_id").sort({ updatedAt: 1, _id: 1 }).limit(BATCH).lean()
    const failed: unknown[] = []
    for (const { _id } of due) {
        const removed = await discardAsset(String(_id))
        if (removed) result.removed++
        else if (removed === false) failed.push(_id)
    }
    await settle(failed.length, async () => (await MapAssets.find({ _id: { $in: failed } }).select("state").lean()).map((row) => row.state !== "ready"))
    await countWaiting(() => MapAssets.countDocuments({ ...maps, _id: { $nin: failed }, $or: [{ state: "pending", ...old }, { state: "cleanup" }] }))
    return result
}

const checked = new Map<string, number>()
/** Leitura da tela: acorda a fila da campanha, no máximo a cada 15 s. */
export async function resumePlaces(campaignId: string) {
    const now = Date.now()
    if (now - (checked.get(campaignId) ?? 0) < 15000) return
    checked.set(campaignId, now)
    if (await scenePreps().findOne({ campaignId, ...waiting(now) }, { projection: { _id: 1 } })) wakePlaces()
}
