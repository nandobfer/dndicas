import type { ClientSession } from "mongoose"
import { deployment } from "@/lib/integrations/deployment"
import { plays } from "../../models/plays"
import { sessions } from "../../models/recordings"
import { PLAY_LIMITS as L } from "../../play/constants"
import type { PlayRecordingDto } from "../../play/dto"
import { missing } from "../access"

/** Vínculo entre partida e gravação (DND-131). Fica só na partida: a gravação pode ser compartilhada com o grupo e nada diz sobre ela. */
const scopeOf = (campaignId: string) => ({ instance: deployment("livekit").instance, campaignId })

/** A gravação que está correndo agora, para a partida que começa. */
export async function openRecording(campaignId: string, session: ClientSession): Promise<string[]> {
    const row = await sessions().findOne({ ...scopeOf(campaignId), open: true, status: { $ne: "finalizing" } }, { session, projection: { _id: 1 } })
    return row ? [row._id] : []
}
/** A gravação que começa entra na partida aberta, na mesma transação. Sem partida, nada acontece. */
export async function linkToOpenPlay(campaignId: string, recordingId: string, session: ClientSession): Promise<boolean> {
    const { matchedCount } = await plays().updateOne({ campaignId, status: "open", [`recordings.${L.recordings - 1}`]: { $exists: false } }, { $addToSet: { recordings: recordingId }, $inc: { revision: 1 } }, { session })
    return matchedCount > 0
}
export async function requireRecording(campaignId: string, recordingId: string, session: ClientSession) {
    if (!(await sessions().findOne({ ...scopeOf(campaignId), _id: recordingId }, { session, projection: { _id: 1 } }))) throw missing()
}

export async function recordingsOf(campaignId: string, linked: readonly string[]): Promise<{ recordings: PlayRecordingDto[]; linkable: PlayRecordingDto[] }> {
    const projection = { startedAt: 1, endedAt: 1, status: 1 }
    const dto = ({ _id: id, startedAt, endedAt, status }: PlayRecordingDto & { _id: string }): PlayRecordingDto => ({ id, startedAt, endedAt, status })
    const read = (filter: object, limit: number) => sessions().find({ ...scopeOf(campaignId), ...filter }, { projection }).sort({ startedAt: -1 }).limit(limit).toArray()
    const [own, others] = await Promise.all([read({ _id: { $in: [...linked] } }, L.recordings), read({ _id: { $nin: [...linked] } }, L.linkable)])
    return { recordings: (own as never[]).map(dto).reverse(), linkable: (others as never[]).map(dto) }
}
