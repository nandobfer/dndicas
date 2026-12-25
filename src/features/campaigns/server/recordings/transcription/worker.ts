import { randomUUID } from "node:crypto"
import mongoose, { type ClientSession } from "mongoose"
import { deployment } from "@/lib/integrations/deployment"
import { logger } from "@/lib/logger"
import { aiEndUserOf } from "@/lib/ai/end-user"
import { transcribeAudio } from "@/lib/ai/transcribe"
import { loadSessionTranscription, attributionAvailability, transcriptionAvailability } from "@/features/ai/server/session-transcription"
import type { SessionTranscriptionSettings } from "@/features/ai/session-transcription"
import { sessions, segments, transcripts, tracks, chunks, lines, type ChunkDoc, type LineDoc, type Recording, type Segment, type TrackDoc, type TranscriptDoc } from "../../../models/recordings"
import { chunkLines, needsBridge, planAudio, sharedAudio, trimHead, trimTail, type BorderSide, type Range } from "../../../recordings/transcript-chunking"
import { normalizeSearch, type FailureCode, type TranscriptStatus, type Uncertain } from "../../../recordings/transcript-types"
import { countCampaign, observeStage } from "../../telemetry"
import { pathFor } from "../reconciliation"
import { notify } from "../realtime"
import { analyze, downloadTrack, extract, workspace, TrackUnavailable } from "./audio"
import { autoCharacter, loadCast, suggestCharacters, vocabularyOf } from "./attribution"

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

/** O pedido do mestre, na transação que o faz valer. */
interface StartRequest {
    /** Confere o pedido com o que a transação leu, antes de qualquer escrita. `false`: ele já valeu. Lança para recusar. */
    admit: (current: TranscriptDoc | null, session: ClientSession) => Promise<boolean>
    record: (session: ClientSession) => Promise<void>
}
type QueueOptions = { start?: StartRequest }

/**
 * Enfileira a transcrição de uma sessão encerrada com áudio disponível (fim da sessão ou faixas atrasadas). Idempotente:
 * cria a transcrição e as faixas que faltam; com o agente desligado, grava `disabled` (o dono inicia depois).
 */
export async function queueTranscript(r: Recording, options: QueueOptions = {}) {
    const queued = await enqueue(r, options)
    // A pendência gravada com o áudio pronto só sai depois que a fila foi persistida (ou não há o que enfileirar).
    if (r.transcribe) await sessions().updateOne({ _id: r._id, transcribe: r.transcribe }, { $unset: { transcribe: 1 } })
    return queued
}

async function enqueue(r: Recording, options: QueueOptions) {
    if (!mediaAvailable(r)) return null
    const { settings } = await loadSessionTranscription()
    const enabled = settings.transcription.enabled,
        now = Date.now()
    const ready = await segments().find({ session: r._id, state: "ready" }).project<Pick<Segment, "_id" | "member">>({ _id: 1, member: 1 }).toArray()
    // As faixas novas, a mudança de geração e a reabertura são uma só transação: uma queda no meio não deixa faixa
    // criada numa transcrição concluída. A reabertura também vale para faixa aberta já existente (repetição idempotente).
    const queued = await mongoose.connection.transaction(async (session): Promise<"new" | "active" | null> => {
        if (options.start && !(await options.start.admit(await transcripts().findOne({ _id: r._id }, { session }), session))) return null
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
                      { session },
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
                    ...(enabled || options.start ? { queuedAt: now } : {}),
                    createdAt: now,
                    updatedAt: now,
                },
                // Faixas novas invalidam uma conclusão em andamento (`settle`).
                $inc: { generation: created ? 1 : 0 },
            },
            { upsert: true, returnDocument: "before", session },
        )
        if (!before) {
            await options.start?.record(session)
            return enabled || options.start ? "new" : null
        }
        const reopen: TranscriptStatus[] = options.start ? ["disabled", "done", "partial", "failed", "limit"] : ["done", "partial", "failed"]
        if (!reopen.includes(before.status)) return ACTIVE.includes(before.status) ? "active" : null
        const open = created > 0 || (!!ready.length && !!(await tracks().findOne({ session: r._id, state: { $in: ["pending", "planned"] } }, { session })))
        if (!open && !options.start) return null
        const updated = await transcripts().updateOne(
            { _id: r._id, status: before.status },
            { $set: { status: "queued", next: 0, queuedAt: now, updatedAt: now }, $inc: { revision: 1, generation: open && !created ? 1 : 0 }, $unset: { startedAt: 1, finishedAt: 1 } },
            { session },
        )
        if (!updated.modifiedCount) return null
        await options.start?.record(session)
        return "new"
    })
    if (queued) {
        // O pedido do mestre é medido por quem o recebe.
        if (queued === "new" && !options.start) countCampaign("transcript.queue", "ok")
        await notify(r, "transcript", false, false)
        wakeTranscripts()
    }
    return !!queued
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

/**
 * Retomada na subida e no cron (lease vencida volta à fila sozinha). Antes, reconcilia as sessões cujo áudio ficou
 * pronto mas cujo enfileiramento não chegou a ser persistido (queda entre as duas gravações).
 */
export async function recoverTranscripts() {
    if (mongoose.connection.readyState !== 1) return
    const pending = await sessions()
        .find({ instance: instance(), open: false, transcribe: { $exists: true } })
        .limit(50)
        .toArray()
    for (const r of pending) await queueTranscript(r).catch(() => logger.warn({ session: r._id }, "Fila da transcrição pendente."))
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
    let space: Awaited<ReturnType<typeof workspace>> | undefined
    try {
        // O horário só serve à medição: sem ele, a faixa segue.
        await transcripts()
            .updateOne({ _id: track.session, status: { $in: ACTIVE }, queuedAt: { $exists: true }, startedAt: { $exists: false } }, { $set: { startedAt: now } })
            .catch(() => logger.warn({ session: track.session }, "Horário de início da transcrição não gravado."))
        space = await workspace()
        await processTrack(track, claim, settings, space.dir, lease.signal)
    } catch (error) {
        if (!(error instanceof LostLease)) await trackFailed(track, claim, settings.transcription.attempts)
    } finally {
        clearInterval(renew)
        await space?.dispose().catch(() => {})
        await tracks().updateOne({ _id: id, claim }, { $unset: { claim: 1, until: 1 } })
    }
    await settle(track.session, settings).catch(() => logger.warn({ session: track.session }, "Conclusão da transcrição pendente."))
}

/**
 * Falha de infraestrutura na faixa (diretório temporário, download, análise): tentativas limitadas com backoff. Esgotadas,
 * a faixa fica `partial` e os trechos ainda abertos viram falha `audio`, que o dono pode tentar de novo.
 */
async function trackFailed(track: TrackDoc, claim: string, max: number) {
    // O estado atual (a faixa pode ter sido planejada nesta mesma posse), não o retrato da reivindicação.
    const current = await tracks().findOne({ _id: track._id, claim })
    if (!current) return
    const attempts = current.attempts + 1
    logger.warn({ session: track.session, attempts }, "Transcrição da faixa pendente.")
    const exhausted = attempts >= max
    // A faixa terminal e a falha dos trechos ainda abertos vão juntas, condicionadas à posse: uma queda entre as duas
    // escritas não deixa trecho pendente numa faixa que o worker não reivindica mais.
    await mongoose.connection.transaction(async (session) => {
        const owned = await tracks().updateOne(
            { _id: track._id, claim, state: current.state },
            { $set: { ...(exhausted ? { state: "partial" as const } : {}), next: Date.now() + backoff(attempts) }, $inc: { attempts: 1 } },
            { session },
        )
        if (exhausted && owned.modifiedCount && current.state === "planned")
            await chunks().updateMany({ segment: track._id, ...retryable(max) }, { $set: { state: "failed", attempts: max, code: "audio" } }, { session })
    })
}

async function expireTrack(track: TrackDoc, claim: string) {
    await chunks().updateMany({ segment: track._id, state: { $in: ["pending", "failed"] } }, { $set: { state: "expired" } })
    await tracks().updateOne({ _id: track._id, claim }, { $set: { state: track.state === "pending" ? "expired" : "partial" } })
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
    // Com a faixa já planejada, as falhas seguintes são contadas por trecho; o download voltou a funcionar.
    if (track.state === "planned" && track.attempts) await tracks().updateOne({ _id: track._id, claim }, { $set: { attempts: 0 } })
    if (track.state === "pending") {
        const length = s.end - s.start
        const planned = await planAudio((window, silence) => (window ? analyze(file, length, window, silence) : analyze(file, length)), length)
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
    const vocabulary = vocabularyOf(cast)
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
        if (!chunk.counted && !(await reserve(chunk, claim, limit))) {
            await chunks().updateOne({ _id: chunk._id, state: chunk.state, counted: { $ne: true } }, { $set: { state: "skipped" } })
            continue
        }
        const fail = async (code: FailureCode, choice?: { provider: string; model: string; mode: string }) => {
            const attempts = chunk.attempts + 1
            const next = Date.now() + backoff(attempts)
            await chunks().updateOne({ _id: chunk._id, state: { $nin: ["done", "empty"] } }, { $set: { state: "failed", attempts, next, code, ...(choice ?? {}) } })
            if (attempts >= max) return false
            await tracks().updateOne({ _id: track._id, claim }, { $set: { next } })
            return true
        }
        let audio: Awaited<ReturnType<typeof extract>>
        try {
            audio = await extract(file, dir, { start: chunk.start - offset, end: chunk.end - offset })
        } catch {
            // Falha persistente do FFmpeg no trecho: tentativas limitadas, e a falha fica visível para "Tentar de novo".
            if (signal.aborted) throw new LostLease()
            logger.warn({ session: r._id, attempts: chunk.attempts + 1 }, "Extração do trecho falhou.")
            if (await fail("audio")) return
            continue
        }
        const call = (clip: Uint8Array, key: string) =>
            transcribeAudio({
                audio: clip,
                mediaType: "audio/mpeg",
                primary: { provider: cfg.provider!, model: cfg.model!, mode: cfg.modo },
                fallbacks: cfg.fallbacks.filter((f) => f.provider && f.model).map((f) => ({ provider: f.provider!, model: f.model!, mode: f.modo })),
                timeoutMs: cfg.timeoutSeconds * 1000,
                signal,
                endUser: aiEndUserOf(r.createdBy),
                consumption: { origin: "campaign-recording-transcription", key, subject: r._id },
                vocabulary,
            })
        const result = await call(audio, `transcription:${chunk._id}:${claim}:${chunk.attempts}`)
        if (!result.ok) {
            if (result.code === "aborted") throw new LostLease()
            if (await fail(result.code, { provider: result.choice.provider, model: result.choice.model, mode: result.choice.mode })) return
            continue
        }
        // Recorte compartilhado de uma borda forçada transcrito à parte: a prova de quais palavras repetidas sem marcação
        // de tempo foram ditas uma vez só. Falha aqui não falha o trecho: a borda fica preservada e marcada `corte`.
        const bridge: Bridge = async (range, label) => {
            let clip: Uint8Array
            try {
                clip = await extract(file, dir, { start: range.start - offset, end: range.end - offset })
            } catch {
                if (signal.aborted) throw new LostLease()
                return null
            }
            // Só o recorte extraído vai ao provedor: entra no limite da sessão logo antes da chamada. Sem saldo, a borda fica.
            if (!(await reserveBridge(track._id, chunk.session, claim, label, range.end - range.start, limit))) return null
            const answer = await call(clip, `transcription:${track._id}:${label}:${claim}:${chunk.attempts}`)
            if (answer.ok) return answer.text
            if (answer.code === "aborted") throw new LostLease()
            return null
        }
        await saveChunk(chunk, claim, result, auto, bridge)
        await progress(r._id)
    }
    const states = await chunks().find({ segment: track._id }).project<Pick<ChunkDoc, "state" | "attempts">>({ state: 1, attempts: 1 }).toArray()
    const open = states.some((c) => c.state === "pending" || (c.state === "failed" && c.attempts < max))
    const state = open ? "planned" : states.every((c) => c.state === "done" || c.state === "empty") ? "done" : "partial"
    await tracks().updateOne({ _id: track._id, claim }, { $set: { state } })
}

class NoBudget extends Error {}
/**
 * Reserva a duração do trecho no limite da sessão e marca o trecho como reservado na mesma transação, condicionada à
 * lease vigente e à ausência de reserva: uma retomada nunca reserva duas vezes o mesmo trecho.
 */
async function reserve(chunk: ChunkDoc, claim: string, limit: number) {
    const length = chunk.end - chunk.start
    try {
        await mongoose.connection.transaction(async (session) => {
            const owned = await tracks().updateOne({ _id: chunk.segment, claim }, { $set: { until: Date.now() + LEASE } }, { session })
            if (!owned.matchedCount) throw new LostLease()
            const marked = await chunks().updateOne({ _id: chunk._id, counted: { $ne: true } }, { $set: { counted: true } }, { session })
            if (!marked.modifiedCount) return
            const reserved = await transcripts().updateOne({ _id: chunk.session, spoken: { $lte: limit - length } }, { $inc: { spoken: length } }, { session })
            if (!reserved.modifiedCount) throw new NoBudget()
        })
    } catch (error) {
        if (error instanceof NoBudget) return false
        throw error
    }
    return true
}

/**
 * Reserva no limite da sessão a duração do recorte compartilhado de uma borda, idempotente pela borda (`label`): a marca
 * na faixa e a soma na sessão saem na mesma transação, condicionada à lease. Uma repetição da mesma borda não soma de novo.
 */
async function reserveBridge(track: string, session: string, claim: string, label: string, length: number, limit: number) {
    try {
        await mongoose.connection.transaction(async (s) => {
            const owned = await tracks().updateOne({ _id: track, claim }, { $set: { until: Date.now() + LEASE } }, { session: s })
            if (!owned.matchedCount) throw new LostLease()
            const marked = await tracks().updateOne({ _id: track, claim, bridges: { $ne: label } }, { $addToSet: { bridges: label } }, { session: s })
            if (!marked.modifiedCount) return
            const reserved = await transcripts().updateOne({ _id: session, spoken: { $lte: limit - length } }, { $inc: { spoken: length } }, { session: s })
            if (!reserved.modifiedCount) throw new NoBudget()
        })
    } catch (error) {
        if (error instanceof NoBudget) return false
        throw error
    }
    return true
}

type Success = Extract<Awaited<ReturnType<typeof transcribeAudio>>, { ok: true }>
/** Resposta já gravada do trecho vizinho na mesma faixa (os trechos de uma faixa são gravados em série, pela lease). */
async function neighbor(chunk: ChunkDoc, step: -1 | 1): Promise<BorderSide | null> {
    const id = `${chunk.segment}:${chunk.n + step}`
    const other = await chunks().findOne({ _id: id, state: "done" })
    if (!other) return null
    const rows = await lines().find({ chunk: id }).sort({ at: 1, _id: 1 }).project<Pick<LineDoc, "machine" | "at" | "end">>({ machine: 1, at: 1, end: 1 }).toArray()
    return { timed: !!other.timed, rows: rows.map((l) => ({ start: l.at, end: l.end, text: l.machine.text, corte: false })) }
}

type Bridge = (range: Range, label: string) => Promise<string | null>
async function saveChunk(chunk: ChunkDoc, claim: string, result: Success, auto: ReturnType<typeof autoCharacter>, bridge: Bridge) {
    let rows = chunkLines(chunk, result.text, result.segments)
    const spoke = rows.length > 0,
        timed = !!result.segments?.length
    // Reconcilia a borda forçada com o vizinho já gravado: a fala da sobreposição fica só uma vez.
    if (spoke && chunk.forced.start) {
        const previous = await neighbor(chunk, -1)
        if (previous) {
            const shared = sharedAudio(chunk, "head"),
                self = { rows, timed }
            const text = needsBridge(previous, self) ? await bridge(shared, `${chunk.n - 1}-${chunk.n}`) : null
            rows = trimHead(rows, timed, previous, shared, text)
        }
    }
    if (rows.length && chunk.forced.end) {
        const next = await neighbor(chunk, 1)
        if (next) {
            const shared = sharedAudio(chunk, "tail"),
                self = { rows, timed }
            const text = needsBridge(self, next) ? await bridge(shared, `${chunk.n}-${chunk.n + 1}`) : null
            rows = trimTail(rows, timed, next, shared, text)
        }
    }
    const empty = !spoke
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
            { $set: { state: empty ? "empty" : "done", timed, provider: result.choice.provider, model: result.choice.model, mode: result.choice.mode }, $unset: { code: 1 } },
            { session },
        )
        if (!done.modifiedCount) throw new LostLease()
        if (docs.length) await lines().bulkWrite(docs.map((d) => ({ updateOne: { filter: { _id: d._id }, update: { $setOnInsert: d }, upsert: true } })), { session })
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
    if ((await counters(id, settings.transcription.attempts)).open) return progress(id)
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
        // Os contadores são lidos de novo depois da reivindicação e das sugestões, e a escrita final só vale para a mesma
        // geração da fila: uma faixa que entrou durante a conclusão mantém a transcrição ativa.
        const c = await counters(id, settings.transcription.attempts)
        if (c.open) {
            wakeTranscripts()
            return
        }
        const status: TranscriptStatus = c.skipped ? "limit" : c.failed || c.expired ? (c.done ? "partial" : "failed") : "done"
        const done = Date.now()
        // A pendência da análise (DND-103) sai junto com o fim: uma queda antes do enfileiramento é retomada por `recoverAnalyses`.
        const updated = await transcripts().findOneAndUpdate(
            { _id: id, claim, status: { $in: ACTIVE }, generation: owned.generation ?? { $exists: false } },
            { $set: { status, analyze: randomUUID(), notifiedAt: done, finishedAt: done, updatedAt: done }, $inc: { revision: 1 }, $unset: { claim: 1, until: 1 } },
            { returnDocument: "after" },
        )
        if (!updated) {
            wakeTranscripts()
            return
        }
        // Limite de minutos e áudio vencido são regra; trecho que esgotou as tentativas é falha.
        countCampaign("transcript.finish", status === "done" ? "ok" : status === "partial" && c.failed ? "partial" : c.failed ? "error" : "refused")
        observeStage("transcript", "wait", updated.queuedAt, updated.startedAt)
        observeStage("transcript", "work", updated.startedAt, updated.finishedAt)
        const r = await sessions().findOne({ _id: id })
        if (r) await notify(r, "transcript", false, false)
        await import("../../analysis/worker").then((m) => m.queueAnalysis(updated)).catch(() => logger.warn({ session: id }, "Fila da análise pendente."))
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
