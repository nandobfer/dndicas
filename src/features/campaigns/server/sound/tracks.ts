import mongoose, { Types } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { deleteFile, uploadFile } from "@/lib/storage/s3"
import { CAMPAIGN_QUOTA, CAMPAIGN_TRACKS, trackFields, type CampaignTrack, type Kind } from "../../sound/schema"
import { SoundTracks, type SoundTrackRow } from "../../models/sound"
import { missing, requireCampaignOwner } from "../access"
import { checkLimits, readAudio } from "./files"
import { ensureSound, readSound, releaseTrack } from "./state"
import { announceSound } from "./realtime"

const DAY = 86_400_000
const toTrack = (row: SoundTrackRow & { _id: Types.ObjectId }): CampaignTrack => ({
    id: String(row._id),
    title: row.title,
    kind: row.kind as Kind,
    ...(row.category ? { category: row.category } : {}),
    ...(row.scene ? { scene: row.scene } : {}),
    tags: [...row.tags],
    durationMs: row.durationMs,
    size: row.size,
    revision: row.revision,
})
export async function listTracks(campaignId: string) {
    const rows = await SoundTracks.find({ campaignId, status: "ready" }).sort({ createdAt: -1, _id: -1 }).limit(CAMPAIGN_TRACKS).lean()
    return { items: rows.map(toTrack), used: rows.reduce((total, row) => total + row.size, 0), quota: CAMPAIGN_QUOTA }
}
/** Remove do storage o que foi excluído e os envios que não terminaram. */
export async function cleanTracks(campaignId: string) {
    const abandoned = { campaignId, status: "pending", createdAt: { $lt: new Date(Date.now() - DAY) } }
    await SoundTracks.updateMany(abandoned, { status: "cleanup" })
    for (const row of await SoundTracks.find({ campaignId, status: "cleanup" }).limit(10)) {
        await deleteFile(row.key)
        await row.deleteOne()
    }
}
const clean = (campaignId: string) =>
    void cleanTracks(campaignId).catch((err: unknown) => logger.warn({ err, campaignId }, "Limpeza de áudio da campanha pendente"))

type Owner = { campaignId: string; userId: string }
export async function storeTrack({ campaignId, userId }: Owner, req: Request, operation: string, input: unknown): Promise<CampaignTrack> {
    const fields = trackFields.parse(input)
    const previous = await SoundTracks.findOne({ campaignId, operation }).lean()
    if (previous?.status === "ready") return toTrack(previous)
    if (previous) throw new DomainError(409, "Este envio não terminou. Envie o arquivo novamente.", "SOUND_OPERATION")
    const { bytes, ...audio } = await readAudio(req, fields.kind)
    const _id = new Types.ObjectId(),
        key = `campaigns/${campaignId}/sound/${_id}`
    // A reserva entra na soma antes do envio: dois envios simultâneos não passam juntos do limite.
    await SoundTracks.create({ ...fields, ...audio, _id, key, campaignId, createdBy: userId, operation, status: "pending" })
    try {
        const [total] = await SoundTracks.aggregate<{ size: number; count: number }>([
            { $match: { campaignId, status: { $in: ["pending", "ready"] } } },
            { $group: { _id: null, size: { $sum: "$size" }, count: { $sum: 1 } } },
        ])
        if (total && (total.size > CAMPAIGN_QUOTA || total.count > CAMPAIGN_TRACKS))
            throw new DomainError(
                413,
                `A biblioteca de som da campanha comporta ${CAMPAIGN_QUOTA / 1024 / 1024} MB e ${CAMPAIGN_TRACKS} faixas. Exclua alguma antes de enviar.`,
                "SOUND_QUOTA",
            )
        await uploadFile(key, bytes, audio.mime)
        return await mongoose.connection.transaction(async (session) => {
            await requireCampaignOwner(campaignId, userId, session)
            const row = await SoundTracks.findOneAndUpdate({ _id, status: "pending" }, { status: "ready" }, { session, returnDocument: "after" }).lean()
            if (!row) throw missing()
            return toTrack(row)
        })
    } catch (error) {
        await SoundTracks.updateOne({ _id, status: "pending" }, { status: "cleanup" })
        throw error
    } finally {
        clean(campaignId)
    }
}
const changedElsewhere = () => new DomainError(409, "A faixa mudou. Atualize e confira antes de continuar.", "SOUND_STALE")
async function change(
    { campaignId, userId }: Owner,
    id: string,
    revision: number,
    edit: (row: NonNullable<Awaited<ReturnType<typeof SoundTracks.findOne>>>, release: () => Promise<void>) => Promise<void> | void,
) {
    if (!mongoose.isObjectIdOrHexString(id)) throw missing()
    await ensureSound(campaignId)
    let released = false
    const track = await mongoose.connection.transaction(async (session) => {
        released = false
        await requireCampaignOwner(campaignId, userId, session)
        const row = await SoundTracks.findOne({ _id: id, campaignId, status: "ready" }).session(session)
        if (!row) throw missing()
        if (row.revision !== revision) throw changedElsewhere()
        await edit(row, async () => {
            released = await releaseTrack(campaignId, id, session)
        })
        row.revision++
        await row.save({ session })
        return toTrack(row.toObject())
    })
    if (released) void announceSound({ campaignId, view: await readSound(campaignId) })
    return track
}
export function editTrack(owner: Owner, id: string, revision: number, input: unknown) {
    const fields = trackFields.parse(input)
    return change(owner, id, revision, async (row, release) => {
        if (fields.kind !== row.kind) {
            checkLimits(fields.kind, row.size, row.durationMs)
            await release()
        }
        row.set({ ...fields, category: fields.category || undefined, scene: fields.scene || undefined })
    })
}
export async function removeTrack(owner: Owner, id: string, revision: number) {
    await change(owner, id, revision, async (row, release) => {
        await release()
        row.status = "cleanup"
    })
    clean(owner.campaignId)
}
