import { DomainError } from "@/lib/api/route"
import { castMembers } from "../../models/cast"
import { readyMarks, readyRuns, type ReadyRunDoc } from "../../models/ready"
import type { ReadyCheckInput, ReadyStartInput } from "../../ready/schema"
import { reviewCast } from "../cast/commands"
import type { Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { livedSession } from "../session-prep/access"
import { selectSteps } from "./plan"
import { auditReady, notifyReady } from "./realtime"
import { loadReady } from "./sources"
import { wakeReady } from "./wake"

const changed = () => new DomainError(409, "Isto mudou depois que você abriu a conferência. Veja como está agora.", "REVISION_CONFLICT")
const running = () => new DomainError(409, "Esta sessão já está sendo preparada. Espere terminar ou pare antes.", "READY_RUNNING")

/** "Conferido" e "Continua valendo": o aceite fica preso ao que o mestre viu. */
export async function checkItem(master: Master, sessionId: string, { key, stamp }: ReadyCheckInput) {
    const { items } = await loadReady(master, sessionId)
    const item = items.find((row) => row.key === key)
    if (!item || item.stamp !== stamp || !item.canCheck) throw changed()
    if (item.kind === "cast" && item.state === "review") {
        const doc = await castMembers().findOne({ _id: item.target!, campaignId: master.campaignId }, { projection: { revision: 1 } })
        if (!doc) throw changed()
        await reviewCast(master, sessionId, doc._id, doc.revision)
    }
    await readyMarks().updateOne({ _id: `${sessionId}:${key}` }, { $set: { campaignId: master.campaignId, sessionId, key, stamp, auto: false, updatedAt: Date.now() } }, { upsert: true })
    await auditReady(master.userId, sessionId, { campaignId: master.campaignId, action: "conferir", kind: item.kind })
    await notifyReady(master.campaignId, master.userId)
}

/** Começa uma rodada. Repetir a mesma operação não começa outra. */
export async function startReady(master: Master, sessionId: string, operation: string, { level, scenes, only, limitUsd }: ReadyStartInput) {
    const { campaignId, userId } = master
    const state = await loadReady(master, sessionId)
    if (state.run?.operation === operation) return
    if (state.sources.prep.session.lived) throw livedSession()
    if (state.run?.state === "running") throw running()
    const found = await selectSteps(master, sessionId, state, { level, scenes, only })
    // Sem roteiro, ainda não se sabe de quem nem de que lugares a sessão precisa.
    const steps = found.script ? [found.script] : [...found.cast, ...found.documents, ...found.places]
    if (!steps.some((step) => step.state === "pending")) throw new DomainError(409, steps[0]?.note ?? "Nada aqui precisa ser preparado. O que falta depende de você.", "NOTHING_TO_DO")
    // O rascunho de mapa em andamento continua conhecido: outra rodada não abre um segundo para a mesma cena.
    const before = new Map((state.run?.steps ?? []).flatMap((step) => (step.draft ? [[step.key, step] as const] : [])))
    const merged = steps.map((step) => {
        const old = before.get(step.key)
        before.delete(step.key)
        return old?.draft && state.sources.drafts.has(step.key.slice("place:".length)) ? { ...step, draft: old.draft, phase: old.phase } : step
    })
    const kept = [...before.values()].filter((step) => state.sources.drafts.has(step.key.slice("place:".length)))
    const now = Date.now()
    const run: ReadyRunDoc = {
        _id: sessionId, campaignId, ownerId: userId, instance: instance(), operation, level, scenes, only: only ?? null, limitUsd, state: "running",
        expanded: !found.script, steps: [...merged, ...kept.map((step) => ({ ...step, usd: undefined }))], attempts: 0, next: now, startedAt: now, updatedAt: now,
    }
    const saving = state.run ? readyRuns().replaceOne({ _id: sessionId, operation: state.run.operation, state: { $ne: "running" } }, run).then((saved) => saved.matchedCount > 0) : readyRuns().insertOne(run).then(() => true)
    const saved = await saving.catch((error: { code?: number }) => {
        if (error.code === 11000) return false
        throw error
    })
    if (!saved && (await readyRuns().findOne({ _id: sessionId }, { projection: { operation: 1 } }))?.operation !== operation) throw running()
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
    await auditReady(master.userId, sessionId, { campaignId: master.campaignId, action: "parar" })
    await notifyReady(master.campaignId, master.userId)
}
