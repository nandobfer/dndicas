import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { logger } from "@/lib/logger"
import { ARC_LIMITS as L, type ArcStage } from "../../arcs/constants"
import { arcReadings, arcRuns, storyTimes, type ArcRunDoc } from "../../models/arcs"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { countRequest } from "../preparation-telemetry"
import { auditArcs, notifyArcs } from "./realtime"
import { wakeArcs } from "./wake"
import { arcConflict, arcGone, checkLinks } from "./write"

/** Quando a IA lê o tempo e os gatilhos (DND-141): a pedido do mestre ou depois que os fatos param de mudar. */
const fresh = (campaignId: string, ownerId: string, now: number): ArcRunDoc => ({
    _id: campaignId, instance: instance(), ownerId, auto: true, state: "idle", revision: 0, generation: 0, round: 0, read: false,
    progress: { stage: "time", done: 0, total: 1 }, attempts: 0, next: now, startedAt: now, updatedAt: now,
})
async function ensureRun(campaignId: string, ownerId: string, session?: ClientSession) {
    await arcRuns().updateOne({ _id: campaignId }, { $setOnInsert: fresh(campaignId, ownerId, Date.now()) }, { upsert: true, session })
}
const start = (ownerId: string, state: "waiting" | "running", next: number, asked: Partial<Pick<ArcRunDoc, "read" | "ideas">>, stage: ArcStage = "time") => ({
    $set: { state, ownerId, instance: instance(), next, attempts: 0, startedAt: Date.now(), updatedAt: Date.now(), progress: { stage, done: 0, total: 1 }, ...asked },
    $inc: { revision: 1, generation: 1, round: 1 },
    $unset: { claim: 1 as const, until: 1 as const, failure: 1 as const },
})

/** O mestre pediu. Repetir o clique com a leitura em andamento não abre outra. */
export async function analyzeArcs(master: Master, revision: number, ideasFor?: string) {
    const { campaignId, userId } = master
    await ownerTransaction(campaignId, userId, async (viewer, session) => {
        if (ideasFor) await checkLinks(campaignId, { arcId: ideasFor }, null, session)
        await ensureRun(campaignId, viewer.ownerId, session)
        const saved = await arcRuns().updateOne({ _id: campaignId, revision, state: { $ne: "running" } }, start(viewer.ownerId, "running", Date.now(), ideasFor ? { ideas: { arcId: ideasFor, asked: randomUUID() } } : { read: true }, ideasFor ? "ideas" : "time"), { session })
        if (!saved.matchedCount) throw arcConflict()
        return null
    })
    countRequest("arcs.run")
    await auditArcs(userId, campaignId, ideasFor ? { action: "sugerir-participacao", id: ideasFor } : { action: "analisar" })
    await notifyArcs(campaignId, userId)
    wakeArcs()
}

/** Desligar também tira da espera o que ainda não começou. */
export async function setArcsAuto(master: Master, revision: number, auto: boolean) {
    const { campaignId, userId } = master
    await ownerTransaction(campaignId, userId, async (viewer, session) => {
        await ensureRun(campaignId, viewer.ownerId, session)
        const run = await arcRuns().findOne({ _id: campaignId }, { session })
        if (run!.revision !== revision) throw arcConflict()
        await arcRuns().updateOne({ _id: campaignId }, { $set: { auto, updatedAt: Date.now(), ...(!auto && run!.state === "waiting" ? { state: "idle" as const } : {}) }, $inc: { revision: 1 } }, { session })
        return null
    })
    await auditArcs(userId, campaignId, { action: auto ? "ligar-automatica" : "desligar-automatica" })
    await notifyArcs(campaignId, userId)
}

/** Aceita (o plano a guarda) ou descarta: a ideia sai da lista. */
export async function dropIdea(master: Master, arcId: string, ideaId: string) {
    const saved = await arcReadings().updateOne({ _id: `${master.campaignId}:ideas:${arcId}`, kind: "ideas" }, { $pull: { items: { id: ideaId } } } as never)
    if (!saved.matchedCount) throw arcGone("Esta sugestão")
    await notifyArcs(master.campaignId, master.userId)
}
export const newIdeas = (texts: readonly string[]) => texts.slice(0, L.ideas).map((text) => ({ id: randomUUID(), text }))

/**
 * Os fatos confirmados mudaram: espera eles pararem e lê uma vez só. Quem nunca usou o tempo nem os relógios não paga por esta leitura.
 * Nunca impede a ação que a chamou: se falhar aqui, a tela mostra que há algo sem leitura.
 */
export async function arcFactsChanged(campaignId: string, ownerId: string) {
    try {
        if (!(await storyTimes().findOne({ _id: campaignId }, { projection: { _id: 1 } }))) return
        await ensureRun(campaignId, ownerId)
        const next = Date.now() + L.quietMs
        const running = await arcRuns().updateOne({ _id: campaignId, auto: true, state: "running" }, start(ownerId, "running", next, { read: true }))
        const queued = running.matchedCount || (await arcRuns().updateOne({ _id: campaignId, auto: true, state: { $ne: "running" } }, start(ownerId, "waiting", next, { read: true }))).matchedCount
        if (queued) wakeArcs(L.quietMs)
        await notifyArcs(campaignId, ownerId)
    } catch {
        logger.warn({ campaignId }, "Leitura do tempo e dos relógios não agendada.")
    }
}
