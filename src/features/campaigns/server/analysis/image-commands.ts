import mongoose from "mongoose"
import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { getFileObject } from "@/lib/storage/s3"
import { deployment } from "@/lib/integrations/deployment"
import { requestScene } from "../../media/schema"
import { Assets } from "../../models/media"
import { events } from "../../models/recordings"
import { analyses, items, stages, versions, type ItemImage } from "../../models/session-analysis"
import { missing, requireCampaignMember, requireCampaignOwner } from "../access"
import { actor, asset } from "../media/access"
import { availability, checkScene } from "../media/generations"
import { analysisConflict, auditAnalysis, operationKey } from "./commands"
import { imageKey, queueImage, referenceOptions } from "./images"
import { notifyAnalysis } from "./realtime"
import { visible } from "./queries"
import { wakeAnalyses } from "./worker"

/** Comandos do mestre sobre a ilustração de um destaque (DND-103) e a entrega do arquivo. */
const base = { operation: z.uuid(), item: z.uuid(), revision: z.int().positive() }
export const imageCommand = z.discriminatedUnion("kind", [
    z.strictObject({ ...base, kind: z.literal("generate"), description: requestScene.shape.description, references: requestScene.shape.references, ratio: requestScene.shape.ratio }),
    z.strictObject({ ...base, kind: z.literal("retry") }),
    z.strictObject({ ...base, kind: z.literal("library"), assetId: z.string().regex(/^[a-f0-9]{24}$/) }),
])
type ImageCommand = z.infer<typeof imageCommand>

export async function commandImage(id: string, user: string, rid: string, input: ImageCommand) {
    const campaignId = String((await requireCampaignOwner(id, user))._id)
    const key = operationKey(campaignId, input.operation)
    const kind = `analysis-image-${input.kind}`
    const replayed = await events().findOne({ _id: key })
    if (!replayed) await validate(campaignId, user, input)
    const result = await mongoose.connection.transaction(async (session) => {
        await requireCampaignOwner(campaignId, user, session)
        const previous = await events().findOne({ _id: key }, { session })
        if (previous) {
            if (previous.kind !== kind || previous.actor !== user || previous.session !== rid) throw analysisConflict()
            return { revision: previous.revision ?? 0, replay: true }
        }
        const scope = { _id: input.item, session: rid, campaignId, group: "highlight" as const }
        const item = await items().findOne(scope, { session })
        if (!item) throw missing()
        if (item.revision !== input.revision) throw analysisConflict()
        const stage = await stages().findOne({ session: rid, key: imageKey(item._id) }, { session })
        const generation = (item.image?.generation ?? 0) + 1
        const next = nextImage(input, item.image, generation, stage?.code === "dispatched")
        // Aguardando cota ainda não há pedido feito: o mestre pode trocar a descrição. Com um pedido em curso, não.
        if (input.kind !== "library" && stage?.state === "pending" && stage.code !== "quota") throw new DomainError(409, "Aguarde a imagem em andamento.")
        if (input.kind === "retry" && stage?.state !== "failed") throw new DomainError(409, "Não há ilustração com falha para tentar de novo.")
        if (item.status === "rejected") throw new DomainError(409, "Reabra o destaque antes de ilustrar.")
        const revision = item.revision + 1
        await items().updateOne(scope, { $set: { image: next, revision, updatedAt: Date.now() } }, { session })
        if (input.kind === "library") await stages().deleteOne({ session: rid, key: imageKey(item._id) }, { session })
        else await queueImage(rid, item._id, next.generation, session)
        await events().insertOne({ _id: key, actor: user, session: rid, campaignId, kind, revision, at: Date.now() }, { session })
        return { revision, replay: false }
    })
    if (!result.replay) {
        await auditAnalysis(user, campaignId, { recording: rid, kind, item: input.item })
        await notifyAnalysis({ _id: rid, campaignId, createdBy: user })
        if (input.kind !== "library") wakeAnalyses()
    }
    return { revision: result.revision }
}

/** Fora da transação: só lê, e a fila confere tudo de novo antes de enviar ao provedor. */
async function validate(campaignId: string, user: string, input: ImageCommand) {
    if (input.kind === "retry") return
    const a = await actor(campaignId, user, null, true)
    if (input.kind === "library") {
        if (!(await asset(a, input.assetId)).mime.startsWith("image/")) throw new DomainError(400, "Escolha uma imagem da biblioteca.")
        return
    }
    const config = await availability(a)
    if (!config.available) throw new DomainError(409, "Gerador indisponível. Escolha uma imagem da biblioteca.")
    if (!config.ratios.includes(input.ratio)) throw new DomainError(409, "Selecione uma proporção disponível no modelo atual.")
    if (input.references.length && !config.references) throw new DomainError(409, "O modelo atual não aceita referências. Remova-as e tente de novo.")
    await checkScene(a, { kind: "scene", description: input.description, references: input.references, ratio: input.ratio })
}

/** A imagem anterior continua em uso até a nova ficar pronta. */
function nextImage(input: ImageCommand, image: ItemImage | undefined, generation: number, dispatched: boolean): ItemImage {
    if (input.kind === "generate") return { ...image, generation, description: input.description, references: input.references, ratio: input.ratio }
    if (input.kind === "library") return { description: image?.description ?? "", references: image?.references ?? [], ratio: image?.ratio ?? "16:9", generation, assetId: input.assetId }
    if (!image) throw analysisConflict()
    // O que nem chegou ao provedor continua no mesmo job; o que chegou pede outra geração.
    return dispatched ? { ...image, generation } : image
}

export async function readReferences(id: string, user: string, rid: string) {
    const campaignId = String((await requireCampaignOwner(id, user))._id)
    if (!(await analyses().findOne({ _id: rid, campaignId }))) throw missing()
    return referenceOptions(campaignId, rid)
}

type Reader = { campaignId: string; memberId: string; owner: boolean }
/** O mestre abre a do rascunho e a de qualquer versão do histórico; os demais, só a do destaque no ar que eles podem ver. */
async function imageOf(id: string, user: string, rid: string, itemId: string, assetId: string) {
    const { campaign, member } = await requireCampaignMember(id, user)
    const viewer: Reader = { campaignId: String(campaign._id), memberId: String(member._id), owner: campaign.ownerId === user && member.role === "owner" }
    const analysis = await analyses().findOne({ _id: rid, campaignId: viewer.campaignId, instance: deployment("livekit").instance })
    if (!analysis || !mongoose.isObjectIdOrHexString(assetId)) throw missing()
    const draft = viewer.owner && (await items().findOne({ _id: itemId, session: rid, "image.assetId": assetId }))
    if (!draft) {
        const past = viewer.owner && (await versions().findOne({ session: rid, items: { $elemMatch: { _id: itemId, "image.assetId": assetId } } }))
        const version = !past && analysis.published ? await versions().findOne({ session: rid, version: analysis.published }) : null
        if (!past && !version?.items.some((item) => item._id === itemId && item.image?.assetId === assetId && visible(viewer, item))) throw missing()
    }
    const row = await Assets.findOne({ _id: assetId, campaignId: viewer.campaignId, status: "ready" }).lean()
    if (!row) throw missing()
    return row
}

export async function analysisImage(id: string, user: () => Promise<string>, rid: string, itemId: string, assetId: string, thumbnail: boolean) {
    const row = await imageOf(id, await user(), rid, itemId, assetId)
    const key = thumbnail ? row.thumbnail : row.key
    if (!key) throw missing()
    const object = await getFileObject(key)
    try {
        // Acesso perdido enquanto o arquivo abria: nada sai.
        await imageOf(id, await user(), rid, itemId, assetId)
    } catch (error) {
        await object.body?.cancel().catch(() => undefined)
        throw error
    }
    return new Response(object.body, {
        headers: { "Content-Type": thumbnail ? "image/png" : row.mime, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" },
    })
}
