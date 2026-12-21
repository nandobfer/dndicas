import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { deployment } from "@/lib/integrations/deployment"
import { logger } from "@/lib/logger"
import { aiEndUserOf } from "@/lib/ai/end-user"
import { transcribeAudio } from "@/lib/ai/transcribe"
import { loadSessionTranscription, attributionAvailability, transcriptionAvailability } from "@/features/ai/server/session-transcription"
import type { SessionTranscriptionSettings } from "@/features/ai/session-transcription"
import { sessions, segments, transcripts, tracks, chunks, lines, type ChunkDoc, type LineDoc, type Recording, type Segment, type TrackDoc } from "../../../models/recordings"
import { CHUNKING, chunkLines, planChunks, speechRegions, splitRegion, type Range } from "../../../recordings/transcript-chunking"
import { normalizeSearch, type TranscriptStatus, type Uncertain } from "../../../recordings/transcript-types"
import { pathFor } from "../reconciliation"
import { notify } from "../realtime"
import { analyze, downloadTrack, extract, workspace, TrackUnavailable } from "./audio"
import { autoCharacter, loadCast, suggestCharacters } from "./attribution"

/**
 * Worker da transcrição (DND-101), no molde da recuperação das gravações: fila no Mongo, claim por `findOneAndUpdate`,
 * lease de 60 s renovada a cada 15 s e backoff exponencial. A unidade de trabalho é a faixa (um segmento pronto):
 * planejada uma vez (trechos determinísticos), depois transcrita trecho a trecho. A escrita de cada trecho só vale
 * para quem ainda detém a lease e o trecho ainda não concluído, então um gravador obsoleto descarta o resultado e
 * nunca duplica linhas; o que já foi concluído nunca é chamado de novo.
 */

const LEASE = 60000
const RENEW = 15000
const NOTIFY_EVERY = 5000
const ACTIVE: TranscriptStatus[] = ["queued", "running"]
class LostLease extends Error {}

const instance = () => deployment("livekit").instance
export const backoff = (attempts: number) => Math.min(60000, 1000 * 2 ** Math.max(0, attempts))
const mediaAvailable = (r: Pick<Recording, "audioStatus" | "expiresAt" | "open">) => !r.open && r.audioStatus === "available" && r.expiresAt > Date.now()
const retryable = (max: number) => ({ $or: [{ state: "pending" as const }, { state: "failed" as const, attempts: { $lt: max } }] })

/** Frases típicas de modelo que "transcreve" ruído ou silêncio. */
const HALLUCINATIONS = ["legendas pela comunidade", "amara.org", "obrigado por assistir", "inscreva-se no canal", "legenda adriana", "transcricao e legendas", "subtitles by"]
export function uncertainOf(text: string, corte: boolean): Uncertain[] {
    const out: Uncertain[] = []
    const normalized = normalizeSearch(text)
    if (!text.trim() || /\[inaud[ií]vel\]/i.test(text)) out.push("inaudivel")
    if (HALLUCINATIONS.some((phrase) => normalized.includes(phrase))) out.push("ruido")
    if (corte) out.push("corte")
    return out
}

/** Semelhança de palavras (Dice) para a marca de eco entre microfones. */
export function similarity(a: string, b: string) {
    const words = (s: string) => new Set(normalizeSearch(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean))
    const x = words(a),
        y = words(b)
    if (!x.size || !y.size) return 0
    let both = 0
    for (const w of x) if (y.has(w)) both++
    return (2 * both) / (x.size + y.size)
}

/**
 * Enfileira a transcrição de uma sessão encerrada com áudio disponível (fim da sessão ou faixas atrasadas). Idempotente:
 * cria a transcrição e as faixas que faltam; com o agente desligado, grava `disabled` (o dono inicia depois).
 */
export async function queueTranscript(r: Recording, options: { start?: boolean } = {}) {
    if (!mediaAvailable(r)) return null
    const { settings } = await loadSessionTranscription()
    const enabled = settings.transcription.enabled,
        now = Date.now()
    const ready = await segments().find({ session: r._id, state: "ready" }).project<Pick<Segment, "_id" | "member">>({ _id: 1, member: 1 }).toArray()
    const created = ready.length
        ? (
              await tracks().bulkWrite(
                  ready.map((s) => ({
                      updateOne: {
                          filter: { _id: s._id },
                          update: { $setOnInsert: { instance: r.instance, session: r._id, member: s.member, state: "pending" as const, attempts: 0, next: 0 } },
                          upsert: true,
                      },
                  })),
              )
          ).upsertedCount
        : 0
    const before = await transcripts().findOneAndUpdate(
        { _id: r._id },
        {
            $setOnInsert: {
                instance: r.instance,
                campaignId: r.campaignId,
                createdBy: r.createdBy,
                status: enabled || options.start ? "queued" : "disabled",
                revision: 1,
                next: 0,
                spoken: 0,
                createdAt: now,
                updatedAt: now,
            },
        },
        { upsert: true, returnDocument: "before" },
    )
    let queued = !before ? enabled || !!options.start : false
    if (before) {
        const reopen: TranscriptStatus[] = options.start ? ["disabled", "done", "partial", "failed", "limit"] : ["done", "partial", "failed"]
        if ((created || options.start) && reopen.includes(before.status)) {
            const updated = await transcripts().updateOne({ _id: r._id, status: before.status }, { $set: { status: "queued", next: 0, updatedAt: now }, $inc: { revision: 1 } })
            queued = updated.modifiedCount > 0
        } else queued = ACTIVE.includes(before.status)
    }
    if (queued) {
        await notify(r, "transcript", false, false)
        wakeTranscripts()
    }
    return queued
}

let timer: ReturnType<typeof setTimeout> | undefined
let running = 0
let held = false
/** Segura o agendamento automático (testes e manutenção); as passadas explícitas continuam funcionando. */
export function holdTranscriptWorker(hold: boolean) {
    held = hold
    if (hold) clearTimeout(timer)
}
export function wakeTranscripts(delay = 0) {
    if (held || (timer && delay)) return
    clearTimeout(timer)
    timer = setTimeout(() => {
        timer = undefined
        void sweepTranscripts().catch(() => logger.warn("Transcrição pendente."))
    }, delay)
    timer.unref?.()
}

/** Uma passada da fila: finaliza as transcrições sem faixas abertas e processa as faixas disponíveis. */
export async function sweepTranscripts(options: { schedule?: boolean } = {}) {
    if (mongoose.connection.readyState !== 1) return
    const { settings } = await loadSessionTranscription()
    const cfg = settings.transcription
    if (!cfg.enabled) return
    const now = Date.now()
    const active = await transcripts()
        .find({ instance: instance(), status: { $in: ACTIVE }, next: { $lte: now } })
        .project<{ _id: string }>({ _id: 1 })
        .limit(50)
        .toArray()
    if (!active.length) return
    const ids = active.map((t) => t._id)
    const rows = await tracks()
        .find({ instance: instance(), session: { $in: ids }, state: { $in: ["pending", "planned"] } })
        .sort({ next: 1 })
        .limit(48)
        .toArray()
    const busy = new Set(rows.map((t) => t.session))
    for (const id of ids) if (!busy.has(id)) await settle(id, settings).catch(() => logger.warn({ session: id }, "Conclusão da transcrição pendente."))
    if (rows.length && options.schedule !== false) wakeTranscripts(2000)
    const jobs = rows.filter((t) => t.next <= now && (!t.until || t.until <= now)).slice(0, Math.max(0, cfg.concurrency - running))
    running += jobs.length
    await Promise.allSettled(
        jobs.map((t) =>
            workTrack(t._id, settings).finally(() => {
                running--
            }),
        ),
    )
}

/** Retomada na subida e no cron (lease vencida volta à fila sozinha). */
export async function recoverTranscripts() {
    await sweepTranscripts()
}

async function workTrack(id: string, settings: SessionTranscriptionSettings) {
    const claim = randomUUID(),
        now = Date.now()
    const track = await tracks().findOneAndUpdate(
        { _id: id, state: { $in: ["pending", "planned"] }, next: { $lte: now }, $or: [{ until: { $exists: false } }, { until: { $lte: now } }] },
        { $set: { claim, until: now + LEASE } },
        { returnDocument: "after" },
    )
    if (!track) return
    const lease = new AbortController()
    const renew = setInterval(
        () =>
            void tracks()
                .updateOne({ _id: id, claim }, { $set: { until: Date.now() + LEASE } })
                .then((result) => {
                    if (!result.matchedCount) lease.abort()
                })
                .catch(() => {}),
        RENEW,
    )
    renew.unref?.()
    const space = await workspace()
    try {
        await processTrack(track, claim, settings, space.dir, lease.signal)
    } catch (error) {
        if (!(error instanceof LostLease)) {
            const attempts = track.attempts + 1
            logger.warn({ session: track.session, attempts }, "Transcrição da faixa pendente.")
            // A faixa que não pôde ser planejada várias vezes fica como falha (o dono pode tentar de novo).
            const state = track.state === "pending" && attempts >= settings.transcription.attempts ? "partial" : track.state
            await tracks().updateOne({ _id: id, claim }, { $set: { state, next: Date.now() + backoff(attempts) }, $inc: { attempts: 1 } })
        }
    } finally {
        clearInterval(renew)
        await space.dispose().catch(() => {})
        await tracks().updateOne({ _id: id, claim }, { $unset: { claim: 1, until: 1 } })
    }
    await settle(track.session, settings).catch(() => logger.warn({ session: track.session }, "Conclusão da transcrição pendente."))
}

async function expireTrack(track: TrackDoc, claim: string) {
    await chunks().updateMany({ segment: track._id, state: { $in: ["pending", "failed"] } }, { $set: { state: "expired" } })
    await tracks().updateOne({ _id: track._id, claim }, { $set: { state: track.state === "pending" ? "expired" : "partial" } })
}

/** Trechos da faixa (ms relativos): silêncios, segunda passada nas falas longas e o corte forçado do `planChunks`. */
async function plan(file: string, length: number) {
    const { silences, volume } = await analyze(file, length)
    const regions: Range[] = []
    for (const region of speechRegions(silences, length)) {
        if (region.end - region.start <= CHUNKING.max) {
            regions.push(region)
            continue
        }
        const inner = await analyze(file, length, region, CHUNKING.refineSilence)
        regions.push(...splitRegion(region, inner.silences))
    }
    return { chunks: planChunks(regions, length), volume }
}

async function processTrack(track: TrackDoc, claim: string, settings: SessionTranscriptionSettings, dir: string, signal: AbortSignal) {
    const [r, s] = await Promise.all([sessions().findOne({ _id: track.session }), segments().findOne({ _id: track._id, state: "ready" })])
    if (!r || !s || s.start === undefined || s.end === undefined || !mediaAvailable(r)) return expireTrack(track, claim)
    let file: string
    try {
        file = await downloadTrack(pathFor(r, s), r.storage, s.bytes, dir, signal)
    } catch (error) {
        if (error instanceof TrackUnavailable) return expireTrack(track, claim)
        throw error
    }
    const offset = s.start
    if (track.state === "pending") {
        const planned = await plan(file, s.end - s.start)
        const docs: ChunkDoc[] = planned.chunks.map((c, n) => ({
            _id: `${track._id}:${n}`,
            session: r._id,
            segment: track._id,
            member: track.member,
            n,
            start: offset + c.start,
            end: offset + c.end,
            own: { start: offset + c.own.start, end: offset + c.own.end },
            forced: c.forced,
            state: "pending",
            attempts: 0,
            next: 0,
        }))
        await mongoose.connection.transaction(async (session) => {
            const owned = await tracks().updateOne(
                { _id: track._id, claim, state: "pending" },
                { $set: { state: docs.length ? "planned" : "done", chunks: docs.length, volume: planned.volume, attempts: 0 } },
                { session },
            )
            if (!owned.modifiedCount) throw new LostLease()
            if (docs.length) await chunks().bulkWrite(docs.map((d) => ({ updateOne: { filter: { _id: d._id }, update: { $setOnInsert: d }, upsert: true } })), { session })
        })
        if (!docs.length) return
    }
    const cfg = settings.transcription,
        max = cfg.attempts,
        limit = cfg.maxMinutesPerSession * 60000
    const cast = await loadCast(r.campaignId, r._id)
    const auto = autoCharacter(cast, track.member)
    for (;;) {
        if (signal.aborted) throw new LostLease()
        const chunk = await chunks().findOne({ segment: track._id, ...retryable(max) }, { sort: { n: 1 } })
        if (!chunk) break
        if (chunk.next > Date.now()) {
            await tracks().updateOne({ _id: track._id, claim }, { $set: { next: chunk.next } })
            return
        }
        const fresh = await sessions().findOne({ _id: r._id })
        if (!fresh || !mediaAvailable(fresh)) {
            await chunks().updateMany({ segment: track._id, ...retryable(max) }, { $set: { state: "expired" } })
            break
        }
        if (!chunk.counted) {
            const length = chunk.end - chunk.start
            const reserved = await transcripts().updateOne({ _id: r._id, spoken: { $lte: limit - length } }, { $inc: { spoken: length } })
            if (!reserved.modifiedCount) {
                await chunks().updateOne({ _id: chunk._id, state: chunk.state }, { $set: { state: "skipped" } })
                continue
            }
            await chunks().updateOne({ _id: chunk._id }, { $set: { counted: true } })
        }
        const audio = await extract(file, dir, { start: chunk.start - offset, end: chunk.end - offset })
        const result = await transcribeAudio({
            audio,
            mediaType: "audio/mpeg",
            primary: { provider: cfg.provider!, model: cfg.model!, mode: cfg.modo },
            fallbacks: cfg.fallbacks.filter((f) => f.provider && f.model).map((f) => ({ provider: f.provider!, model: f.model!, mode: f.modo })),
            timeoutMs: cfg.timeoutSeconds * 1000,
            signal,
            endUser: aiEndUserOf(r.createdBy),
            consumption: { origin: "campaign-recording-transcription", key: `transcription:${chunk._id}:${claim}:${chunk.attempts}`, subject: r._id },
        })
        if (!result.ok) {
            if (result.code === "aborted") throw new LostLease()
            const attempts = chunk.attempts + 1
            const next = Date.now() + backoff(attempts)
            await chunks().updateOne(
                { _id: chunk._id, state: { $nin: ["done", "empty"] } },
                { $set: { state: "failed", attempts, next, code: result.code, provider: result.choice.provider, model: result.choice.model, mode: result.choice.mode } },
            )
            if (attempts < max) {
                await tracks().updateOne({ _id: track._id, claim }, { $set: { next } })
                return
            }
            continue
        }
        await saveChunk(chunk, claim, result, auto)
        await progress(r._id)
    }
    const states = await chunks().find({ segment: track._id }).project<Pick<ChunkDoc, "state" | "attempts">>({ state: 1, attempts: 1 }).toArray()
    const open = states.some((c) => c.state === "pending" || (c.state === "failed" && c.attempts < max))
    const state = open ? "planned" : states.every((c) => c.state === "done" || c.state === "empty") ? "done" : "partial"
    await tracks().updateOne({ _id: track._id, claim }, { $set: { state } })
}

type Success = Extract<Awaited<ReturnType<typeof transcribeAudio>>, { ok: true }>
async function saveChunk(chunk: ChunkDoc, claim: string, result: Success, auto: ReturnType<typeof autoCharacter>) {
    const rows = chunkLines(chunk, result.text, result.segments)
    const empty = !rows.length
    const docs: LineDoc[] = (empty ? [{ start: chunk.own.start, end: chunk.own.end, text: "", corte: false }] : rows).map((row, k) => ({
        _id: `${chunk._id}:${k}`,
        session: chunk.session,
        chunk: chunk._id,
        member: chunk.member,
        at: row.start,
        end: row.end,
        machine: { text: row.text },
        ...(auto ? { auto: { character: auto } } : {}),
        uncertain: uncertainOf(row.text, row.corte),
        search: normalizeSearch(row.text),
        attributed: !!auto,
        revision: 1,
    }))
    await mongoose.connection.transaction(async (session) => {
        const owned = await tracks().updateOne({ _id: chunk.segment, claim }, { $set: { until: Date.now() + LEASE } }, { session })
        if (!owned.matchedCount) throw new LostLease()
        const done = await chunks().updateOne(
            { _id: chunk._id, state: { $nin: ["done", "empty"] } },
            { $set: { state: empty ? "empty" : "done", provider: result.choice.provider, model: result.choice.model, mode: result.choice.mode }, $unset: { code: 1 } },
            { session },
        )
        if (!done.modifiedCount) throw new LostLease()
        await lines().bulkWrite(docs.map((d) => ({ updateOne: { filter: { _id: d._id }, update: { $setOnInsert: d }, upsert: true } })), { session })
    })
}

/** Aviso de progresso limitado a um a cada 5 s por sessão (e `queued` → `running`). */
async function progress(id: string) {
    const now = Date.now()
    const t = await transcripts().findOneAndUpdate(
        { _id: id, status: { $in: ACTIVE }, $or: [{ notifiedAt: { $exists: false } }, { notifiedAt: { $lte: now - NOTIFY_EVERY } }, { status: "queued" }] },
        { $set: { status: "running", notifiedAt: now, updatedAt: now }, $inc: { revision: 1 } },
        { returnDocument: "after" },
    )
    if (!t) return
    const r = await sessions().findOne({ _id: id })
    if (r) await notify(r, "transcript", false, false)
}

/** Marca `eco` na linha de menor volume quando dois microfones captam a mesma fala. Nada é apagado. */
async function markEcho(id: string) {
    const [all, volumes] = await Promise.all([
        lines().find({ session: id }).project<Pick<LineDoc, "_id" | "member" | "at" | "end" | "machine" | "chunk">>({ _id: 1, member: 1, at: 1, end: 1, machine: 1, chunk: 1 }).sort({ at: 1 }).toArray(),
        tracks().find({ session: id }).project<Pick<TrackDoc, "_id" | "volume">>({ _id: 1, volume: 1 }).toArray(),
    ])
    const volume = new Map(volumes.map((t) => [t._id, t.volume ?? -120]))
    const segmentOf = (chunk: string) => chunk.slice(0, chunk.lastIndexOf(":"))
    const echo = new Set<string>()
    for (let i = 0; i < all.length; i++)
        for (let j = i + 1; j < all.length && all[j]!.at < all[i]!.end; j++) {
            const a = all[i]!,
                b = all[j]!
            if (a.member === b.member || similarity(a.machine.text, b.machine.text) < 0.8) continue
            echo.add((volume.get(segmentOf(a.chunk)) ?? -120) < (volume.get(segmentOf(b.chunk)) ?? -120) ? a._id : b._id)
        }
    if (echo.size) await lines().updateMany({ _id: { $in: [...echo] } }, { $addToSet: { uncertain: "eco" } })
}

/** Contadores por estado (trechos e faixas sem planejamento). */
export async function counters(id: string, max: number) {
    const [chunkRows, trackRows] = await Promise.all([
        chunks().find({ session: id }).project<Pick<ChunkDoc, "state" | "attempts" | "code">>({ state: 1, attempts: 1, code: 1 }).toArray(),
        tracks().find({ session: id }).project<Pick<TrackDoc, "state" | "chunks">>({ state: 1, chunks: 1 }).toArray(),
    ])
    const count = (f: (c: (typeof chunkRows)[number]) => boolean) => chunkRows.filter(f).length
    const unplanned = trackRows.filter((t) => t.state === "pending").length
    const broken = trackRows.filter((t) => t.state === "partial" && t.chunks === undefined).length
    const lost = trackRows.filter((t) => t.state === "expired").length
    const failures = new Map<string, number>()
    for (const c of chunkRows) if (c.state === "failed" && c.attempts >= max && c.code) failures.set(c.code, (failures.get(c.code) ?? 0) + 1)
    if (broken) failures.set("audio", (failures.get("audio") ?? 0) + broken)
    return {
        total: chunkRows.length,
        done: count((c) => c.state === "done" || c.state === "empty"),
        pending: count((c) => c.state === "pending" || (c.state === "failed" && c.attempts < max)),
        failed: count((c) => c.state === "failed" && c.attempts >= max) + broken,
        expired: count((c) => c.state === "expired") + lost,
        skipped: count((c) => c.state === "skipped"),
        tracks: unplanned,
        open: trackRows.some((t) => t.state === "pending" || t.state === "planned"),
        failures: [...failures].map(([code, n]) => ({ code, count: n })),
    }
}

/** Fecha a transcrição quando não há faixa aberta: eco, sugestões de personagem e o status final. */
export async function settle(id: string, settings: SessionTranscriptionSettings) {
    const t = await transcripts().findOne({ _id: id })
    if (!t || !ACTIVE.includes(t.status)) return
    const c = await counters(id, settings.transcription.attempts)
    if (c.open) return progress(id)
    const claim = randomUUID(),
        now = Date.now()
    const owned = await transcripts().findOneAndUpdate(
        { _id: id, status: { $in: ACTIVE }, $or: [{ until: { $exists: false } }, { until: { $lte: now } }] },
        { $set: { claim, until: now + LEASE } },
        { returnDocument: "after" },
    )
    if (!owned) return
    const lease = new AbortController()
    const renew = setInterval(
        () =>
            void transcripts()
                .updateOne({ _id: id, claim }, { $set: { until: Date.now() + LEASE } })
                .then((result) => {
                    if (!result.matchedCount) lease.abort()
                })
                .catch(() => {}),
        RENEW,
    )
    renew.unref?.()
    try {
        await markEcho(id)
        if ((await attributionAvailability(settings.attribution)).available) await suggestCharacters(owned, settings.attribution, lease.signal)
        const status: TranscriptStatus = c.skipped ? "limit" : c.failed || c.expired ? (c.done ? "partial" : "failed") : "done"
        const done = Date.now()
        const updated = await transcripts().findOneAndUpdate(
            { _id: id, claim, status: { $in: ACTIVE } },
            { $set: { status, notifiedAt: done, updatedAt: done }, $inc: { revision: 1 }, $unset: { claim: 1, until: 1 } },
            { returnDocument: "after" },
        )
        if (!updated) return
        const r = await sessions().findOne({ _id: id })
        if (r) await notify(r, "transcript", false, false)
    } finally {
        clearInterval(renew)
        await transcripts().updateOne({ _id: id, claim }, { $unset: { claim: 1, until: 1 } })
    }
}

/** O agente pode transcrever agora? (para o comando "Transcrever sessão" e a tela do dono). */
export async function agentAvailability() {
    const { settings } = await loadSessionTranscription()
    return transcriptionAvailability(settings.transcription)
}
