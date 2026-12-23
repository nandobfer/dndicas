import sharp from "sharp"
import { Types } from "mongoose"
import { getFileObject, uploadFile, deleteFile } from "@/lib/storage/s3"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { readLimited } from "@/features/ai/server/image-references"
import { Assets } from "../../models/media"
import { decodeToken } from "../token-assets"
import { asset, mutate, checkGeneratorAccess, type Actor } from "./access"
import { normalizeFraming } from "../../tokens/geometry"
import type { Selection } from "../../media/schema"
import { missing } from "../access"
const MB = 1024 * 1024
const bad = () => new DomainError(415, "Arquivo inválido. Confira o formato e o tamanho.")
export async function validate(req: Request, portrait: boolean) {
    const mime = req.headers.get("content-type")?.split(";")[0] ?? ""
    if (!portrait && (mime === "application/pdf" || mime === "text/plain")) {
        const pdf = mime === "application/pdf",
            data = req.body && (await readLimited(req.body, (pdf ? 20 : 1) * MB))
        if (!data?.length) throw bad()
        const bytes = Buffer.from(data)
        if (pdf) {
            if (!bytes.subarray(0, 8).toString().startsWith("%PDF-") || !bytes.subarray(-1024).includes("%%EOF")) throw bad()
        } else {
            try {
                if (/[\x00-\x08\x0e-\x1f]/.test(new TextDecoder("utf8", { fatal: true }).decode(data))) throw bad()
            } catch {
                throw bad()
            }
        }
        return { mime, bytes, ratio: undefined, width: undefined, height: undefined, thumb: undefined }
    }
    const image = await decodeToken(req)
    if (portrait && (image.bytes.length > 5 * MB || mime === "image/gif")) throw bad()
    const source = sharp(image.bytes),
        meta = await source.metadata()
    const thumb = await source.autoOrient().resize(360, 360, { fit: "inside", withoutEnlargement: true }).png().toBuffer()
    return { ...image, width: meta.autoOrient.width, height: meta.pageHeight ?? meta.autoOrient.height, thumb }
}
/** Um envio pendente há mais que isto foi abandonado: nenhum em andamento dura tanto. */
export const ABANDONED = 86400000
/** Cada registro falha sozinho: fica para outra vez, atrás dos que ainda não foram tentados, e não segura os demais. Devolve o que foi tentado. */
export async function cleanFiles(campaignId: string) {
    const tried: { id: string; removed: boolean }[] = []
    await Assets.updateMany({ campaignId, status: "pending", createdAt: { $lt: new Date(Date.now() - ABANDONED) } }, { status: "cleanup" })
    for (const row of await Assets.find({ campaignId, status: "cleanup" }).sort({ updatedAt: 1, _id: 1 }).limit(10)) {
        try {
            await deleteFile(row.key)
            if (row.thumbnail) await deleteFile(row.thumbnail)
            await row.deleteOne()
            tried.push({ id: String(row._id), removed: true })
        } catch (error) {
            tried.push({ id: String(row._id), removed: false })
            logger.warn({ module: "campaign-media", campaignId, assetId: String(row._id), reason: (error as Error)?.name }, "Limpeza de arquivo da biblioteca pendente.")
            // Só renova `updatedAt`, que decide a ordem da próxima limpeza.
            await Assets.updateOne({ _id: row._id, status: "cleanup" }, { status: "cleanup" }).catch(() => undefined)
        }
    }
    return tried
}
/** `staged`: fica pendente, fora da biblioteca, até quem pediu promover ou descartar. O registro e os arquivos são só desta tentativa. */
export async function store(a: Actor, req: Request, name: string, portrait: boolean, generationId?: string, staged?: { derived: unknown }) {
    const { bytes, thumb, ...meta } = await validate(req, portrait || !a.owner)
    const _id = new Types.ObjectId(),
        prefix = `campaigns/${a.campaignId}/media/${_id}`,
        key = prefix + "/original",
        thumbnail = thumb ? prefix + "/thumbnail" : undefined
    const row = await Assets.create({
        ...meta,
        _id,
        ...(staged ? { derived: staged.derived } : {}),
        key,
        thumbnail,
        name,
        portrait: portrait || !a.owner,
        campaignId: a.campaignId,
        memberId: a.memberId,
        createdBy: a.userId,
        origin: generationId ? "ai" : "upload",
        generationId,
        status: "pending",
        size: bytes.length,
    })
    try {
        await uploadFile(key, bytes, meta.mime)
        if (thumb && thumbnail) await uploadFile(thumbnail, thumb, "image/png")
        if (staged) return String(_id)
        await mutate(a, async (session) => {
            if (generationId) await checkGeneratorAccess(a.userId, session)
            if (!(await Assets.updateOne({ _id, status: "pending" }, { status: "ready" }, { session })).modifiedCount) throw missing()
        })
        return String(_id)
    } catch (e) {
        await Assets.updateOne({ _id, status: "pending" }, { status: "cleanup" })
        throw e
    } finally {
        void cleanFiles(a.campaignId).catch(() => undefined)
    }
}
export async function reference(key: string) {
    const file = await getFileObject(key),
        data = file.body && (await readLimited(file.body, 5 * MB))
    if (!data?.length || !["image/jpeg", "image/png", "image/webp"].includes(file.contentType ?? "")) throw bad()
    return { data, mediaType: file.contentType! }
}
export async function crop(a: Pick<Actor, "campaignId" | "memberId" | "owner">, choice: Selection, key: string) {
    const row = await asset(a, choice.assetId),
        { data } = await reference(row.key),
        frame = normalizeFraming(choice.framing)
    const image = sharp(await sharp(data).autoOrient().png().toBuffer()),
        { width, height } = await image.metadata()
    const size = Math.max(1, Math.round(Math.min(width, height) / frame.scale))
    const start = (length: number, offset: number) => Math.max(0, Math.min(length - size, Math.round((length - size) / 2 - offset * size)))
    const bytes = await image
        .extract({ left: start(width, frame.offsetX), top: start(height, frame.offsetY), width: size, height: size })
        .resize(1024, 1024, { withoutEnlargement: true })
        .png()
        .toBuffer()
    if (bytes.length > 5 * MB) throw bad()
    await uploadFile(key, bytes, "image/png")
}
export async function file(a: Actor, id: string, thumbnail: boolean, recheck: () => Promise<Actor>) {
    const row = await asset(a, id, null, true),
        key = thumbnail ? row.thumbnail : row.key
    if (!key) throw missing()
    const result = await getFileObject(key)
    try {
        const current = await recheck()
        if (current.userId !== a.userId || current.memberId !== a.memberId) throw missing()
        await asset(current, id, null, true)
    } catch (e) {
        await result.body?.cancel().catch(() => undefined)
        throw e
    }
    return new Response(result.body, {
        headers: {
            "Content-Type": thumbnail ? "image/png" : row.mime,
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    })
}
