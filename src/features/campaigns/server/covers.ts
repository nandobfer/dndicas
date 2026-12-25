import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { safeFetch, SafeFetchError } from "@/lib/net/safe-fetch"
import { deleteFile, uploadFile, getFileObject } from "@/lib/storage/s3"
import { requireCampaignMember, requireCampaignOwner } from "./access"
import { changed } from "./realtime"

const invalid = () => new DomainError(400, "Escolha uma imagem PNG, JPEG ou WebP de até 5 MB.")
export async function cleanup(key: string) {
    try {
        await deleteFile(key)
    } catch (err) {
        logger.warn({ err, key }, "Não foi possível excluir a capa substituída")
    }
}

export async function readCover(id: string, userId: string) {
    const { campaign } = await requireCampaignMember(id, userId)
    if (!campaign.coverKey) throw new DomainError(404, "Capa indisponível.")
    const file = await getFileObject(campaign.coverKey)
    return new Response(file.body, {
        headers: {
            "Content-Type": file.contentType ?? "application/octet-stream",
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    })
}

export async function changeCover(id: string, userId: string, req?: Request) {
    await requireCampaignOwner(id, userId)
    const version = randomUUID()
    const key = req ? `campaigns/${id}/${version}` : null
    const coverUrl = key ? `/api/campaigns/${id}/cover?v=${version}` : null
    if (req && key) {
        await uploadCampaignImage(req, key)
    }
    let previous: string | null | undefined
    try {
        previous = await mongoose.connection.transaction(async (session) => {
            const campaign = await requireCampaignOwner(id, userId, session)
            const old = campaign.coverKey
            campaign.coverKey = key
            campaign.coverUrl = coverUrl
            await campaign.save({ session })
            return old
        })
    } catch (error) {
        if (key) await cleanup(key)
        throw error
    }
    if (previous) await cleanup(previous)
    await changed(id, userId, "ATUALIZAR", { coverUrl }, undefined, undefined, false)
    return { coverUrl }
}

export async function uploadCampaignImage(req: Request, key: string) {
    if (Number(req.headers.get("content-length")) > 6 * 1024 * 1024) throw invalid()
    const file = (await req.formData().catch(() => null))?.get("file")
    if (!file || typeof file === "string" || file.size > 5 * 1024 * 1024) throw invalid()
    await storeCampaignImage(key, Buffer.from(await file.arrayBuffer()), file.type)
}

async function storeCampaignImage(key: string, bytes: Buffer, contentType: string | undefined) {
    const signature = bytes.subarray(0, 12).toString("hex")
    const type = signature.startsWith("89504e470d0a1a0a")
        ? "image/png"
        : signature.startsWith("ffd8ff")
          ? "image/jpeg"
          : /^52494646.{8}57454250$/.test(signature)
            ? "image/webp"
            : null
    if (!type || type !== contentType) throw invalid()
    await uploadFile(key, bytes, type)
}

export async function copyCatalogPortrait(url: string, key: string) {
    try {
        const { bytes, contentType } = await safeFetch(url, { maxBytes: 5 * 1024 * 1024, timeoutMs: 10000 })
        await storeCampaignImage(key, bytes, contentType)
    } catch (err) {
        logger.warn({ reason: err instanceof SafeFetchError ? err.code : err instanceof Error ? err.name : "erro", status: err instanceof SafeFetchError ? err.status : undefined }, "Falha ao copiar retrato do catálogo para a campanha")
        throw new DomainError(502, "Não foi possível copiar o retrato do catálogo.", "PORTRAIT_UNAVAILABLE")
    }
}
