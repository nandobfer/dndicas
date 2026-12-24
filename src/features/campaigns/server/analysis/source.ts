import type { ClientSession } from "mongoose"
import { deployment } from "@/lib/integrations/deployment"
import type { Span } from "../../analysis/feats"
import { plays, type PlayDoc } from "../../models/plays"
import { sessions, transcripts, type Recording } from "../../models/recordings"
import { analyses, type Evidence } from "../../models/session-analysis"
import type { PlayWhen } from "../../play/when"
import type { TranscriptStatus } from "../../recordings/transcript-types"
import { loadWritten } from "./notes"

/**
 * De onde a análise lê (DND-132): uma partida, com nenhuma ou várias gravações, ou uma gravação solta, como antes. O id é o da análise
 * que uma gravação da partida já tinha, senão o da primeira gravação, senão o da partida. Uma vez fixado, não muda.
 */
export interface AnalysisSource {
    id: string
    instance: string
    campaignId: string
    createdBy: string
    startedAt: number
    endedAt: number
    /** Só as encerradas, em ordem. */
    recordings: Recording[]
    play: PlayDoc | null
}
const scopeOf = (campaignId: string) => ({ instance: deployment("livekit").instance, campaignId })

/** O id que a análise da partida tem ou terá. */
export async function analysisIdOf(play: Pick<PlayDoc, "_id" | "campaignId" | "analysisId" | "recordings">, session?: ClientSession): Promise<string> {
    if (play.analysisId) return play.analysisId
    if (!play.recordings.length) return play._id
    const taken = new Set((await plays().find({ campaignId: play.campaignId, analysisId: { $in: play.recordings } }, { session, projection: { analysisId: 1 } }).toArray()).map((row) => row.analysisId))
    const free = play.recordings.filter((id) => !taken.has(id))
    const [own] = await analyses().find({ campaignId: play.campaignId, _id: { $in: free } }, { session, projection: { _id: 1 } }).sort({ createdAt: 1, _id: 1 }).limit(1).toArray()
    return own?._id ?? free[0] ?? play._id
}
export async function fixAnalysisId(play: PlayDoc, session: ClientSession): Promise<string> {
    const id = await analysisIdOf(play, session)
    if (!play.analysisId) await plays().updateOne({ _id: play._id, analysisId: { $exists: false } }, { $set: { analysisId: id } }, { session })
    return id
}

/** Partida que esta análise descreve. */
export async function playOfAnalysis(campaignId: string, id: string, session?: ClientSession): Promise<PlayDoc | null> {
    const fixed = await plays().findOne({ campaignId, analysisId: id }, { session })
    if (fixed) return fixed
    const candidates = await plays().find({ campaignId, analysisId: { $exists: false }, $or: [{ _id: id }, { recordings: id }] }, { session }).sort({ startedAt: 1 }).toArray()
    for (const play of candidates) if ((await analysisIdOf(play, session)) === id) return play
    return null
}
/** Partida de uma gravação, para quem chega por ela. */
export const playOfRecording = (campaignId: string, recordingId: string, session?: ClientSession) => plays().findOne({ campaignId, recordings: recordingId }, { session, sort: { startedAt: 1 } })

/** A gravação sem análise própria que pertence a uma partida leva à revisão da partida. */
export async function canonicalId(campaignId: string, id: string): Promise<string> {
    if (await analyses().findOne({ _id: id, campaignId }, { projection: { _id: 1 } })) return id
    const play = (await plays().findOne({ campaignId, _id: id })) ?? (await playOfRecording(campaignId, id))
    return play ? analysisIdOf(play) : id
}

export async function loadSource(campaignId: string, id: string, session?: ClientSession): Promise<AnalysisSource | null> {
    const scope = scopeOf(campaignId)
    const play = await playOfAnalysis(campaignId, id, session)
    const recordings = await sessions().find({ ...scope, _id: { $in: play ? play.recordings : [id] }, open: false }, { session }).sort({ startedAt: 1, _id: 1 }).toArray()
    if (!recordings.length && (!play || play.status === "open")) return null
    const first = recordings[0]
    return {
        id,
        ...scope,
        createdBy: play?.createdBy ?? first!.createdBy,
        startedAt: Math.min(...recordings.map((r) => r.startedAt), ...(play ? [play.startedAt] : [])),
        endedAt: Math.max(...recordings.map((r) => r.endedAt), ...(play ? [play.endedAt ?? play.startedAt] : [])),
        recordings,
        play,
    }
}

/** Quando foi cada análise e o que o grupo pode ouvir dela, para as listas. As que perderam a gravação e a partida ficam de fora. */
export async function sourceHeads(campaignId: string, ids: string[], session?: ClientSession): Promise<Map<string, { startedAt: number; /** Data incerta de uma sessão reconstruída sem gravação. */ when?: PlayWhen; /** Da partida: vem do plano e é só do mestre. */ title: string; played: boolean; shared: Set<string> }>> {
    if (!ids.length) return new Map()
    const linked = await plays().find({ campaignId, $or: [{ analysisId: { $in: ids } }, { analysisId: { $exists: false }, $or: [{ _id: { $in: ids } }, { recordings: { $in: ids } }] }] }, { session }).sort({ startedAt: 1 }).toArray()
    const recorded = await sessions()
        .find({ ...scopeOf(campaignId), open: false, _id: { $in: [...new Set([...ids, ...linked.flatMap((play) => play.recordings)])] } }, { session })
        .project<Pick<Recording, "_id" | "startedAt" | "visibility">>({ startedAt: 1, visibility: 1 })
        .toArray()
    const byId = new Map(recorded.map((r) => [r._id, r]))
    return new Map(
        ids.flatMap((id) => {
            const play = linked.find((row) => row.analysisId === id) ?? linked.find((row) => !row.analysisId && (row._id === id || row.recordings.includes(id)))
            const own = (play ? play.recordings : [id]).flatMap((rid) => byId.get(rid) ?? [])
            if (!own.length && !play) return []
            return [[id, { startedAt: Math.min(...own.map((r) => r.startedAt), ...(play ? [play.startedAt] : [])), ...(play?.when && !own.length ? { when: play.when } : {}), title: play?.title ?? "", played: !!play, shared: sharedRecordings({ recordings: own as Recording[] }) }] as const]
        }),
    )
}

export const USABLE_TRANSCRIPT: TranscriptStatus[] = ["done", "partial", "limit"]
/** O que já dá para ler. `busy`: alguma gravação ainda vai virar transcrição; `ready`: há fala ou texto do mestre. */
export async function materialOf({ campaignId, recordings, ...play }: Pick<PlayDoc, "campaignId" | "recordings"> & Partial<PlayDoc>, session?: ClientSession) {
    const scope = { _id: { $in: recordings } }
    const saving = recordings.length ? await sessions().findOne({ ...scope, $or: [{ open: true }, { transcribe: { $exists: true } }] }, { session, projection: { _id: 1 } }) : null
    const texts = recordings.length ? await transcripts().find(scope, { session, projection: { status: 1 } }).toArray() : []
    const usable = texts.some((t) => USABLE_TRANSCRIPT.includes(t.status))
    const written = usable || !play._id ? [] : (await loadWritten({ campaignId, play: { ...play, campaignId, recordings } as PlayDoc, endedAt: 0 }, session)).proven
    return {
        busy: !!saving || texts.some((t) => ["queued", "running"].includes(t.status)),
        ready: usable || written.length > 0,
        incomplete: texts.filter((t) => t.status === "done").length < recordings.length,
    }
}

/** As gravações que o grupo pode ouvir: só delas o jogador recebe o link do instante. */
export const sharedRecordings = (source: Pick<AnalysisSource, "recordings">) => new Set(source.recordings.filter((r) => r.visibility === "campaign").map((r) => r._id))

/**
 * Período considerado. Numa gravação, só o gravado: a pausa fica fora. O tempo da partida que nenhuma gravação cobriu também conta,
 * porque a mesa registrou combates e rolagens nele.
 */
export function spansOf({ recordings, play }: Pick<AnalysisSource, "recordings" | "play">): Span[] {
    const recorded = recordings.flatMap((r) => r.intervals.map((i) => ({ start: i.start, end: i.cutoff ?? i.end ?? r.endedAt })))
    // Numa data estimada, o que a mesa registrou naquele intervalo é de outra noite.
    if (!play || play.when) return recorded
    const free: Span[] = []
    let from = play.startedAt
    for (const { startedAt, endedAt } of recordings) {
        if (startedAt > from) free.push({ start: from, end: Math.min(startedAt, play.endedAt ?? startedAt) })
        from = Math.max(from, endedAt)
    }
    const end = play.endedAt ?? from
    if (end > from) free.push({ start: from, end })
    return [...recorded, ...free.filter((span) => span.end > span.start)].sort((a, b) => a.start - b.start)
}

/** Fato da mesa ou fala como evidência. A gravação só é gravada quando não é a que dá o id à análise. */
export function evidenceAt(source: Pick<AnalysisSource, "id" | "recordings">, at: number, line?: { id: string; recording: string }): Evidence {
    const recording = line?.recording ?? source.recordings.find((r) => at >= r.startedAt && at <= r.endedAt)?._id ?? null
    return { lineId: line?.id ?? null, at, ...(recording === source.id ? {} : { recording }) }
}
/** Gravação de uma evidência já guardada. */
export const recordingOf = (analysisId: string, evidence: Pick<Evidence, "recording" | "from">): string | null => (evidence.from ? null : evidence.recording === undefined ? analysisId : evidence.recording)
/** Identidade do trecho citado: a fala, o texto escrito ou o instante da mesa. */
export const evidenceKey = (e: Evidence) => e.ref ?? e.lineId ?? `@${e.at}`
