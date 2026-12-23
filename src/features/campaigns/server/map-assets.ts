import sharp from "sharp"
import { Types } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { uploadFile, deleteFile, getFileObject } from "@/lib/storage/s3"
import { MapAssets, type Asset } from "../models/maps"
import { maxBytes } from "../maps/schema"
export const UPLOAD_SECONDS = 3600
const large = () => new DomainError(413, "O limite é 32 MiB, 8.192 px por lado e 32 megapixels.")
const invalid = () => new DomainError(415, "Escolha uma imagem estática válida em PNG, JPEG ou WebP.")
export const unavailable = () => new DomainError(502, "Armazenamento indisponível. Tente novamente.")
export async function readAsset(key: string) {
    try {
        const { body } = await getFileObject(key)
        if (!body) throw unavailable()
        return body
    } catch {
        throw unavailable()
    }
}
export async function decodeMap(req: Request) {
    if (Number(req.headers.get("content-length")) > maxBytes) throw large()
    const reader = req.body?.getReader()
    if (!reader) throw invalid()
    const chunks: Uint8Array[] = []
    let size = 0
    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.length
        if (size > maxBytes) {
            await reader.cancel()
            throw large()
        }
        chunks.push(value)
    }
    const bytes = Buffer.concat(chunks),
        mimeType = req.headers.get("content-type")
    const sig = bytes.subarray(0, 12).toString("hex")
    if (
        !mimeType ||
        !(
            (mimeType === "image/png" && sig.startsWith("89504e470d0a1a0a")) ||
            (mimeType === "image/jpeg" && sig.startsWith("ffd8ff")) ||
            (mimeType === "image/webp" && /^52494646.{8}57454250$/.test(sig))
        )
    )
        throw invalid()
    if (mimeType === "image/png") {
        for (let i = 8; i + 8 < size; i += 12 + bytes.readUInt32BE(i)) {
            if (bytes.toString("ascii", i + 4, i + 8) === "acTL") throw invalid()
        }
    }
    try {
        const meta = await sharp(bytes, { limitInputPixels: false }).metadata()
        const { width, height } = meta.autoOrient
        if (width > 8192 || height > 8192 || width * height > 32000000) throw large()
        if ((meta.pages ?? 1) !== 1 || mimeType !== `image/${meta.format}`) throw invalid()
        const thumbnail = await sharp(bytes, { failOn: "warning" })
            .autoOrient()
            .resize(512, 384, { fit: "inside", withoutEnlargement: true })
            .webp()
            .toBuffer()
        return { bytes, thumbnail, info: { width, height, mimeType, size } }
    } catch (e) {
        if (e instanceof DomainError) throw e
        throw invalid()
    }
}
// A mudança condicional disputa a mesma escrita que confirma a versão. Nunca apaga um arquivo confirmado.
export async function discardAsset(id: string) {
    try {
        const row = await MapAssets.findOneAndUpdate(
            { _id: id, $or: [{ state: "pending" }, { state: "cleanup", updatedAt: { $lt: new Date(Date.now() - 600000) } }] },
            { state: "cleanup" },
        )
        if (!row) return
        const { video } = row
        await Promise.all([row.storageKey, row.thumbnailKey, ...(video ? [video.key, video.upload] : [])].map(deleteFile))
        // O endereço de envio ainda aceita um arquivo atrasado: o registro fica para a próxima limpeza até ele vencer.
        if (video && Date.now() - row.createdAt.getTime() < UPLOAD_SECONDS * 1000) return
        await row.deleteOne()
    } catch {
        logger.warn({ assetId: id }, "Limpeza de imagem de mapa pendente")
    }
}
export async function sweepAssets(campaignId: string) {
    const stale = await MapAssets.find({
        campaignId,
        state: { $in: ["pending", "cleanup"] },
        createdAt: { $lt: new Date(Date.now() - 86400000) },
    }).limit(5)
    for (const row of stale) await discardAsset(String(row._id))
}
/** `fixed`: identidade que a retomada repete; o mesmo pedido grava sempre no mesmo arquivo e nunca cria outro. */
export async function stageAsset(req: Request, campaignId: string, createdBy: string, operation: string, fixed?: { _id: Types.ObjectId } & Pick<Asset, "origin">) {
    if (fixed) {
        const ready = await MapAssets.findOne({ _id: fixed._id, campaignId, state: "ready" })
        if (ready) return ready
    }
    const { bytes, thumbnail, info } = await decodeMap(req)
    await sweepAssets(campaignId)
    const _id = fixed?._id ?? new Types.ObjectId(),
        prefix = `campaigns/${campaignId}/maps/${_id}`
    const data = {
        ...info,
        campaignId,
        createdBy,
        operation,
        state: "pending" as const,
        storageKey: `${prefix}/original`,
        thumbnailKey: `${prefix}/thumbnail`,
        ...(fixed?.origin ? { origin: fixed.origin } : {}),
    }
    const row = fixed
        ? (await MapAssets.findOneAndUpdate({ _id, state: { $ne: "ready" } }, { $set: data }, { upsert: true, returnDocument: "after" }))!
        : await MapAssets.create({ _id, ...data })
    try {
        await uploadFile(row.storageKey, bytes, info.mimeType)
        await uploadFile(row.thumbnailKey, thumbnail, "image/webp")
        return row
    } catch {
        await discardAsset(String(_id))
        logger.warn({ campaignId }, "Falha ao enviar mapa")
        throw unavailable()
    }
}
