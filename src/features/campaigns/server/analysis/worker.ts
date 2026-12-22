import { randomUUID } from "node:crypto"
import mongoose, { type ClientSession } from "mongoose"
import { deployment } from "@/lib/integrations/deployment"
import { logger } from "@/lib/logger"
import { aiEndUserOf } from "@/lib/ai/end-user"
import { analysisAvailability, loadSessionAnalysis } from "@/features/ai/server/session-analysis"
import { WIKI_GROUPS } from "../../analysis/wiki"
import type { SessionAnalysisSettings } from "@/features/ai/session-analysis"
import { ACTIVE_ANALYSIS, stageKindOf, type AnalysisFailure, type AnalysisStatus } from "../../analysis/constants"
import { sessions, transcripts, type Recording, type TranscriptDoc } from "../../models/recordings"
import { analyses, stages, type AnalysisDoc, type StageDoc } from "../../models/session-analysis"
import { loadFacts, objectiveDrafts, type SessionFacts } from "./facts"
import { advanceImages, isImageStage, pickImages, referenceOptions } from "./images"
import { hashOf, saveItems } from "./items"
import { notifyAnalysis } from "./realtime"
import { analysisStage, digestStage, featsStage, highlightsStage, pointsStage, recapStage, sessionWindows, type AiStage, type DigestEvent, type InsightOutput, type RecapOutput, type StageInput } from "./stages"
import { wikiGroupOfKey, wikiStage } from "./wiki"

/**
 * Worker da análise (DND-103), no molde da transcrição: fila no Mongo, posse de 60 s renovada a cada 15 s e espera
 * crescente. A posse é da sessão; a unidade de retomada é a etapa. O resultado, os itens e a conclusão da etapa saem na
 * mesma transação, condicionada à posse, e uma etapa concluída nunca é chamada de novo. No reprocessamento, a entrada
 * igual (`inputHash`) reaproveita o resultado sem chamar a IA.
 */
const LEASE = 60000
const RENEW = 15000
class LostLease extends Error {}
class StageFailure extends Error {
    constructor(
        readonly code: AnalysisFailure,
        /** Repetir não adianta: só o mestre tenta de novo. */
        readonly final = false,
    ) {
        super(code)
    }
}

const instance = () => deployment("livekit").instance
const backoff = (attempts: number) => Math.min(60000, 1000 * 2 ** Math.max(0, attempts))
const stageId = (session: string, key: string) => `${session}:${key}`
export const pendingStage = (session: string, key: string): StageDoc => ({ _id: stageId(session, key), session, key, state: "pending", attempts: 0, next: 0, updatedAt: Date.now() })

/** Transcrição encerrada: cria ou reabre a análise e limpa a pendência na mesma transação. */
export async function queueAnalysis(t: TranscriptDoc) {
    if (!t.analyze) return
    const { settings } = await loadSessionAnalysis()
    const automatic = settings.analysis.enabled && settings.automatic && ["done", "partial", "limit"].includes(t.status)
    const incomplete = t.status !== "done"
    const now = Date.now()
    const analysis = await mongoose.connection.transaction(async (session) => {
        const owned = await transcripts().updateOne({ _id: t._id, analyze: t.analyze }, { $unset: { analyze: 1 } }, { session })
        if (!owned.modifiedCount) return null
        const before = await analyses().findOne({ _id: t._id }, { session })
        if (!before) {
            const doc: AnalysisDoc = {
                _id: t._id,
                instance: t.instance,
                campaignId: t.campaignId,
                createdBy: t.createdBy,
                status: automatic ? "queued" : "disabled",
                revision: 1,
                generation: 1,
                next: 0,
                incomplete,
                published: 0,
                createdAt: now,
                updatedAt: now,
            }
            await analyses().insertOne(doc, { session })
            return doc
        }
        // Nunca iniciada: a transcrição refeita pode iniciar. Já iniciada: só o mestre decide reprocessar.
        const start = before.status === "disabled" && automatic
        return analyses().findOneAndUpdate(
            { _id: t._id },
            { $set: { ...(start ? { status: "queued" as const, next: 0 } : before.status === "disabled" ? {} : { stale: true }), incomplete, updatedAt: now }, $inc: { revision: 1 } },
            { session, returnDocument: "after" },
        )
    })
    if (!analysis) return
    await notifyAnalysis(analysis)
    if (analysis.status === "queued") wakeAnalyses()
}

let timer: ReturnType<typeof setTimeout> | undefined
let running = 0
let held = false
/** Segura o agendamento automático (testes e manutenção); as passadas explícitas continuam funcionando. */
export function holdAnalysisWorker(hold: boolean) {
    held = hold
    if (hold) clearTimeout(timer)
}
export function wakeAnalyses(delay = 0) {
    if (held || (timer && delay)) return
    clearTimeout(timer)
    timer = setTimeout(() => {
        timer = undefined
        void sweepAnalyses().catch(() => logger.warn("Análise de sessão pendente."))
    }, delay)
    timer.unref?.()
}

export async function sweepAnalyses(options: { schedule?: boolean } = {}) {
    if (mongoose.connection.readyState !== 1) return
    const { settings } = await loadSessionAnalysis()
    const image = await advanceImages(settings.attempts)
    if (image !== null && options.schedule !== false) wakeAnalyses(Math.min(60000, Math.max(2000, image - Date.now())))
    const rows = await analyses()
        .find({ instance: instance(), status: { $in: ACTIVE_ANALYSIS } })
        .sort({ next: 1 })
        .limit(24)
        .toArray()
    if (!rows.length) return
    if (options.schedule !== false) {
        // Troca a espera mais longa de uma imagem aguardando cota.
        clearTimeout(timer)
        timer = undefined
        wakeAnalyses(2000)
    }
    const now = Date.now()
    const jobs = rows.filter((a) => a.next <= now && (!a.until || a.until <= now)).slice(0, Math.max(0, settings.concurrency - running))
    running += jobs.length
    await Promise.allSettled(
        jobs.map((a) =>
            work(a._id, settings).finally(() => {
                running--
            }),
        ),
    )
}

/** Retomada na subida e no cron: primeiro as transcrições encerradas cuja análise não chegou a entrar na fila. */
export async function recoverAnalyses() {
    if (mongoose.connection.readyState !== 1) return
    const pending = await transcripts()
        .find({ instance: instance(), analyze: { $exists: true } })
        .limit(50)
        .toArray()
    for (const t of pending) await queueAnalysis(t).catch(() => logger.warn({ session: t._id }, "Fila da análise pendente."))
    await sweepAnalyses()
}

async function work(id: string, settings: SessionAnalysisSettings) {
    const claim = randomUUID(),
        now = Date.now()
    const analysis = await analyses().findOneAndUpdate(
        { _id: id, status: { $in: ACTIVE_ANALYSIS }, next: { $lte: now }, $or: [{ until: { $exists: false } }, { until: { $lte: now } }] },
        { $set: { claim, until: now + LEASE, status: "running", updatedAt: now }, $inc: { revision: 1 } },
        { returnDocument: "after" },
    )
    if (!analysis) return
    const lease = new AbortController()
    const renew = setInterval(
        () =>
            void analyses()
                .updateOne({ _id: id, claim }, { $set: { until: Date.now() + LEASE } })
                .then((result) => {
                    if (!result.matchedCount) lease.abort()
                })
                .catch(() => {}),
        RENEW,
    )
    renew.unref?.()
    try {
        const r = await sessions().findOne({ _id: id })
        if (!r) throw new LostLease()
        await notifyAnalysis(analysis)
        await advance(analysis, r, claim, settings, lease.signal)
    } catch (error) {
        if (!(error instanceof LostLease)) {
            logger.warn({ session: id }, "Análise de sessão interrompida.")
            await analyses().updateOne({ _id: id, claim }, { $set: { next: Date.now() + backoff(3) } })
        }
    } finally {
        clearInterval(renew)
        await analyses().updateOne({ _id: id, claim }, { $unset: { claim: 1, until: 1 } })
    }
}

const terminal = (stage: StageDoc, max: number) => stage.state === "done" || (stage.state === "failed" && stage.attempts >= max)
const digestsOf = (all: StageDoc[]) => all.filter((s) => stageKindOf(s.key) === "digest")
/** Uma leitura que falhou de vez não segura o resto: as próximas usam as janelas que deram certo. */
function ready(stage: StageDoc, all: StageDoc[], max: number) {
    if (stage.key === "facts") return true
    if (all.find((s) => s.key === "facts")?.state !== "done") return false
    if (stageKindOf(stage.key) === "digest") return true
    const needs = stage.key === "highlights" ? ["recap"] : stageKindOf(stage.key) === "wiki" ? ["recap", "analysis"] : []
    const before = all.filter((s) => needs.includes(s.key))
    return [...digestsOf(all), ...before].every((s) => terminal(s, max))
}

async function advance(analysis: AnalysisDoc, r: Recording, claim: string, settings: SessionAnalysisSettings, signal: AbortSignal) {
    const max = settings.attempts,
        id = analysis._id
    await stages().updateOne({ _id: stageId(id, "facts") }, { $setOnInsert: pendingStage(id, "facts") }, { upsert: true })
    for (;;) {
        if (signal.aborted) throw new LostLease()
        const all = (await stages().find({ session: id, key: { $not: isImageStage } }).toArray()).sort((a, b) => a.key.localeCompare(b.key, "en", { numeric: true }))
        const open = all.filter((s) => !terminal(s, max) && ready(s, all, max))
        const stage = open.find((s) => s.next <= Date.now())
        if (!stage) {
            if (!open.length) return settle(analysis, claim, all)
            await analyses().updateOne({ _id: id, claim }, { $set: { next: Math.min(...open.map((s) => s.next)) } })
            return
        }
        try {
            if (stage.key === "facts") await factsStep(analysis, r, claim)
            else await aiStep(analysis, r, claim, stage, all, settings, signal)
        } catch (error) {
            if (error instanceof LostLease || signal.aborted) throw new LostLease()
            const failure = error instanceof StageFailure ? error : new StageFailure("internal")
            const attempts = failure.final ? max : stage.attempts + 1
            logger.warn({ session: id, stage: stage.key, code: failure.code, attempts }, "Etapa da análise falhou.")
            await commit(id, claim, async (session) => {
                await stages().updateOne({ _id: stage._id }, { $set: { state: "failed", attempts, code: failure.code, next: Date.now() + backoff(attempts), updatedAt: Date.now() } }, { session })
            })
        }
        await notifyAnalysis(analysis)
    }
}

/** Escreve só se a posse ainda for desta passada; renova o prazo e a revisão no mesmo commit. */
async function commit(id: string, claim: string, write: (session: ClientSession) => Promise<void>) {
    await mongoose.connection.transaction(async (session) => {
        const now = Date.now()
        const owned = await analyses().updateOne({ _id: id, claim }, { $set: { until: now + LEASE, updatedAt: now }, $inc: { revision: 1 } }, { session })
        if (!owned.matchedCount) throw new LostLease()
        await write(session)
    })
}

/** Dados da mesa e feitos objetivos, sem IA. Define as próximas etapas pelo tamanho da transcrição. */
async function factsStep(analysis: AnalysisDoc, r: Recording, claim: string) {
    const id = analysis._id
    // Antes de ler: uma correção feita daqui em diante volta a marcar a análise como desatualizada.
    await analyses().updateOne({ _id: id, claim }, { $unset: { stale: 1 } })
    const facts = await loadFacts(r)
    const windows = (await sessionWindows(id)).length
    const next = windows ? [...Array.from({ length: windows }, (_, n) => `digest:${n}`), "recap", "points", "analysis", "feats", "highlights", ...WIKI_GROUPS.map((group) => `wiki:${group}`)] : []
    await commit(id, claim, async (session) => {
        await stages().updateOne({ _id: stageId(id, "facts") }, { $set: { state: "done", output: facts, updatedAt: Date.now() }, $unset: { code: 1 } }, { session })
        await stages().deleteMany({ session: id, key: { $nin: ["facts", ...next], $not: isImageStage } }, { session })
        for (const key of next) await stages().updateOne({ _id: stageId(id, key) }, { $setOnInsert: pendingStage(id, key) }, { upsert: true, session })
        await saveItems(analysis, "facts", "feat", objectiveDrafts(facts), session)
    })
}

function build(key: string, input: StageInput): Promise<AiStage | null> | AiStage | null {
    const [kind, n] = key.split(":")
    if (kind === "digest") return digestStage(input, Number(n))
    if (kind === "recap") return recapStage(input)
    if (kind === "points") return pointsStage(input)
    if (kind === "analysis") return analysisStage(input)
    if (kind === "feats") return featsStage(input)
    if (kind === "highlights") return highlightsStage(input)
    if (kind === "wiki") return wikiStage(input, wikiGroupOfKey(key))
    throw new StageFailure("internal", true)
}

async function aiStep(analysis: AnalysisDoc, r: Recording, claim: string, stage: StageDoc, all: StageDoc[], settings: SessionAnalysisSettings, signal: AbortSignal) {
    const digests = digestsOf(all)
    const isDigest = stageKindOf(stage.key) === "digest"
    if (!isDigest && !digests.some((s) => s.state === "done")) throw new StageFailure("dependency", true)
    const facts = all.find((s) => s.key === "facts")!.output as SessionFacts
    const events = isDigest ? [] : digests.flatMap((s) => (s.state === "done" ? ((s.output as DigestEvent[] | null) ?? []) : []))
    const outputOf = (key: string) => all.find((s) => s.key === key && s.state === "done")?.output ?? null
    const input = await build(stage.key, { r, facts, events, recap: outputOf("recap") as RecapOutput | null, insights: (outputOf("analysis") as InsightOutput | null) ?? [] })
    let result: Pick<StageDoc, "output" | "inputHash" | "provider" | "model" | "usage"> = { output: null, inputHash: hashOf(null) }
    if (input) {
        const agent = settings.analysis
        const inputHash = hashOf(input.prompt, input.ids, agent.provider, agent.model, agent.agent, agent.variant, agent.temperature, agent.instructions)
        result = stage.inputHash === inputHash && stage.output ? { output: stage.output, inputHash } : { ...(await generate(analysis, stage, input, settings, signal)), inputHash }
    }
    const drafts = input && result.output ? input.drafts(result.output) : null
    const references = stage.key === "highlights" ? await referenceOptions(analysis.campaignId, analysis._id) : null
    await commit(analysis._id, claim, async (session) => {
        await stages().updateOne({ _id: stage._id }, { $set: { ...result, state: "done", updatedAt: Date.now() }, $unset: { code: 1 } }, { session })
        if (!isDigest) await saveItems(analysis, stage.key, drafts?.group ?? "recap", drafts?.list ?? [], session)
        if (references) await pickImages(analysis, settings, references, session)
    })
}

async function generate(analysis: AnalysisDoc, stage: StageDoc, input: AiStage, settings: SessionAnalysisSettings, signal: AbortSignal) {
    const agent = settings.analysis
    if (!agent.provider || !agent.model || !(await analysisAvailability(settings)).available) throw new StageFailure("unavailable", true)
    const timeout = AbortSignal.timeout(settings.timeoutSeconds * 1000)
    const { generateAiText } = await import("@/lib/ai/stream")
    let answer: Awaited<ReturnType<typeof generateAiText>>
    try {
        answer = await generateAiText({
            provider: agent.provider,
            model: agent.model,
            agent: agent.agent,
            variant: agent.variant,
            temperature: agent.temperature,
            maxOutputTokens: agent.maxOutputTokens,
            instructions: agent.instructions.trim(),
            prompt: input.prompt,
            title: "Análise de sessões",
            signal: AbortSignal.any([signal, timeout]),
            endUser: aiEndUserOf(analysis.createdBy),
            consumption: { origin: "campaign-session-analysis", subject: analysis._id },
            // `dispatch` impede as repetições internas da SDK e tira o texto do erro do log.
            dispatch: async () => {},
        })
    } catch {
        if (signal.aborted) throw new LostLease()
        throw new StageFailure(timeout.aborted ? "timeout" : "provider")
    }
    if (signal.aborted) throw new LostLease()
    const output = input.parse(answer.text)
    if (output === null) throw new StageFailure("invalid")
    return {
        output,
        provider: agent.provider,
        model: agent.model,
        usage: { input: answer.usage?.inputTokens ?? 0, output: answer.usage?.outputTokens ?? 0, cost: answer.usage?.costUsd ?? null },
    }
}

async function settle(analysis: AnalysisDoc, claim: string, all: StageDoc[]) {
    const failed = all.filter((s) => s.state === "failed")
    const status: AnalysisStatus = failed.some((s) => s.key === "facts") ? "failed" : failed.length ? "partial" : "review"
    const now = Date.now()
    const saved = await analyses().updateOne({ _id: analysis._id, claim }, { $set: { status, updatedAt: now }, $inc: { revision: 1 }, $unset: { claim: 1, until: 1 } })
    if (saved.matchedCount) await notifyAnalysis(analysis)
}
