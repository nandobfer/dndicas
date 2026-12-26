import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { oneShotRuns, type OneShotRunDoc } from "../../models/oneshot"
import { readyRuns } from "../../models/ready"
import { ONE_SHOT_LIMITS as L, type OneShotPause, type OneShotStep } from "../../oneshot/constants"
import { currentStage, sessionRows, undelivered, usable } from "../../oneshot/rules"
import { loadPlanning } from "../defaults"
import { loadMaster, mayRead, type Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { claimed, countOneShotCost, countOneShotPause, countResume, oneShotEnding, runStarted } from "../preparation-telemetry"
import { startReady } from "../ready/commands"
import { estimateReady } from "../ready/queries"
import { resumeReady } from "../ready/recovery"
import { backoff, free, LEASE, leased, LostLease } from "../structure/job"
import { markUsable } from "./milestone"
import { notifyOneShot } from "./realtime"
import { requestOf, stopAsked } from "./requests"
import { leftBy, loadOneShot, retryable, stagesOf, type OneShotLoaded } from "./sources"
import { spentSince } from "./spending"
import { wakeOneShots } from "./wake"

/**
 * Coordenador de "Preparar one-shot" (DND-174). Não gera nem aprova nada: pede cada etapa às filas que já existem, na ordem, e acompanha. O
 * andamento sai dos próprios recursos, então o que já vale é pulado, venha de onde vier.
 */
const LOOK = 3000
const REST = 60000
let busy = false

export async function sweepOneShots(options: { schedule?: boolean } = {}) {
    if (busy || mongoose.connection.readyState !== 1) return
    busy = true
    try {
        for (let doc = await claim(); doc; doc = await claim()) await work(doc)
    } catch (error) {
        logger.warn({ module: "campaign-oneshot", reason: (error as Error)?.name }, "Preparação da one-shot pendente.")
    } finally {
        busy = false
    }
    if (options.schedule === false) return
    const next = await oneShotRuns().findOne({ instance: instance(), state: { $in: ["running", "waiting"] } }, { sort: { next: 1 }, projection: { next: 1 } })
    if (next) wakeOneShots(Math.min(REST, Math.max(LOOK, next.next - Date.now())))
}
async function claim() {
    const now = Date.now()
    const own = { claim: randomUUID(), until: now + LEASE }
    const before = await oneShotRuns().findOneAndUpdate({ instance: instance(), state: { $in: ["running", "waiting"] }, ...free(now) }, { $set: own }, { sort: { next: 1 }, returnDocument: "before" })
    return claimed(before, own, before?.operation)
}

interface Job {
    run: OneShotRunDoc
    master: Master
    signal: AbortSignal
}
const owner = (run: OneShotRunDoc) => ({ _id: run._id, claim: run.claim!, operation: run.operation, state: run.state })
/** Grava só se a posse ainda for desta passada: parar ou recomeçar a rodada a derruba. */
async function commit(run: OneShotRunDoc, set: Partial<OneShotRunDoc> = {}) {
    const now = Date.now()
    const { asked, resources, estimates } = run
    const saved = await oneShotRuns().updateOne(owner(run), { $set: { asked, resources, estimates, until: now + LEASE, updatedAt: now, ...set } })
    if (!saved.matchedCount) throw new LostLease()
    Object.assign(run, set)
}

/** O gasto desta rodada que a coleta ainda não contou. */
export async function unbilled(run: Pick<OneShotRunDoc, "_id" | "startedAt" | "billed">) {
    const spent = await spentSince(run._id, run.startedAt).catch(() => null)
    if (!spent) return { billed: run.billed, count: () => undefined }
    const billed = { charged: spent.charged, estimated: spent.estimated, unknown: spent.uncharged }
    // Calculado agora: gravar a rodada troca `run.billed` antes de contar.
    const added = { charged: billed.charged - run.billed.charged, estimated: billed.estimated - run.billed.estimated, unknown: billed.unknown - run.billed.unknown }
    return { billed, count: () => countOneShotCost(added) }
}

const shown = ({ state, step, pause, asked, resources }: OneShotRunDoc) => JSON.stringify([state, step, pause, asked, resources])
async function work(run: OneShotRunDoc) {
    const before = shown(run)
    let lost = false
    await leased(
        () => oneShotRuns().updateOne(owner(run), { $set: { until: Date.now() + LEASE } }),
        async (signal) => {
            await runStarted("oneshot.prepare", run, { round: run.operation, since: run.updatedAt === run.startedAt ? run.startedAt : undefined }, (metered) => oneShotRuns().updateOne(owner(run), { $set: { metered } }))
            try {
                if (!(await mayRead(run._id, run.ownerId))) return await fail(run, "O acesso à campanha mudou.", "access")
                const master = await loadMaster(run._id, run.ownerId)
                if ((await loadPlanning(run._id)).format !== "one_shot") return await fail(run, "Esta campanha não é mais uma one-shot.", "changed")
                await pass({ run, signal, master })
            } catch (error) {
                lost = error instanceof LostLease || signal.aborted
                if (lost) return
                const attempts = run.attempts + 1
                logger.warn({ module: "campaign-oneshot", campaignId: run._id, step: run.step, attempts, reason: (error as Error)?.name, code: (error as { code?: unknown })?.code }, "Uma passada da preparação da one-shot falhou.")
                // O que já foi pedido continua na fila do próprio recurso.
                if (error instanceof DomainError && !PASSING.has(error.code ?? "")) await fail(run, error.message, error.code === "AI_UNAVAILABLE" ? "unavailable" : undefined).catch(() => undefined)
                else if (attempts >= L.attempts) await fail(run, "A preparação parou por uma falha. Tente de novo.").catch(() => undefined)
                else
                    await commit(run, { attempts, next: Date.now() + backoff(attempts) }).then(
                        () => countResume("oneshot.prepare", "automatic"),
                        () => undefined,
                    )
            }
        },
    )
    if (lost) return
    await oneShotRuns().updateOne({ _id: run._id, claim: run.claim! }, { $unset: { claim: 1, until: 1 } }).catch(() => undefined)
    if (shown(run) !== before) await notifyOneShot(run._id, run.ownerId)
}
/** Outra janela mexeu no mesmo recurso, ou ele já corre: a próxima passada relê e decide de novo. */
const PASSING = new Set(["REVISION_CONFLICT", "STRUCTURE_RUNNING", "CHAPTER_RUNNING", "SESSION_RUNNING", "READY_RUNNING"])

async function fail(run: OneShotRunDoc, failure: string, code?: string, result: "error" | "partial" = "error") {
    const { billed, count } = await unbilled(run)
    const ending = oneShotEnding(run, result, code)
    await commit(run, { state: "failed", failure, pause: null, billed, ...ending.set })
    count()
    ending.count()
}
async function pause(run: OneShotRunDoc, step: OneShotStep, kind: OneShotPause, usd: number | null = null) {
    const first = run.state !== "waiting" || run.step !== step || run.pause?.kind !== kind
    await commit(run, { state: "waiting", step, pause: { kind, usd }, failure: null, attempts: 0, next: Date.now() + REST })
    if (first) countOneShotPause(step)
}
const follow = (run: OneShotRunDoc, step: OneShotStep) => commit(run, { state: "running", step, pause: null, failure: null, attempts: 0, next: Date.now() + LOOK })

/** Quanto ainda cabe no teto. Nulo: sem teto. Com respostas sem preço, o previsto vale no lugar do que não se sabe. */
async function roomLeft(run: OneShotRunDoc): Promise<number | null> {
    if (run.limitUsd === null) return null
    const { usd, unknown } = await spentSince(run._id, run.startedAt)
    const planned = run.estimates.reduce((sum, row) => sum + (row.usd ?? 0), 0)
    return Math.max(0, run.limitUsd - (unknown ? Math.max(usd, planned) : usd))
}

/**
 * Guarda o que cada preparação de sessão deixou, em toda passada e antes de concluir: Continuar e a Conferência a trocam por outra, e a da
 * sessão já jogada deixa de ser lida.
 */
async function keepResults({ resources }: OneShotRunDoc, { ready }: OneShotLoaded) {
    for (const [id, mine] of Object.entries(resources)) {
        const doc = ready.get(id) ?? (await readyRuns().findOne({ _id: id }))
        const left = leftBy(doc, mine.operation)
        if (!left) continue
        mine.results = { ...mine.results, ...left }
        // O mestre já começou outra por cima dela: a fila a recebeu, e ela não é pedida de novo.
        if (doc!.operation !== mine.operation) mine.seen = true
    }
}

async function pass(job: Job) {
    const { run, master, signal } = job
    // Parada pelo teto: só o mestre a solta.
    if (run.state === "waiting" && run.pause && run.pause.kind !== "review") return commit(run, { next: Date.now() + REST })
    const loaded = await loadOneShot(master)
    if (signal.aborted) throw new LostLease()
    await keepResults(run, loaded)
    const current = currentStage(stagesOf({ ...loaded, run }))
    if (!current) return finish(run, loaded)
    const { step, stage } = current
    if (step === "resources") return runResources(job, loaded)
    if (stage === "running") return follow(run, step)
    if (stage === "review") return pause(run, step, "review")

    // Um recurso com a mesma revisão de quando foi pedido não chegou a sair: a queda aconteceu entre gravar e pedir.
    const request = step === "materials" ? null : await requestOf(master, loaded, step, (key, revision) => !(key in run.asked) || run.asked[key] === revision, run.story)
    if (!request) return fail(run, failureOf(current), "changed")
    const again = Object.keys(request.revisions).every((key) => key in run.asked)
    if (!again) {
        const [usd, room] = await Promise.all([request.estimate(), roomLeft(run)])
        if (room !== null && (usd === null || usd > room)) return pause(run, step, usd === null ? "price" : "budget", usd)
        run.estimates = [...run.estimates, { step, usd }]
    }
    run.asked = { ...run.asked, ...request.revisions }
    // Gravado antes de pedir: a retomada compara as revisões e não pede duas vezes.
    await commit(run, { state: "running", step, pause: null })
    await ask(job, async () => {
        try {
            await request.send()
        } catch (error) {
            // Nada disto saiu, ou outra janela saiu na frente: a próxima passada parte do que existir.
            if (error instanceof DomainError) for (const key of Object.keys(request.revisions)) delete run.asked[key]
            throw error
        }
    })
    await follow(run, step)
}
function failureOf({ step, detail, parts }: { step: OneShotStep; detail: string; parts: { title: string; stage: string; detail: string }[] }) {
    const failed = parts.filter((part) => part.stage === "failed")
    if (step === "materials") return `${detail} Tente a leitura de novo em Materiais ou continue sem ele.`
    if (step === "story" && !parts.length && detail.startsWith("Parte")) return "Escreva uma ideia ou escolha um material para começar a história."
    return failed.length ? failed.map((part) => `${part.title}: ${part.detail}`).join(" ").slice(0, 600) : detail
}

/** Envia o pedido. Se o mestre parou a rodada neste instante, o que acabou de sair também para. */
async function ask({ run, master }: Job, send: () => Promise<unknown>) {
    await send()
    try {
        await commit(run)
    } catch (error) {
        const now = await oneShotRuns().findOne({ _id: run._id }, { projection: { operation: 1, state: 1 } })
        if (now?.operation === run.operation && now.state === "canceled") await stopAsked(master, run, await loadOneShot(master))
        throw error
    }
}

/** Uma sessão por vez, com o que sobrou do teto. As que esperam o mestre não seguram as seguintes. */
async function runResources(job: Job, loaded: OneShotLoaded) {
    const { run, master } = job
    const { sources, ready } = loaded
    let waiting = false
    for (const session of sources.sessions) {
        if (session.lived) continue
        const known = ready.get(session.id)
        const mine = run.resources[session.id]
        if (mine && known?.operation === mine.operation) {
            mine.seen = true
            if (known.state === "running") return follow(run, "resources")
            // Depois de Continuar, o que falhou nela é pedido de novo assim que ela para. O que ela esperava do mestre vai junto.
            if (!mine.again || !retryable(session, known).length) {
                delete mine.again
                if (known.state === "waiting") {
                    // Ele pode ter acabado de aprovar um mapa: a preparação da sessão olha de novo.
                    await resumeReady(session.id)
                    waiting = true
                }
                continue
            }
        } else if (mine?.seen) continue
        if (known?.state === "running") return follow(run, "resources")
        if (!mine || mine.again) {
            const scope = { level: run.level, scenes: null, coordinated: true }
            const { usd, partial } = await estimateReady(master, session.id, scope)
            run.resources = { ...run.resources, [session.id]: { operation: randomUUID(), seen: false, ...(mine ? { after: mine.operation, ...(mine.results ? { results: mine.results } : {}) } : {}) } }
            run.estimates = [...run.estimates, { step: "resources", usd, partial }]
        }
        await commit(run, { state: "running", step: "resources", pause: null })
        const limitUsd = await roomLeft(run)
        const { operation, after } = run.resources[session.id]!
        await ask(job, async () => {
            try {
                await startReady(master, session.id, operation, { level: run.level, scenes: null, limitUsd }, { coordinated: true, after })
            } catch (error) {
                // O que falta nesta sessão só o mestre resolve, na Conferência.
                if (!(error instanceof DomainError) || error.code !== "NOTHING_TO_DO") throw error
                // Sem passos nela, só aqui fica o que a rodada decidiu não repetir.
                const kept = run.resources[session.id]!
                Object.assign(kept, { seen: true, results: { ...kept.results, ...session.left } })
            }
        })
        return follow(run, "resources")
    }
    // Uma falha que Continuar sabe repetir vem antes da espera: um mapa por aprovar não a esconde. A que pode ter sido cobrada fica para o
    // mestre, na Conferência.
    const broken = sources.sessions.flatMap((session) => (ready.get(session.id)?.operation === run.resources[session.id]?.operation ? retryable(session, ready.get(session.id)) : []))
    if (broken.length) return fail(run, broken.map((step) => `${step.name}: ${step.note}`).join(" ").slice(0, 600), "resources", "partial")
    if (waiting) return pause(run, "resources", "review")
    return finish(run, loaded)
}

async function finish(run: OneShotRunDoc, { sources, ready }: Pick<OneShotLoaded, "sources" | "ready">) {
    const steps = Object.entries(run.resources).flatMap(([id, { operation }]) => (ready.get(id)?.operation === operation ? ready.get(id)!.steps : []))
    const rows = sessionRows(sources)
    const { billed, count } = await unbilled(run)
    // Quem diz se tudo foi entregue é a Conferência: o que o nível não cobre nem chega a virar passo.
    const ending = oneShotEnding(run, undelivered(rows) || steps.some((step) => step.state === "failed" || step.state === "skipped") ? "partial" : "ok")
    await commit(run, { state: "done", step: null, pause: null, failure: null, attempts: 0, billed, ...ending.set })
    count()
    ending.count()
    if (usable(rows)) await markUsable(run).catch(() => undefined)
}
