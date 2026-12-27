import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import { oneShotRuns, type OneShotRunDoc } from "../../models/oneshot"
import type { OneShotBudgetInput, OneShotStartInput } from "../../oneshot/schema"
import { currentStage, oneShotStages } from "../../oneshot/rules"
import { STRUCTURE_FAILURES } from "../../structure/constants"
import { loadPlanning } from "../defaults"
import type { Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { countRequest, countResume, oneShotEnding } from "../preparation-telemetry"
import { auditOneShot, notifyOneShot } from "./realtime"
import { stopAsked } from "./requests"
import { loadOneShot, needsStory, readingOf, retryable, type OneShotLoaded } from "./sources"
import { wakeOneShots } from "./wake"
import { unbilled } from "./worker"

/** Começar, continuar, mudar o teto e parar a preparação da one-shot (DND-174). */

const busy = () => new DomainError(409, "Esta one-shot já está sendo preparada. Espere terminar ou pare antes.", "ONE_SHOT_RUNNING")
const changed = () => new DomainError(409, "A preparação mudou em outra janela. Confira como ela está agora.", "REVISION_CONFLICT")

export async function requireOneShot({ campaignId, kind }: Master) {
    if (kind === "adventure" || (await loadPlanning(campaignId)).format !== "one_shot") throw new DomainError(409, "Isto vale só para campanhas no formato one-shot.", "INVALID_STATE")
}
async function requireAgent() {
    const { settings } = await loadCampaignStructurer()
    if (!(await structurerAvailability(settings)).available) throw new DomainError(409, STRUCTURE_FAILURES.unavailable, "AI_UNAVAILABLE")
}
async function announce({ campaignId, userId }: Master, action: string, details: Record<string, unknown> = {}) {
    await auditOneShot(userId, campaignId, { action, ...details })
    await notifyOneShot(campaignId, userId)
}

/** Começa uma rodada. Repetir a mesma operação não começa outra. */
export async function startOneShot(master: Master, operation: string, { level, story, limitUsd }: OneShotStartInput) {
    await requireOneShot(master)
    const { campaignId, userId } = master
    const loaded = await loadOneShot(master, level)
    const before = loaded.run
    if (before?.operation === operation) return
    if (before?.state === "running" || before?.state === "waiting") throw busy()
    const fresh = needsStory(loaded)
    if (fresh && !story) throw new DomainError(400, "Escreva uma ideia ou escolha um material para começar.")
    // A proposta que já existe continua: refazê-la é uma decisão da tela Estruturar.
    const kept = fresh ? story : null
    const current = currentStage(oneShotStages(loaded.sources, { level, ...readingOf(kept ? { story: kept, unread: false } : null, loaded.structure) }))
    // Nos recursos, o que só espera o mestre ou já foi procurado sem resultado se resolve na Conferência.
    const idle = current?.step === "resources" && (current.stage === "review" || (current.stage !== "running" && !loaded.sources.sessions.some((row) => row.resume.length)))
    if (!current || idle) throw new DomainError(409, "Nada aqui precisa ser preparado. Confira o que falta na Conferência.", "NOTHING_TO_DO")
    if (current.step !== "resources") await requireAgent()
    const now = Date.now()
    const run: OneShotRunDoc = {
        _id: campaignId, ownerId: userId, instance: instance(), operation, state: "running", level, story: kept, limitUsd, unread: false, step: current.step, pause: null, failure: null,
        asked: {}, resources: {}, estimates: [], billed: { charged: 0, estimated: 0, unknown: 0 }, attempts: 0, next: now, startedAt: now, updatedAt: now,
    }
    const saving = before
        ? oneShotRuns().replaceOne({ _id: campaignId, operation: before.operation, state: { $nin: ["running", "waiting"] } }, run).then((result) => result.matchedCount > 0)
        : oneShotRuns().insertOne(run).then(() => true)
    const saved = await saving.catch((error: { code?: number }) => {
        if (error.code === 11000) return false
        throw error
    })
    if (!saved) {
        if ((await oneShotRuns().findOne({ _id: campaignId }, { projection: { operation: 1 } }))?.operation !== operation) throw busy()
        return
    }
    countRequest("oneshot.prepare")
    wakeOneShots()
    await announce(master, "preparar", { level, limitUsd, step: current.step, materials: kept?.materials.length ?? 0, idea: Boolean(kept?.idea) })
}

/** Fica a preparação de cada sessão que ainda anda, espera o mestre ou terminou sem falha. As outras são pedidas de novo. */
const kept = ({ resources }: OneShotRunDoc, { sources, ready }: OneShotLoaded): OneShotRunDoc["resources"] =>
    Object.fromEntries(
        Object.entries(resources).flatMap(([id, row]) => {
            const doc = ready.get(id)
            if (doc?.operation !== row.operation || doc.state === "canceled" || (doc.state === "done" && doc.steps.some((step) => step.state === "failed"))) return []
            const session = sources.sessions.find((other) => other.id === id)
            // Continua desta rodada até o novo pedido sair: Parar ainda a alcança, e o mapa que ela espera não fica sem ninguém.
            return [[id, session && retryable(session, doc).length ? { ...row, again: true as const } : row]]
        }),
    )
const RELEASE = { claim: 1, until: 1 } as const
/** A vez que foi lida: a operação é a mesma antes e depois de Continuar. */
const turnOf = ({ turn }: OneShotRunDoc) => ({ turn: turn ?? { $exists: false } })
/** Volta a andar de onde parou: o que já está pronto fica, e cada etapa que falhou reaproveita as respostas pagas. */
export async function continueOneShot(master: Master, operation: string) {
    await requireOneShot(master)
    const { campaignId } = master
    const loaded = await loadOneShot(master)
    const { run, sources } = loaded
    if (!run || run.operation !== operation) throw changed()
    if (run.state === "running") return
    const now = Date.now()
    const set: Partial<OneShotRunDoc> = { state: "running", instance: instance(), ownerId: master.userId, pause: null, failure: null, attempts: 0, next: now, updatedAt: now }
    if (run.state === "waiting") {
        // Só a leitura dos materiais se deixa para trás. As outras esperas pedem a decisão.
        if (run.step !== "materials" || run.pause?.kind !== "review") throw changed()
        Object.assign(set, { unread: true })
    } else {
        if (run.state === "done") throw changed()
        const story = run.story && run.step === "materials" && run.state === "failed" ? { ...run.story, materials: run.story.materials.filter((id) => sources.materials.some((row) => row.id === id && row.state !== "failed" && row.state !== "removing")) } : run.story
        if (story && needsStory(loaded) && !story.idea && !story.materials.length) throw new DomainError(409, "Nenhum dos materiais escolhidos foi lido. Tente a leitura de novo ou comece com uma ideia.", "INVALID_STATE")
        const current = currentStage(oneShotStages(sources, { level: run.level, ...readingOf({ ...run, story }, loaded.structure) }))
        if (current && current.step !== "resources") await requireAgent()
        Object.assign(set, { story, asked: {}, resources: kept(run, loaded) })
    }
    const saved = await oneShotRuns().updateOne({ _id: campaignId, operation, state: run.state, step: run.step, ...turnOf(run) }, { $set: set, $inc: { turn: 1 }, $unset: RELEASE })
    if (!saved.matchedCount) throw changed()
    if (run.state !== "waiting") countResume("oneshot.prepare", "master")
    wakeOneShots()
    await announce(master, "continuar", { step: run.step })
}

/** O teto novo solta a rodada que parou por causa dele, e vale para o que ainda não foi pedido. */
export async function setBudget(master: Master, operation: string, { limitUsd }: OneShotBudgetInput) {
    await requireOneShot(master)
    const { campaignId } = master
    const now = Date.now()
    const held = await oneShotRuns().updateOne({ _id: campaignId, operation, state: "waiting", "pause.kind": { $in: ["budget", "price"] } }, { $set: { limitUsd, state: "running", pause: null, attempts: 0, next: now, updatedAt: now }, $unset: RELEASE })
    if (!held.matchedCount) throw changed()
    wakeOneShots()
    await announce(master, "mudar-teto", { limitUsd })
}

/** Para a rodada e, pelo comando de cada recurso, o que ela tinha em curso. O que ficou pronto continua valendo. */
export async function cancelOneShot(master: Master, operation: string) {
    const run = await oneShotRuns().findOne({ _id: master.campaignId, operation, state: { $in: ["running", "waiting"] } })
    if (!run) return
    const { billed, count } = await unbilled(run)
    const ending = oneShotEnding(run, "cancelled")
    const saved = await oneShotRuns().findOneAndUpdate({ _id: master.campaignId, operation, state: { $in: ["running", "waiting"] }, ...turnOf(run) }, { $set: { state: "canceled", pause: null, billed, updatedAt: Date.now(), ...ending.set }, $unset: RELEASE }, { returnDocument: "after" })
    if (!saved) return
    count()
    ending.count()
    await stopAsked(master, saved, await loadOneShot(master))
    await announce(master, "parar", { step: saved.step })
}
