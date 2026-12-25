import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { deployment } from "@/lib/integrations/deployment"
import { recordingStorage } from "@/lib/storage/s3"
import { processAudio, InvalidRecordingAudio } from "@/features/livekit/server/audio-processing"
import { logger } from "@/lib/logger"
import { sessions, events, people, segments, indexes, type Recording } from "../../models/recordings"
import { notify } from "./realtime"
import { countCampaign, observeStage } from "../telemetry"
import { pathFor, reconcile, missedTracks } from "./reconciliation"

async function finish(r: Recording): Promise<Partial<Recording> | null> {
    const store = await recordingStorage(r.storage),
        session = r._id
    const deleting = r.audioStatus === "deleting" || (r.expiresAt > 0 && r.expiresAt <= Date.now())
    let retry = false
    const rows = await segments().find({ session }).toArray()
    for (const s of rows) {
        if (s.state === "live") return null
        if (!deleting && s.clean) continue
        if (
            !(await sessions().findOne({
                _id: session,
                claim: r.claim,
                revision: r.revision,
                until: { $gt: Date.now() },
            }))
        )
            return null
        const raw = pathFor(r, s, true),
            out = pathFor(r, s)
        if (!deleting && s.state === "process") {
            try {
                // A confirmação remota pode ter chegado em paralelo ao comando de pausa.
                // Recalcule o corte no documento encerrado antes de promover qualquer arquivo.
                const interval = r.intervals[s.interval],
                    limit = Math.min(interval.cutoff ?? interval.end!, s.end!, s.cut ?? Infinity)
                if (!Number.isFinite(limit) || !s.start || s.start < interval.start || limit <= s.start)
                    throw new InvalidRecordingAudio("Intervalo inválido")
                const { bytes, length } = await processAudio(r.storage, raw, out, limit - s.start)
                s.state = "ready"
                s.bytes = bytes
                s.end = Math.min(limit, s.start + length)
            } catch (error) {
                s.attempts = (s.attempts ?? 0) + 1
                if (!(error instanceof InvalidRecordingAudio)) {
                    await segments().updateOne({ _id: s._id }, { $set: { attempts: s.attempts } })
                    if (s.attempts < 4 || r.status === "pausing") retry = true
                    continue
                }
                s.state = "gap"
            }
            await segments().replaceOne({ _id: s._id }, s)
        }
        if (s.state === "gap")
            await events().updateOne(
                { _id: "gap:" + s._id },
                { $setOnInsert: { session, campaignId: r.campaignId, kind: "gap", at: s.requested } },
                { upsert: true },
            )
        try {
            await store.remove(raw)
            if (deleting || s.state === "gap") await store.remove(out)
            await segments().updateOne({ _id: s._id }, { $set: { clean: true } })
        } catch {
            retry = true
        }
    }
    if (retry) throw Error("Processamento de áudio pendente.")
    if (r.status === "pausing") return { status: "paused", warning: rows.some((s) => s.state === "gap") }
    const participants = await people().find({ session }).toArray()
    for (const p of participants) {
        const last = p.periods.at(-1)
        if (last && !last.end) {
            last.end = r.endedAt
            await people().replaceOne({ _id: p._id }, p)
        }
    }
    const gaps = rows.filter((s) => s.state === "gap" || s.state === "process").length,
        valid = rows.filter((s) => s.state === "ready").length
    const retryAudio = !deleting && rows.some((s) => s.state === "process")
    if (retryAudio && r.finalizedAt && r.valid === valid && !r.lateTracks) throw Error("Áudio aguardando recuperação.")
    return {
        open: false,
        retryAudio,
        count: participants.length,
        gaps,
        valid,
        finalizedAt: r.finalizedAt ?? Date.now(),
        status: retryAudio && !valid ? "finalizing" : gaps ? (valid ? "partial" : "failed") : "completed",
        audioStatus: deleting
            ? r.audioStatus === "deleting"
                ? "deleted"
                : "expired"
            : valid
              ? "available"
              : retryAudio
                ? "pending"
                : "unavailable",
        ...(deleting ? { audioDeletedAt: Date.now() } : {}),
    }
}
export async function step(r: Recording) {
    let patch: Partial<Recording> | null
    if (r.open) {
        const { pending, waiting, warning } = await reconcile(r)
        patch = { waiting, warning }
        if (["starting", "resuming"].includes(r.status)) patch.status = "recording"
        if (r.status === "pausing" || r.status === "finalizing") {
            if (pending || (await segments().findOne({ session: r._id, state: "live" }))) return
            // cutoff limita o conteúdo autorizado. O fim físico só existe após a parada de todos os escritores.
            const last = r.intervals.at(-1)!
            if (!last.end || r.status === "finalizing") {
                const latest = await segments().findOne({ session: r._id }, { sort: { stoppedAt: -1 } })
                last.end ??= Math.max(Date.now(), latest?.stoppedAt ?? 0)
                if (r.status === "finalizing") {
                    r.endedAt ||= Math.max(r.endRequestedAt ?? 0, last.end)
                    r.expiresAt = r.endedAt + r.days * 86400000
                }
                // A reserva protege os escritores. A recuperação da mídia tem vida própria,
                // inclusive se o processo cair antes da primeira leitura do storage.
                const release = r.status === "finalizing"
                const count = release ? await people().countDocuments({ session: r._id }) : r.count
                const saved = await sessions().findOneAndUpdate(
                    { _id: r._id, claim: r.claim, revision: r.revision },
                    {
                        $set: {
                            intervals: r.intervals,
                            endedAt: r.endedAt,
                            expiresAt: r.expiresAt,
                            ...(release ? { open: false, retryAudio: true, count } : {}),
                        },
                        $inc: { revision: release ? 1 : 0 },
                    },
                    { returnDocument: "after" },
                )
                if (!saved) return
                if (release) {
                    Object.assign(r, saved)
                    await notify(saved, "finalized")
                }
            }
            patch = await finish(r)
        }
    } else {
        if (r.lateTracks) await missedTracks(r, new Map())
        if (r.retryAudio || r.audioStatus === "deleting" || (r.audioStatus === "available" && r.expiresAt <= Date.now()))
            patch = await finish(r)
        else if (r.lateTracks) {
            const gaps = await segments().countDocuments({ session: r._id, state: "gap" })
            const count = await people().countDocuments({ session: r._id })
            patch = { count, gaps, status: gaps ? (r.valid ? "partial" : "failed") : r.status }
        } else return
    }
    if (!patch) return
    if (r.lateTracks) patch.lateTracks = false
    const changed = Object.entries(patch).some(([k, v]) => r[k as keyof Recording] !== v)
    // Fim da sessão ou faixas atrasadas: a pendência da transcrição (DND-101) é gravada junto com o áudio pronto,
    // para que uma queda antes do enfileiramento seja reconciliada por `recoverTranscripts`.
    const queue =
        !(patch.open ?? r.open) && (patch.audioStatus ?? r.audioStatus) === "available" && (changed || (patch.valid ?? r.valid ?? 0) > (r.valid ?? 0)) ? randomUUID() : undefined
    // `finalizedAt` é da primeira passada, que pode deixar áudio por recuperar: o fim é a passada que não deixa nenhum.
    const finished = !r.finishedAt && (r.status === "finalizing" || !!r.retryAudio) && patch.open === false && !patch.retryAudio && patch.status !== "finalizing"
    const updated = await sessions().findOneAndUpdate(
        { _id: r._id, claim: r.claim, revision: r.revision },
        {
            $set: { ...patch, ...(finished ? { finishedAt: Date.now() } : {}), attempts: 0, next: Date.now() + 1800, ...(queue ? { transcribe: queue } : {}) },
            $inc: { revision: changed ? 1 : 0 },
        },
        { returnDocument: "after" },
    )
    if (updated && finished) {
        const result = ["deleting", "deleted"].includes(updated.audioStatus) ? "cancelled" : updated.status === "completed" ? "ok" : updated.status === "partial" ? "partial" : "error"
        countCampaign("recording.finish", result)
        observeStage("recording", "work", updated.endRequestedAt, updated.finishedAt)
    }
    if (updated && changed) {
        const kind = !r.open ? updated.audioStatus : !updated.open ? "finalized" : updated.status
        await events().insertOne({
            _id: randomUUID(),
            campaignId: r.campaignId,
            session: r._id,
            kind,
            at: Date.now(),
        })
        await notify(updated, kind, !r.open && r.visibility === "campaign" && ["deleted", "expired"].includes(updated.audioStatus))
    }
    if (updated && queue)
        await import("./transcription/worker")
            .then((m) => m.queueTranscript(updated))
            .catch(() => logger.warn("Fila da transcrição pendente."))
}
async function work(id: string) {
    const claim = randomUUID(),
        now = Date.now(),
        filter = { _id: id, claim }
    const r = await sessions().findOneAndUpdate(
        {
            _id: id,
            instance: deployment("livekit").instance,
            next: { $lte: now },
            $or: [{ until: { $exists: false } }, { until: { $lte: now } }],
        },
        { $set: { claim, until: now + 60000 } },
        { returnDocument: "after" },
    )
    if (!r) return
    const timer = setInterval(
        () =>
            void sessions()
                .updateOne(filter, { $set: { until: Date.now() + 60000 } })
                .catch(() => {}),
        15000,
    )
    try {
        if (r.open || r.lateTracks || r.retryAudio || r.audioStatus === "deleting" || (r.audioStatus === "available" && r.expiresAt <= now))
            await step(r)
    } catch {
        const updated = await sessions().findOneAndUpdate(
            { ...filter, revision: r.revision },
            {
                $set: {
                    warning: true,
                    next: Date.now() + Math.min(30000, 1000 * 2 ** (r.attempts ?? 0)),
                },
                $inc: { attempts: 1, revision: r.warning ? 0 : 1 },
            },
            { returnDocument: "after" },
        )
        if (updated && !r.warning) await notify(updated, "retry")
        logger.warn("Gravação pendente de recuperação.")
    } finally {
        clearInterval(timer)
        await sessions().updateOne(filter, { $unset: { claim: 1, until: 1 } })
    }
}
let timer: ReturnType<typeof setTimeout> | undefined
let running = 0
export function wake(delay = 0) {
    if (timer && delay) return
    clearTimeout(timer)
    timer = setTimeout(() => {
        timer = undefined
        void sweep().catch(() => logger.warn("Reconciliação pendente."))
    }, delay)
    timer.unref?.()
}
async function sweep() {
    if (mongoose.connection.readyState !== 1) return
    const instance = deployment("livekit").instance,
        now = Date.now()
    const rows = await sessions()
        .find({
            instance,
            $or: [
                { open: true },
                { lateTracks: true },
                { retryAudio: true },
                { audioStatus: "deleting" },
                { audioStatus: "available", expiresAt: { $lte: now } },
            ],
        })
        .sort({ next: 1 })
        .limit(24)
        .toArray()
    if (rows.length) wake(2000)
    const jobs = rows.filter((r) => r.next <= now && (!r.until || r.until <= now)).slice(0, Math.max(0, 6 - running))
    running += jobs.length
    await Promise.allSettled(
        jobs.map((r) =>
            work(r._id).finally(() => {
                running--
            }),
        ),
    )
}
export async function recoverRecordings() {
    await indexes()
    await sweep()
    await import("./transcription/worker")
        .then((m) => m.recoverTranscripts())
        .catch(() => logger.warn("Retomada da transcrição pendente."))
    await import("../analysis/worker")
        .then((m) => m.recoverAnalyses())
        .catch(() => logger.warn("Retomada da análise pendente."))
}
export async function refreshCampaign(campaignId: string) {
    if (mongoose.connection.readyState !== 1) return
    const result = await sessions().updateOne({ campaignId, instance: deployment("livekit").instance, open: true }, { $set: { next: 0 } })
    if (result.matchedCount) wake()
}
