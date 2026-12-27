import { DomainError } from "@/lib/api/route"
import { markIdOf, markOf, readyMarks, type ReadyRunDoc, readyRuns } from "../../models/ready"
import type { ReadyCheckInput, ReadyStartInput } from "../../ready/schema"
import { stepResults } from "../../ready/rules"
import type { Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { countRequest, runsCancelled } from "../preparation-telemetry"
import { livedSession } from "../session-prep/access"
import { selectSteps } from "./plan"
import { auditReady, notifyReady } from "./realtime"
import { draftsOf, loadReady } from "./sources"
import { wakeReady } from "./wake"

const changed = () => new DomainError(409, "Isto mudou depois que você abriu a conferência. Veja como está agora.", "REVISION_CONFLICT")
const running = () => new DomainError(409, "Esta sessão já está sendo preparada. Espere terminar ou pare antes.", "READY_RUNNING")

/** "Continua valendo": o roteiro mudou, e o recurso serve assim mesmo. Fica preso ao que o mestre viu. */
export async function checkItem(master: Master, sessionId: string, { key, stamp }: ReadyCheckInput) {
    const { items, linked } = await loadReady(master, sessionId)
    const item = items.find((row) => row.key === key)
    if (!item || item.stamp !== stamp || !item.canCheck) throw changed()
    await readyMarks().updateOne({ _id: markIdOf(sessionId, key, linked.get(key)) }, { $set: { ...markOf(master.campaignId, sessionId, key, linked.get(key)), stamp, auto: false } }, { upsert: true })
    await auditReady(master.userId, sessionId, { campaignId: master.campaignId, action: "conferir", kind: item.kind })
    await notifyReady(master.campaignId, master.userId)
}

/**
 * Começa uma rodada. Repetir a mesma operação não começa outra. `coordinated`: quem pede é "Preparar one-shot" (DND-174), que também volta a
 * acompanhar os mapas à espera do mestre depois de uma parada. `after`: a rodada dela que esta continua, com o mesmo nível.
 */
export async function startReady(master: Master, sessionId: string, operation: string, input: ReadyStartInput, options: { coordinated?: boolean; after?: string } = {}): Promise<void> {
    const { level, scenes, only, limitUsd, repair } = input
    const { coordinated = false, after } = options
    const { campaignId, userId } = master
    const state = await loadReady(master, sessionId)
    if (state.run?.operation === operation) return
    if (state.sources.prep.session.lived) throw livedSession()
    if (state.run?.state === "running") throw running()
    const found = await selectSteps(master, sessionId, state, { level, scenes, only, coordinated })
    /** O que a rodada que esta substitui ainda esperava do mestre. */
    const held = coordinated && state.run?.state === "waiting" ? state.run.steps.filter((step) => step.state === "waiting") : []
    // O que ela já espera continua sozinho: só um mapa que ninguém acompanha pede outra rodada.
    const follows = coordinated && found.waiting.some((step) => !held.some((row) => row.key === step.key))
    // Sem roteiro, ainda não se sabe de quem nem de que lugares a sessão precisa.
    const steps = found.script ? [found.script] : [...found.cast, ...found.documents, ...found.places]
    if (!follows && !steps.some((step) => step.state === "pending")) throw new DomainError(409, steps[0]?.note ?? "Nada aqui precisa ser preparado. O que falta depende de você.", "NOTHING_TO_DO")
    // Uma escolha de imagem ainda sem rascunho também continua esperando. O gasto dela já foi contado por quem a pediu.
    const known = new Set([...steps, ...found.waiting].map((step) => step.key))
    // Só de quem esta continua: a espera de outro pedido, talvez de outro nível, fica com o mestre na Conferência.
    const carried = state.run?.operation === after ? held.filter((step) => !known.has(step.key)) : []
    for (const step of carried) delete step.usd
    // Todo rascunho de mapa continua conhecido, para a cena não ganhar um segundo. Só os passos desta rodada pedem algo.
    const drafts = Object.fromEntries([...draftsOf(state.run)].filter(([sceneId]) => state.sources.drafts.has(sceneId)))
    const past = state.run?.coordinated ? { operation: state.run.operation, results: stepResults(state.run) } : state.run?.past
    const now = Date.now()
    const run: ReadyRunDoc = {
        _id: sessionId, campaignId, ownerId: userId, instance: instance(), operation, level, scenes, only: only ?? null, limitUsd, ...(level === "full" && repair ? { repair } : {}), ...(coordinated ? { coordinated } : {}), state: "running",
        expanded: !found.script, steps: found.script ? steps : [...steps, ...found.waiting, ...carried], drafts, ...(past ? { past } : {}), attempts: 0, next: now, startedAt: now, updatedAt: now,
    }
    /** Como estava a rodada que esta substitui. */
    let replaced: ReadyRunDoc | null = null
    const saving = state.run ? readyRuns().findOneAndReplace({ _id: sessionId, operation: state.run.operation, updatedAt: state.run.updatedAt, state: { $ne: "running" } }, run, { returnDocument: "before" }).then((before) => (replaced = before) !== null) : readyRuns().insertOne(run).then(() => true)
    const saved = await saving.catch((error: { code?: number }) => {
        if (error.code === 11000) return false
        throw error
    })
    if (!saved) {
        const other = await readyRuns().findOne({ _id: sessionId }, { projection: { operation: 1, state: 1 } })
        if (other?.operation !== operation) {
            if (other?.state === "running") throw running()
            // O coordenador gravou neste instante: parte do que ele deixou, para não perder nenhum resultado.
            return startReady(master, sessionId, operation, input, options)
        }
    }
    // Quem ainda esperava o mestre acaba aqui; a que terminou ou foi parada já teve o desfecho dela.
    if ((replaced as ReadyRunDoc | null)?.state === "waiting") runsCancelled("ready.run")
    if (saved) countRequest("ready.run")
    wakeReady()
    await auditReady(userId, sessionId, { campaignId, action: "preparar", level, steps: steps.length, limitUsd })
    await notifyReady(campaignId, userId)
}

/** Não pede mais nada. O que já foi enviado termina na fila do próprio recurso. */
export async function cancelReady(master: Master, sessionId: string, operation: string) {
    const run = await readyRuns().findOne({ _id: sessionId, campaignId: master.campaignId, operation })
    if (!run || run.state === "done" || run.state === "canceled") return
    const steps = run.steps.map((step) => (step.state === "pending" ? { ...step, state: "skipped" as const, note: "Você parou antes desta parte." } : step.state === "sent" ? { ...step, state: "skipped" as const, note: "Já tinha sido enviado e termina sozinho." } : step))
    const saved = await readyRuns().updateOne({ _id: sessionId, operation, updatedAt: run.updatedAt }, { $set: { state: "canceled", steps, updatedAt: Date.now() }, $unset: { claim: 1, until: 1 } })
    // O coordenador gravou neste instante: para com o que ele deixou.
    if (!saved.matchedCount) return cancelReady(master, sessionId, operation)
    runsCancelled("ready.run")
    await auditReady(master.userId, sessionId, { campaignId: master.campaignId, action: "parar" })
    await notifyReady(master.campaignId, master.userId)
}
