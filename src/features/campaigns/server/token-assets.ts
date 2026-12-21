import sharp from "sharp"
import mongoose, { Types } from "mongoose"
import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { uploadFile, deleteFile } from "@/lib/storage/s3"
import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { TokenAssets, TokenOps, Tokens } from "../models/tokens"
import { requireCampaignOwner } from "./access"
import { privateHeaders } from "./table"
const large = () => new DomainError(413, "Limite: 10 MiB, 4096 px por lado, 300 quadros e 64 megapixels acumulados.")
const bad = () => new DomainError(415, "Envie um PNG, JPEG, WebP ou GIF válido.")
export async function decodeToken(req: Request) {
    const reader = req.body?.getReader(),
        limit = 10 * 1024 * 1024
    if (!reader) throw bad()
    const chunks: Uint8Array[] = []
    let n = 0
    while (true) {
        const { value, done } = await reader.read()
        if (done) break
        n += value.length
        if (n > limit) {
            await reader.cancel()
            throw large()
        }
        chunks.push(value)
    }
    const bytes = Buffer.concat(chunks),
        mime = req.headers.get("content-type")
    const signature = bytes.subarray(0, 12).toString("hex")
    if (!(
        (mime === "image/png" && signature.startsWith("89504e470d0a1a0a")) ||
        (mime === "image/jpeg" && signature.startsWith("ffd8ff")) ||
        (mime === "image/webp" && /^52494646.{8}57454250$/.test(signature)) ||
        (mime === "image/gif" && /^47494638(37|39)61/.test(signature))
    ))
        throw bad()
    try {
        const image = sharp(bytes, { animated: true, failOn: "warning", limitInputPixels: 64000000 }),
            meta = await image.metadata()
        const w = meta.autoOrient.width,
            h = meta.pageHeight ?? meta.autoOrient.height,
            pages = meta.pages ?? 1
        if (
            !["gif", "webp", "jpeg", "png"].includes(meta.format) ||
            mime !== "image/" + meta.format ||
            (pages > 1 && meta.format !== "gif")
        )
            throw bad()
        if (w > 4096 || h > 4096 || pages > 300 || w * h * pages > 64000000) throw large()
        await image.resize({ width: 16, withoutEnlargement: true }).raw().toBuffer()
        return { bytes, mime, ratio: h / w }
    } catch (e) {
        if (e instanceof DomainError) throw e
        throw bad()
    }
}
async function discard(id: string) {
    try {
        const asset = await TokenAssets.findOneAndUpdate({ _id: id, state: { $ne: "ready" } }, { state: "cleanup" })
        if (asset) {
            await deleteFile(asset.key)
            await asset.deleteOne()
        }
        return true
    } catch {
        logger.warn({ id }, "Limpeza de token pendente")
        return false
    }
}
// A disputa com uma nova referência é serializada pelo mesmo documento da campanha.
export async function collectOrphans(campaignId: string, userId: string) {
    const cutoff = new Date(Date.now() - 86400000)
    let ok = true
    const candidates = await TokenAssets.find({ campaignId, mediaId:{$exists:false}, updatedAt: { $lt: cutoff } })
        .sort({ updatedAt: 1 })
        .limit(5)
    for (const candidate of candidates) {
        const id = String(candidate._id)
        if (candidate.state === "ready") {
            const orphan = await mongoose.connection.transaction(async (session) => {
                const campaign = await requireCampaignOwner(campaignId, userId, session)
                const linked = await Tokens.exists({
                    campaignId,
                    $or: [{ "live.assetId": id }, { "draft.assetId": id }, { "base.assetId": id }],
                }).session(session)
                const reversible =
                    linked ||
                    (await Changes.exists({ campaignId, $or: [{ "token.before.assetId": id }, { "token.after.assetId": id }] }).session(
                        session,
                    )) ||
                    (await TokenOps.exists({
                        campaignId,
                        state: { $in: ["undo", "redo"] },
                        $or: [{ "changes.before.assetId": id }, { "changes.after.assetId": id }],
                    }).session(session))
                if (!reversible) {
                    campaign.revision++
                    await campaign.save({ session, timestamps: false })
                }
                await TokenAssets.updateOne({ _id: id, state: "ready" }, { $set: { state: reversible ? "ready" : "cleanup" } }, { session })
                return !reversible
            })
            if (!orphan) continue
        }
        if (!(await discard(id))) ok = false
    }
    return ok
}
export const uploadToken = withRoute<{ id: string }>(async ({ req, params }) => {
    const { id: userId } = await requirePermissionActor("campaigns.play"),
        campaignId = String((await requireCampaignOwner(params.id, userId))._id)
    const operation = z.uuid().safeParse(req.headers.get("X-Operation")).data
    if (!operation) throw new DomainError(400, "Operação inválida.")
    const old = await TokenAssets.findOne({ campaignId, operation })
    if (old) {
        if (old.state !== "ready") throw new DomainError(409, "Envio em andamento.")
        return ok({ id: String(old._id) })
    }
    const { bytes, mime, ratio } = await decodeToken(req),
        id = String(new Types.ObjectId()),
        key = `campaigns/${campaignId}/tokens/${id}`
    const cleaned = await collectOrphans(campaignId, userId).catch(() => {
        logger.warn({ campaignId }, "Falha ao limpar imagens antigas")
        return false
    })
    await TokenAssets.create({ _id: id, campaignId, key, mime, ratio, operation, state: "pending" })
    try {
        await uploadFile(key, bytes, mime)
        await requireCampaignOwner(campaignId, userId)
        if (!(await TokenAssets.updateOne({ _id: id, state: "pending" }, { state: "ready" })).modifiedCount) throw bad()
    } catch (e) {
        await discard(id)
        if (e instanceof DomainError) throw e
        throw new DomainError(502, "Falha no envio. Tente novamente.")
    }
    await recordAudit({ userId, entidade: "ImagemToken", entidadeId: id, acao: "CRIAR", depois: { campaignId } })
    return ok({ id, cleaned }, { headers: privateHeaders, status: 201 })
})
import { Changes } from "../models/table-operations"
