import { randomUUID } from "node:crypto"
import mongoose, { type ClientSession } from "mongoose"
import { isLived } from "../../chapters/sessions"
import type { CampaignPlanDoc } from "../../models/plan"
import { PlanError } from "../../plan/commands"
import type { PlanContent } from "../../plan/types"
import { matchBlocks, mergeBlocks, rewriteBlock } from "../../session-prep/merge"
import { planWithScenes } from "../../session-prep/scenes"
import { planDocOf } from "../chapters/round"
import { mayRead } from "../materials/access"
import { contentOf, storePlan } from "../plan/plan"
import { snapshot } from "../plan/versions"
import { countItems } from "../preparation-telemetry"
import { StageError } from "../structure/job"
import { storePrepBlocks } from "./blocks"
import { commit, type PrepJob } from "./job"
import type { Generated, Rewritten } from "./stages"
import { existingEntries, readScript, snapshotPrep } from "./versions"
import { livedEntries } from "../plan/facts"

/** Põe o resultado da IA no roteiro como ele está agora (DND-130): o que o mestre decidiu enquanto ela corria continua valendo. */

/** Uma resposta já guardada não passa pela conferência de antes de pagar: tudo é conferido de novo ao gravar. */
async function openPlan({ doc: { campaignId, _id, ownerId } }: PrepJob, session: ClientSession): Promise<{ plan: CampaignPlanDoc; content: PlanContent }> {
    const plan = (await mayRead(campaignId, ownerId)) ? await planDocOf(campaignId, session) : null
    const content = contentOf(plan)
    const lived = await livedEntries(campaignId, content, session)
    if (!plan || content.nodes.find((node) => node.id === _id)?.kind !== "session" || isLived(content, _id, lived)) throw new StageError("access", true)
    return { plan, content }
}

export async function saveRound(job: PrepJob, { scenes, drafts, gaps }: Generated) {
    const { campaignId, _id: sessionId, ownerId, context } = job.doc
    const { created, reused } = await mongoose.connection.transaction(async (session) => {
        const { plan, content } = await openPlan(job, session)
        const script = await readScript(campaignId, sessionId, content, session)
        const alive = await existingEntries(campaignId, scenes.flatMap((scene) => scene.involved), session)
        const next = (() => {
            try {
                return planWithScenes(content, sessionId, { proposed: scenes.map((scene) => ({ ...scene, involved: scene.involved.filter((id) => alive.has(id)) })), started: new Set(context!.scenes.map((scene) => scene.id)), wrote: job.doc.wrote, blocks: script.blocks })
            } catch (error) {
                // Outra aba encheu o plano enquanto a IA escrevia: tentar de novo não abre espaço.
                throw error instanceof PlanError ? new StageError("internal", true) : error
            }
        })()
        const viewer = { campaignId, userId: ownerId }
        await snapshotPrep(campaignId, sessionId, "auto", script, session)
        const lastVersion = await snapshot(viewer, plan.lastVersion + 1, "auto", content, session)
        await storePlan(viewer, plan, next.plan, { operation: `session:${randomUUID()}`, lastVersion, originalVersion: plan.originalVersion }, session)
        const placed = drafts.filter((draft) => !draft.sceneId || next.scenes.has(draft.sceneId))
        await storePrepBlocks(campaignId, script.blocks, mergeBlocks(script.blocks.filter((block) => !block.sceneId || next.scenes.has(block.sceneId)), placed, randomUUID, sessionId), session)
        await commit(job, { state: "ready", attempts: 0, gaps, trimmed: 0, wrote: next.wrote, finishedAt: Date.now() }, { unset: ["failure", "rewrite"], bump: true, session })
        const reused = content.nodes.filter((node) => next.scenes.has(node.id)).length
        return { created: next.scenes.size - reused, reused }
    })
    countItems("sessions", "created", created)
    countItems("sessions", "reused", reused)
}

/** Só a cena ou o trecho pedido; o plano e o resto do roteiro não mudam. */
export async function saveRewrite(job: PrepJob, result: Rewritten) {
    const { campaignId, _id: sessionId } = job.doc
    await mongoose.connection.transaction(async (session) => {
        const { content } = await openPlan(job, session)
        const script = await readScript(campaignId, sessionId, content, session)
        const { blocks } = script
        const next = (() => {
            if (result.type === "block") {
                const block = blocks.find((row) => row.id === result.id)
                if (!block || block.removed) throw new StageError("empty", true)
                return rewriteBlock(blocks, result.id, result.drafts, result.mode, randomUUID)
            }
            if (!script.scenes.some((scene) => scene.id === result.id)) throw new StageError("empty", true)
            const [own, others] = [blocks.filter((block) => block.sceneId === result.id), blocks.filter((block) => block.sceneId !== result.id)]
            // A pista ou o encontro que já está em outra cena continua lá: refazer esta não a repete.
            const elsewhere = matchBlocks(others.filter((block) => block.sceneId), result.drafts)
            return [...others, ...mergeBlocks(own, result.drafts.filter((_, i) => !elsewhere[i]), randomUUID, sessionId)]
        })()
        await snapshotPrep(campaignId, sessionId, "auto", script, session)
        await storePrepBlocks(campaignId, blocks, next, session)
        await commit(job, { state: "ready", attempts: 0, finishedAt: Date.now() }, { unset: ["failure", "rewrite"], bump: true, session })
    })
}
