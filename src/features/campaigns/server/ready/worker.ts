import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { setup } from "../../battlemaps/schema"
import { CampaignModel } from "../../models"
import { castMembers } from "../../models/cast"
import { readyRuns, type ReadyRunDoc, type ReadyStep } from "../../models/ready"
import { NOTHING_FOUND, READY_LIMITS as L, SCRIPT_KEY, type StepResult } from "../../ready/constants"
import { resultOf, summaryOf } from "../../ready/rules"
import { NO_EDIT } from "../../scene-prep/schema"
import { command } from "../battlemaps/command"
import { recover as recoverBattlemaps } from "../battlemaps/recovery"
import { planOf, prepareCast } from "../cast/commands"
import { fixesOf } from "../cast/fix"
import { estimateCast } from "../cast/queries"
import { loadMaster, mayRead, type Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { actor } from "../media/access"
import { claimed, countItems, countResume, runEnded, runStarted } from "../preparation-telemetry"
import { choosePlace, retryPlace, startPlaces } from "../scene-prep/commands"
import { groundOf } from "../scene-prep/ground"
import { generateDescription, readDescription } from "../scene-prep/describe"
import { startPreps } from "../session-prep/commands"
import { estimatePreps } from "../session-prep/queries"
import { createRecords } from "../session-prep/records"
import { backoff, free, LEASE, leased, LostLease } from "../structure/job"
import { CHARGED_ART, LEVEL_IMAGES, prepInput, selectSteps, uncertain } from "./plan"
import { notifyReady } from "./realtime"
import { draftState, loadReady, readDraft, rememberReady, type ReadyState } from "./sources"
import { wakeReady } from "./wake"

/**
 * Coordenador de "Preparar tudo para jogar" (DND-138). Não gera nada: pede às filas de roteiro, elenco, lugares e Battlemaps e
 * acompanha. Cada recurso continua falhando e sendo retomado sozinho; o que espera uma decisão do mestre fica esperando.
 */
const LOOK = 3000
const REST = 60000
let busy = false

export async function sweepReady(options: { schedule?: boolean } = {}) {
    if (busy || mongoose.connection.readyState !== 1) return
    busy = true
    try {
        for (let doc = await claim(); doc; doc = await claim()) await work(doc)
    } catch (error) {
        logger.warn({ module: "campaign-ready", reason: (error as Error)?.name }, "Preparação da sessão pendente.")
    } finally {
        busy = false
    }
    if (options.schedule === false) return
    const next = await readyRuns().findOne({ instance: instance(), state: { $in: ["running", "waiting"] } }, { sort: { next: 1 }, projection: { next: 1 } })
    if (next) wakeReady(Math.min(REST, Math.max(LOOK, next.next - Date.now())))
}
async function claim() {
    const now = Date.now()
    const own = { claim: randomUUID(), until: now + LEASE }
    const before = await readyRuns().findOneAndUpdate({ instance: instance(), state: { $in: ["running", "waiting"] }, ...free(now) }, { $set: own }, { sort: { next: 1 }, returnDocument: "before" })
    return claimed(before, own, before?.operation)
}

interface Job {
    run: ReadyRunDoc
    master: Master
    signal: AbortSignal
}
const owner = (run: ReadyRunDoc) => ({ _id: run._id, claim: run.claim!, operation: run.operation, state: run.state })
/** Grava só se a posse ainda for desta passada: parar ou recomeçar a rodada a derruba. */
async function commit(run: ReadyRunDoc, set: Partial<ReadyRunDoc> = {}, code?: string) {
    const now = Date.now()
    const saved = await readyRuns().updateOne(owner(run), { $set: { steps: run.steps, until: now + LEASE, updatedAt: now, ...set } })
    if (!saved.matchedCount) throw new LostLease()
    Object.assign(run, set)
    // Sem o tempo: a rodada passa por outras filas e pela espera do mestre, e não daria para dizer quanto foi trabalho.
    if (set.state === "done") runEnded("ready.run", {}, outcome(run.steps), code)
}
function outcome(steps: readonly ReadyStep[]) {
    if (!steps.some((step) => step.state === "failed")) return "ok"
    return steps.some((step) => step.state === "done") ? "partial" : "error"
}

async function work(run: ReadyRunDoc) {
    const before = JSON.stringify([run.state, run.steps])
    let lost = false
    await leased(
        () => readyRuns().updateOne(owner(run), { $set: { until: Date.now() + LEASE } }),
        async (signal) => {
            // Só a primeira passada diz quanto a rodada esperou: depois dela, `updatedAt` já andou.
            await runStarted("ready.run", run, { round: run.operation, since: run.updatedAt === run.startedAt ? run.startedAt : undefined }, (metered) => readyRuns().updateOne(owner(run), { $set: { metered } }))
            try {
                if (!(await mayRead(run.campaignId, run.ownerId))) return await end(run, "O acesso à campanha mudou.", "access")
                await pass({ run, signal, master: await loadMaster(run.campaignId, run.ownerId) })
            } catch (error) {
                lost = error instanceof LostLease || signal.aborted
                if (lost) return
                const attempts = run.attempts + 1
                logger.warn({ module: "campaign-ready", campaignId: run.campaignId, sessionId: run._id, attempts, reason: (error as Error)?.name }, "Uma passada da preparação da sessão falhou.")
                if (attempts >= L.attempts) await end(run, "A preparação parou por uma falha. Tente de novo.").catch(() => undefined)
                else
                    await commit(run, { attempts, next: Date.now() + backoff(attempts) }).then(
                        () => countResume("ready.run", "automatic"),
                        () => undefined,
                    )
            }
        },
    )
    if (lost) return
    await readyRuns().updateOne({ _id: run._id, claim: run.claim! }, { $unset: { claim: 1, until: 1 } }).catch(() => undefined)
    if (JSON.stringify([run.state, run.steps]) !== before) await notifyReady(run.campaignId, run.ownerId)
}
async function end(run: ReadyRunDoc, note: string, code?: string) {
    for (const step of run.steps) if (step.state === "pending" || step.state === "sent" || step.state === "waiting") Object.assign(step, { state: "failed", note })
    await commit(run, { state: "done" }, code)
}

const idOf = (step: ReadyStep) => step.key.slice(step.key.indexOf(":") + 1)
const set = (step: ReadyStep, state: ReadyStep["state"], note = "", result?: StepResult) => {
    delete step.result
    return Object.assign(step, { state, note }, result && { result })
}
const open = (step: ReadyStep) => step.state === "pending" || step.state === "sent" || step.state === "waiting"
const message = (error: unknown) => {
    if (error instanceof DomainError) return error.message
    throw error
}

/** Cabe no teto? Sem preço conhecido, um teto não tem como valer: a parte fica de fora e diz por quê. */
function afford(run: ReadyRunDoc, step: ReadyStep, usd: number | null): boolean {
    if (run.limitUsd !== null) {
        const spent = run.steps.reduce((sum, row) => sum + (row.usd ?? 0), 0)
        if (usd === null) return set(step, "skipped", "Sem preço conhecido, não dá para respeitar o teto. Prepare sem teto ou por este item.") && false
        if (spent + usd > run.limitUsd) return set(step, "skipped", "Passaria do teto de gasto.") && false
    }
    step.usd = step.usd === null || usd === null ? null : (step.usd ?? 0) + usd
    return true
}

async function pass(job: Job) {
    const { run, master } = job
    let state = await loadReady(master, run._id)
    const script = run.steps.find((step) => step.key === SCRIPT_KEY)
    if (script && open(script)) await runScript(job, script, state)
    if (!run.expanded && !(script && open(script))) {
        if (state.sources.prep.blocks.length) {
            state = await loadReady(master, run._id)
            const found = await selectSteps(master, run._id, state, { level: run.level, scenes: run.scenes, coordinated: run.coordinated })
            const known = new Set(run.steps.map((step) => step.key))
            run.steps.push(...[...found.cast, ...found.documents, ...found.places, ...found.waiting].filter((step) => !known.has(step.key)))
        }
        await commit(run, { expanded: true })
    }
    if (run.expanded) {
        await runDocuments(job, state)
        await runCast(job, state)
        await runPlaces(job, state)
    }
    const going = run.steps.some((step) => step.state === "pending" || step.state === "sent")
    const waiting = run.steps.some((step) => step.state === "waiting")
    const left = going || waiting ? null : await loadReady(master, run._id)
    if (left) await rememberReady(master, run._id, left)
    await commit(run, { state: going ? "running" : waiting ? "waiting" : "done", attempts: 0, next: Date.now() + (going ? LOOK : REST) })
    if (left) countLeft(job, left)
}
/** O que a rodada resolveu, o que não conseguiu e o que ainda falta na sessão, uma vez por rodada (DND-181). */
function countLeft({ run }: Job, { items }: ReadyState) {
    const results = run.steps.map((step) => resultOf(step, run.level))
    // Feito, mas ainda à espera de alguém, já conta no que falta.
    const open = new Set(items.filter((item) => item.state !== "ready").map((item) => item.key))
    countItems("ready", "resolved", run.steps.filter((step, i) => (results[i] === "made" || results[i] === "reused") && !open.has(step.key)).length)
    countItems("ready", "skipped", results.filter((result) => result === "none" || result === "skipped").length)
    countItems("ready", "remaining", summaryOf(items.filter((item) => !item.out)).solve)
}

async function runScript({ run, master }: Job, step: ReadyStep, { sources: { prep } }: ReadyState) {
    if (prep.run?.state === "running") return set(step, "sent")
    if (step.state === "sent") return prep.run?.state === "ready" ? set(step, "done", "", "made") : set(step, prep.blocks.length ? "done" : "failed", prep.run?.failure ?? "A preparação do roteiro parou.")
    if (prep.blocks.length && prep.run?.state !== "failed") return set(step, "done", "", "reused")
    try {
        const input = await prepInput(master, prep)
        if (!afford(run, step, (await estimatePreps(master, input)).usd)) return
        // Gravado antes de pedir: se o processo cair, o gasto previsto já conta no teto.
        await commit(run)
        await startPreps(master, input)
        set(step, "sent")
    } catch (error) {
        set(step, "failed", message(error))
    }
    await commit(run)
}

async function runDocuments({ run, master }: Job, { items }: ReadyState) {
    for (const step of run.steps) {
        if (!step.key.startsWith("document:") || step.state !== "pending") continue
        const item = items.find((row) => row.key === step.key)
        if (!item) set(step, "skipped", "Saiu do roteiro.")
        else if (!item.target) {
            const [blockId, rowId] = idOf(step).split(":")
            await createRecords(master, run._id, { items: [{ blockId: blockId!, rowId: rowId! }] }).then(() => set(step, "done", "Registro criado, só para você. Confira antes de revelar.", "made"), (error: unknown) => set(step, "failed", message(error)))
        } else set(step, "done", "", "reused")
        await commit(run)
    }
}

const FIX_FAILED = "A correção não encontrou qual PV vale. A escolha é sua."
async function runCast({ run, master }: Job, { items }: ReadyState) {
    const steps = run.steps.filter((step) => step.key.startsWith("cast:") && open(step))
    if (!steps.length) return
    const images = LEVEL_IMAGES[run.level]
    const docs = new Map((await castMembers().find({ campaignId: master.campaignId, _id: { $in: steps.map(idOf) } }).toArray()).map((doc) => [doc._id, doc]))
    const fixes = await fixesOf([...docs.values()])
    const ask: { step: ReadyStep; item: { id: string; revision: number } }[] = []
    for (const step of steps) {
        const doc = docs.get(idOf(step))
        const item = items.find((row) => row.key === step.key)
        const note = item?.state === "decide" ? item.detail : ""
        if (!doc?.listed) set(step, "skipped", "Saiu do roteiro.")
        else if (doc.busy) set(step, "sent")
        else if (step.state === "sent") {
            if (doc.sheet.state === "failed" || doc.image.state === "failed") set(step, "failed", item?.detail ?? "Falhou.")
            else if (planOf(doc, images, fixes.get(doc._id))) set(step, "skipped", "Parou antes de terminar.")
            else if (step.fix && !doc.fix?.done) set(step, "skipped", FIX_FAILED, "none")
            else set(step, "done", note, "made")
        } else if (!planOf(doc, images, fixes.get(doc._id))) set(step, "done", note, "reused")
        else if (uncertain(doc) && !run.only) set(step, "skipped", "A imagem pode ter sido cobrada. Tente de novo neste participante se quiser gerar outra.")
        else {
            const seen = { id: doc._id, revision: doc.revision }
            const plan = planOf(doc, images, fixes.get(doc._id))
            if (plan?.fix && !plan.image && !plan.record) step.fix = true
            const price = await estimateCast(master, run._id, { items: [seen], images })
            if (afford(run, step, price.images ? null : price.usd)) ask.push({ step, item: seen })
        }
    }
    await commit(run)
    if (!ask.length) return
    try {
        await prepareCast(master, run._id, { items: ask.map(({ item }) => item), images })
        for (const { step } of ask) set(step, "sent")
    } catch (error) {
        message(error)
        // Um participante com problema não segura os outros.
        for (const { step, item } of ask) await prepareCast(master, run._id, { items: [item], images }).then(() => set(step, "sent"), (reason: unknown) => set(step, "failed", message(reason)))
    }
    await commit(run)
}

async function runPlaces(job: Job, state: ReadyState) {
    const steps = job.run.steps.filter((step) => step.key.startsWith("place:") && open(step))
    if (steps.some((step) => step.draft)) {
        // Uma geração que o reinício derrubou vira falha no rascunho, sem ser paga de novo.
        const { campaignId, userId } = job.master
        await actor(campaignId, userId).then((a) => recoverBattlemaps(a)).catch((error: unknown) => logger.warn({ module: "campaign-ready", campaignId, reason: (error as Error)?.name }, "Não foi possível conferir os mapas em geração."))
    }
    for (const step of steps) {
        if (job.signal.aborted) throw new LostLease()
        try {
            await runPlace(job, step, state)
        } catch (error) {
            set(step, "failed", message(error))
        }
        await commit(job.run)
    }
}

/** Um lugar: procura o que já existe e, no nível completo, descreve, pede a planta, espera o aceite, pede a arte e espera de novo. */
async function runPlace({ run, master }: Job, step: ReadyStep, { items, sources }: ReadyState) {
    const id = idOf(step)
    const place = sources.places.places.find((row) => row.id === id)
    const item = items.find((row) => row.key === step.key)
    if (!place || !item) return set(step, "skipped", "Saiu do roteiro.")
    if (item.state === "ready" || item.state === "adjust") return set(step, "done", "", step.draft ? "made" : "reused")
    if (place.run?.running) return set(step, "sent", "Procurando o que já existe.")

    if (!step.draft) {
        const failed = [place.run?.image, place.run?.origin].find((row) => row?.state === "failed")
        if (!step.phase) {
            step.phase = "search"
            await commit(run)
            if (failed) await retryPlace(master, id, place.run!.revision)
            else await startPlaces(master, { sessionId: run._id, scenes: [id], limitUsd: null })
            return set(step, "sent", "Procurando o que já existe.")
        }
        if (failed) return set(step, "failed", failed.failure ?? "A busca falhou.")
        if (place.run?.source || place.run?.origin.candidates.length) return set(step, "waiting", item.detail)
        if (run.level !== "full") return set(step, "skipped", NOTHING_FOUND, "none")
        return describe(run, master, step, id)
    }

    const draft = await readDraft(master, step.draft)
    if (!draft) {
        step.draft = undefined
        step.phase = undefined
        step.ground = undefined
        return set(step, "failed", "O rascunho do mapa não existe mais.")
    }
    const { phase, note, charged } = draftState(draft)
    if (phase === "working") return set(step, "sent", note)
    if (phase === "plan") return set(step, "waiting", "Aprove a planta para gerar a arte.")
    if (phase === "art") return set(step, "waiting", "Confira a arte e salve o mapa.")
    if (phase === "saved") {
        if (step.phase === "link") return set(step, "waiting", item.detail)
        await choosePlace(master, id, place.run?.revision ?? null, { kind: "map", source: { source: "map", id: draft.mapId!, versionId: draft.versionId! }, edit: NO_EDIT, name: place.title.trim().slice(0, 120) || "Mapa da cena" }, step.ground)
        step.phase = "link"
        return set(step, "sent", "Ligando o mapa à cena.")
    }
    // Falhou nesta rodada: pode ter sido cobrada, e só outro pedido do mestre a repete.
    if (phase === "failed" && step.state !== "pending") return set(step, "failed", note)
    if (charged && run.coordinated) return set(step, "skipped", CHARGED_ART)
    if (run.level !== "full") return set(step, "skipped", "Esta rodada foi confirmada sem gerar mapas. Use o nível Completo.")
    const next = draft.current.plan ? "image" : "plan"
    if (!afford(run, step, null)) return
    step.phase = next
    await commit(run)
    await battlemap(run, master, step, next, draft.id, draft.revision)
    set(step, "sent", next === "image" ? "Gerando a arte do mapa." : "Gerando a planta do mapa.")
}

async function describe(run: ReadyRunDoc, master: Master, step: ReadyStep, sceneId: string) {
    const { request, revision, generating, failure } = await readDescription(master, sceneId)
    if (generating) return set(step, "sent", "Descrevendo o lugar.")
    if (!request.description.trim()) {
        if (step.phase === "describe") return set(step, "failed", failure ?? "A descrição do lugar não saiu.")
        if (!afford(run, step, null)) return
        step.phase = "describe"
        await commit(run)
        await generateDescription(master, sceneId, revision, `ready:${run.operation}:${sceneId}`)
        return set(step, "sent", "Descrevendo o lugar.")
    }
    const input = setup.safeParse(request)
    if (!input.success) return set(step, "waiting", "Complete o pedido do mapa desta cena.")
    if (!afford(run, step, null)) return
    // A mesma operação devolve o mesmo rascunho: uma queda aqui não abre outro.
    const draft = await battlemap(run, master, step, "create", undefined, 0, input.data)
    step.draft = draft.id
    step.ground = await groundOf(master.campaignId, sceneId, request.description)
    step.phase = "plan"
    await commit(run)
    await battlemap(run, master, step, "plan", draft.id, draft.revision)
    set(step, "sent", "Gerando a planta do mapa.")
}

/** Sem a autorização, o pedido da planta é o mesmo de antes: repeti-lo depois de uma atualização devolve o que ele já fez. */
async function battlemap(run: ReadyRunDoc, master: Master, step: ReadyStep, cmd: string, id: string | undefined, revision: number, input: unknown = cmd === "plan" && run.repair ? { repair: true } : {}) {
    const [a, campaign] = await Promise.all([actor(master.campaignId, master.userId), CampaignModel.findById(master.campaignId).select("accessVersion").lean()])
    return command(a, { id, cmd, revision, accessVersion: campaign?.accessVersion ?? 0, operation: `ready:${run.operation}:${idOf(step)}:${cmd}`, input })
}
