import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import type { AtlasPoint, AtlasVisibility } from "../../atlas/schema"
import { insideImage } from "../../atlas/geometry"
import { MemberModel } from "../../models"
import { Atlases, AtlasNodes, type AtlasNodeDoc } from "../../models/atlas"
import { JournalEntries } from "../../models/journal"
import { ownerTransaction } from "../journal/entries"
import type { JournalViewer } from "../journal/visibility"
import { watchAtlas } from "./realtime"
import { placeMissing, versionImages } from "./view"

/** O que os comandos do atlas têm em comum (DND-140). */

export const atlasConflict = () => new DomainError(409, "O atlas mudou em outra janela. Confira e tente de novo.", "REVISION_CONFLICT")
export const badReference = (message: string) => new DomainError(400, message, "INVALID_REFERENCE")
export const limited = (message: string) => new DomainError(409, message, "ATLAS_LIMIT")

/** Resultado de uma escrita. `changed: false`: a operação já tinha sido feita. */
export interface Written {
    id: string
    revision: number
    changed: boolean
}
/** Depois do commit, `announce` avisa quem viu o atlas mudar. */
export type Announced = { announce: () => Promise<void> }
export const same = (row: { _id: unknown; revision: number }): Written => ({ id: String(row._id), revision: row.revision, changed: false })

/**
 * Toda escrita do atlas disputa o documento da campanha: a hierarquia, os limites e a imagem que cada uma leu continuam valendo quando
 * ela termina.
 */
export async function lockAtlas(campaignId: string, session: ClientSession) {
    const { matchedCount } = await Atlases.updateOne({ campaignId }, { $inc: { revision: 1 } }, { session })
    if (!matchedCount) await Atlases.create([{ campaignId, revision: 1 }], { session })
}

/** Transação do mestre sobre o atlas. */
export async function atlasTransaction<T extends object>(campaignId: string, userId: string, fn: (viewer: JournalViewer, session: ClientSession) => Promise<T>): Promise<T & Announced> {
    await dbConnect()
    const announce = await watchAtlas(campaignId, userId)
    const result = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        await lockAtlas(viewer.campaignId, session)
        return fn(viewer, session)
    }).catch((error: { code?: number }) => {
        // Dois primeiros lugares criados ao mesmo tempo.
        if (error.code === 11000) throw atlasConflict()
        throw error
    })
    return { ...result, announce }
}

export async function requireNode(campaignId: string, id: string, session: ClientSession) {
    const node = await AtlasNodes.findOne({ campaignId, _id: id }).session(session).lean<AtlasNodeDoc>()
    if (!node) throw placeMissing()
    return node
}

export async function requireEntries(campaignId: string, ids: readonly string[], session: ClientSession, kind?: "location") {
    const unique = [...new Set(ids)]
    if (unique.length && (await JournalEntries.countDocuments({ campaignId, deletedAt: null, _id: { $in: unique }, ...(kind ? { kind } : {}) }).session(session)) !== unique.length)
        throw badReference(kind ? "Escolha um local que esteja no diário desta campanha." : "Este registro não está mais no diário.")
}

export async function checkVisibility(campaignId: string, visibility: AtlasVisibility, session: ClientSession): Promise<AtlasVisibility> {
    if (visibility.mode !== "members") return { mode: visibility.mode, memberIds: [] }
    const memberIds = [...new Set(visibility.memberIds)]
    if ((await MemberModel.countDocuments({ campaignId, status: "joined", role: "player", _id: { $in: memberIds } }).session(session)) !== memberIds.length) throw badReference("Um destinatário não participa mais da campanha.")
    return { mode: "members", memberIds }
}

/** As medidas da imagem em que os itens do lugar são desenhados. */
export async function requireImage(node: Pick<AtlasNodeDoc, "campaignId" | "masterVersionId">, session: ClientSession) {
    const image = node.masterVersionId ? (await versionImages(node.campaignId, [node.masterVersionId], session)).get(node.masterVersionId) : undefined
    if (!image) throw badReference("Escolha a imagem deste lugar antes de marcar algo nela.")
    return { width: image.asset.width, height: image.asset.height }
}
export async function requireInside(node: Pick<AtlasNodeDoc, "campaignId" | "masterVersionId">, points: readonly AtlasPoint[], session: ClientSession) {
    if (!insideImage(points, await requireImage(node, session))) throw new DomainError(400, "O desenho saiu da imagem.", "OUT_OF_MAP")
}
