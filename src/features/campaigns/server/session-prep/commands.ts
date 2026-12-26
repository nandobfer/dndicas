import { randomUUID } from "node:crypto"
import mongoose, { type ClientSession } from "mongoose"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import { CampaignPlans } from "../../models/plan"
import { sessionPreps } from "../../models/session-prep"
import { planTree } from "../../plan/tree"
import type { PlanContent } from "../../plan/types"
import { PREP_FAILURES } from "../../session-prep/constants"
import type { PrepStartInput, RewriteInput } from "../../session-prep/schema"
import { planDocOf } from "../chapters/round"
import { chosenScopes, sessionScopes } from "../chapters/scope"
import type { Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { setHouseRules } from "../plan/house-rules"
import { contentOf } from "../plan/plan"
import { countRequest, countResume, runsCancelled } from "../preparation-telemetry"
import { blockMissing, isPlayed, playedScene, prepConflict, requireOpenSession } from "./access"
import { operationOf } from "./job"
import { auditPrep, notifyPreps } from "./realtime"
import { ensurePrep, readScript } from "./versions"
import { wakePreps } from "./wake"
import { livedEntries } from "../plan/facts"

/** Começar, continuar, parar e pedir um trecho de novo (DND-130). */

async function requireAgent() {
    const { settings } = await loadCampaignStructurer()
    if (!(await structurerAvailability(settings)).available) throw new DomainError(409, PREP_FAILURES.unavailable, "AI_UNAVAILABLE")
}
/** Todo início diz quem o pediu: o de agora apaga o de antes. */
const begin = (by: string | null = null) => ({ state: "running" as const, by, instance: instance(), attempts: 0, next: Date.now(), startedAt: Date.now(), updatedAt: Date.now(), progress: { stage: "scope" as const, done: 0, total: 1 } })
const RELEASE = { failure: 1, claim: 1, until: 1 } as const
const planNow = async (campaignId: string, session?: ClientSession) => contentOf(await planDocOf(campaignId, session))

export async function announce(master: Master, sessionId: string, action: string, details: Record<string, unknown> = {}) {
    await auditPrep(master.userId, sessionId, { action, ...details })
    await notifyPreps(master.campaignId, master.userId)
}

export async function scopesOf(campaignId: string, content: PlanContent, { id, scopes }: PrepStartInput["sessions"][number]) {
    const cited = await sessionScopes(campaignId, content, id)
    return scopes ? chosenScopes(campaignId, scopes, cited) : cited
}

/** Uma sessão ou um lote: cada uma com o seu roteiro, e todas começam ou nenhuma começa. A de depois lê o que saiu da de antes. */
export async function startPreps(master: Master, input: PrepStartInput, by?: string) {
    await requireAgent()
    const { campaignId, userId } = master
    const content = await planNow(campaignId)
    const lived = await livedEntries(campaignId, content)
    for (const { id } of input.sessions) requireOpenSession(content, id, lived)
    const scopes = new Map(await Promise.all(input.sessions.map(async (row) => [row.id, await scopesOf(campaignId, content, row)] as const)))
    const batch = randomUUID()
    const tree = planTree(content)
    const order = [...input.sessions].sort((a, b) => tree.positionOf(a.id) - tree.positionOf(b.id)).map((row) => row.id)
    const starting = mongoose.connection.transaction(async (session) => {
        for (const { id, revision } of input.sessions) {
            const at = order.indexOf(id)
            const fresh = {
                ...begin(by),
                ownerId: userId,
                config: { minutes: input.minutes, pace: input.pace, freedom: input.freedom, guidance: input.guidance, scopes: scopes.get(id)! },
                batch,
                waits: at ? [order[at - 1]!] : [],
                alone: [],
                context: null,
            }
            if (revision === 0) {
                await sessionPreps().insertOne({ _id: id, campaignId, ...fresh, revision: 1, generation: 1, round: 1, wrote: [], gaps: [], trimmed: 0, lastVersion: 0 }, { session })
                continue
            }
            const saved = await sessionPreps().updateOne({ _id: id, campaignId, revision, state: { $ne: "running" } }, { $set: fresh, $inc: { revision: 1, generation: 1, round: 1 }, $unset: { ...RELEASE, rewrite: 1 } }, { session })
            if (!saved.matchedCount) throw prepConflict()
        }
        await CampaignPlans.updateOne({ campaignId }, { $set: { pacing: { minutes: input.minutes, pace: input.pace } } }, { session })
        await setHouseRules(campaignId, input.houseRules, session)
    })
    // Duas janelas começando ao mesmo tempo: só a primeira vale.
    await starting.catch((error: { code?: number }) => {
        throw error.code === 11000 ? prepConflict() : error
    })
    countRequest("session.run", input.sessions.length)
    wakePreps()
    for (const { id } of input.sessions) await auditPrep(userId, id, { action: "iniciar", batch: input.sessions.length, scopes: scopes.get(id)!.length, freedom: input.freedom })
    await notifyPreps(campaignId, userId)
}

/** Continua de onde parou: o contexto é o mesmo, então o que já foi respondido não é pedido de novo. */
export async function retryPrep(master: Master, sessionId: string, revision: number, by?: string) {
    await requireAgent()
    const content = await planNow(master.campaignId)
    requireOpenSession(content, sessionId, await livedEntries(master.campaignId, content))
    const saved = await sessionPreps().findOneAndUpdate({ _id: sessionId, campaignId: master.campaignId, revision, state: { $in: ["failed", "canceled"] } }, { $set: { ...begin(by), ownerId: master.userId }, $inc: { revision: 1, generation: 1 }, $unset: RELEASE }, { projection: { rewrite: 1 } })
    if (!saved) throw prepConflict()
    countResume(operationOf(saved), "master")
    wakePreps()
    await announce(master, sessionId, "continuar")
}

/** Só a rodada que o mestre vê: outra aba pode já ter começado uma nova. */
export async function cancelPrep(master: Master, sessionId: string, revision: number) {
    const { campaignId } = master
    const saved = await sessionPreps().findOneAndUpdate({ _id: sessionId, campaignId, revision, state: "running" }, { $set: { state: "canceled", updatedAt: Date.now() }, $inc: { revision: 1, generation: 1 }, $unset: { claim: 1, until: 1 } }, { projection: { rewrite: 1 } })
    if (!saved) {
        if (await sessionPreps().findOne({ _id: sessionId, campaignId, state: "running" }, { projection: { _id: 1 } })) throw prepConflict()
        return
    }
    runsCancelled(operationOf(saved))
    // Quem esperava por esta segue já, sem ela.
    await sessionPreps().updateMany({ campaignId, waits: sessionId, state: "running", claim: { $exists: false } }, { $set: { next: Date.now() } })
    wakePreps()
    await announce(master, sessionId, "parar")
}

/** Refazer uma cena, ou refazer, aprofundar e pedir alternativa de um trecho. O resto do roteiro não muda. */
export async function startRewrite(master: Master, sessionId: string, revision: number, input: RewriteInput) {
    await requireAgent()
    const { campaignId, userId } = master
    await mongoose.connection.transaction(async (session) => {
        const content = await planNow(campaignId, session)
        const lived = await livedEntries(campaignId, content, session)
        requireOpenSession(content, sessionId, lived)
        const { scenes, blocks } = await readScript(campaignId, sessionId, content, session)
        const block = input.target.type === "block" ? blocks.find((row) => row.id === input.target.id && !row.removed) : undefined
        const sceneId = input.target.type === "scene" ? input.target.id : (block?.sceneId ?? null)
        if (input.target.type === "scene" ? !scenes.some((scene) => scene.id === sceneId) : !block) throw blockMissing()
        if (sceneId && isPlayed(content, sceneId, lived)) throw playedScene()
        if (block?.locked) throw new DomainError(409, "Desbloqueie este trecho antes de pedir uma mudança.", "INVALID_STATE")
        await ensurePrep(campaignId, userId, sessionId, session)
        const saved = await sessionPreps().updateOne({ _id: sessionId, campaignId, revision, state: { $ne: "running" } }, { $set: { ...begin(), ownerId: userId, context: null, waits: [], alone: [], rewrite: input }, $inc: { revision: 1, generation: 1, round: 1 }, $unset: RELEASE }, { session })
        if (!saved.matchedCount) throw prepConflict()
    })
    countRequest("session.redo")
    wakePreps()
    await announce(master, sessionId, input.mode, { target: input.target.type })
}
