import type { ConflictDoc, MarkDoc, MaterialDoc, PartDoc, VersionDoc } from "../../../models/materials"
import type { Assets } from "../../../models/media"
import type { SoundTracks } from "../../../models/sound"
import { keptIn, without, type CleanContext, type DocOf } from "./common"

/** Materiais, imagens e sons: o arquivo e a leitura já paga vão; envio pela metade, compartilhamento e geração ficam. */

/** Leitura parada num ponto que o destino entende. As outras ainda dependem de um trabalhador ou de um arquivo que não chegou. */
const SETTLED: readonly VersionDoc["state"][] = ["waiting", "ready", "partial"]
export const versionGoes = (doc: Pick<VersionDoc, "state" | "material">) => Boolean(doc.material) && SETTLED.includes(doc.state)

export function cleanMaterial(doc: MaterialDoc, ctx: CleanContext): MaterialDoc {
    const { similar, dismissed, movedTo, ...rest } = doc
    return {
        ...rest,
        createdBy: ctx.ownerId,
        ...(similar && ctx.has(similar) ? { similar } : {}),
        ...(dismissed ? { dismissed: keptIn(dismissed, ctx) } : {}),
        ...(movedTo && ctx.has(movedTo.materialId) ? { movedTo } : {}),
        createdAt: ctx.now,
        updatedAt: ctx.now,
    }
}

export function cleanMaterialVersion(doc: VersionDoc, ctx: CleanContext): VersionDoc | null {
    if (!versionGoes(doc) || !ctx.has(doc.material)) return null
    // `source` e `address` são do recebimento na origem; o endereço pode ter parâmetros privados.
    return { ...without(doc, "claim", "until", "metered", "url", "address", "source", "replace"), createdBy: ctx.ownerId, instance: ctx.instance, attempts: 0, next: 0, createdAt: ctx.now, updatedAt: ctx.now }
}

export function cleanMaterialPart(doc: PartDoc, ctx: CleanContext): PartDoc | null {
    if (!ctx.has(doc.version)) return null
    return { ...doc, attempts: 0, next: 0, updatedAt: ctx.now }
}

export const cleanMaterialMark = (doc: MarkDoc, ctx: CleanContext): MarkDoc | null => (ctx.has(doc.version) ? doc : null)

export function cleanConflict(doc: ConflictDoc, ctx: CleanContext): ConflictDoc | null {
    const sides = [doc.a, doc.b]
    return sides.every((side) => ctx.has(side.material) && ctx.has(side.version)) ? { ...doc, revision: 1, createdAt: ctx.now, updatedAt: ctx.now } : null
}

export type MediaRow = DocOf<typeof Assets> & { _id: unknown }
/** A imagem passa a ser do mestre no destino, sem o pedido que a gerou nem a página de onde foi recortada. */
export function cleanMedia(doc: MediaRow, ctx: CleanContext): MediaRow | null {
    if (doc.status !== "ready") return null
    return { ...without(doc, "generationId", "derived"), createdBy: ctx.ownerId, memberId: ctx.masterId, revision: 1 }
}

export type TrackRow = DocOf<typeof SoundTracks> & { _id: unknown }
export function cleanTrack(doc: TrackRow, ctx: CleanContext): TrackRow | null {
    if (doc.status !== "ready") return null
    return { ...without(doc, "usedAt"), createdBy: ctx.ownerId, operation: `copy:${String(doc._id)}`, revision: 1 }
}
