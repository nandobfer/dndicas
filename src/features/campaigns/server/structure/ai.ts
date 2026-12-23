import type { z } from "zod"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { aiEndUserOf } from "@/lib/ai/end-user"
import { logger } from "@/lib/logger"
import { jsonOf } from "../../analysis/schema"
import { structures, structureStages } from "../../models/structure"
import type { StructureStage } from "../../structure/constants"
import { mayRead } from "../materials/access"
import { sha256 } from "../materials/job"
import { alive, commit, LostLease, owned, StageError, type Job } from "./job"
import { notifyStructure } from "./realtime"

export interface Ask {
    settings: CampaignStructurerSettings
    userId: string
    /** Identificar nomes tem a sua: o gasto da proposta soma só `campaign-structure`. */
    origin: "campaign-structure" | "campaign-entity-linking"
    subject: string
    key: string
    signal: AbortSignal
    instructions: string
    prompt: string
}

/** Uma chamada de texto do agente "Estruturador de campanhas", sem ferramentas. A mensagem do provedor nunca sai daqui. */
export async function askStructurer({ settings, userId, origin, subject, key, signal, instructions, prompt }: Ask): Promise<string> {
    const agent = settings.structurer
    if (!agent.provider || !agent.model) throw new StageError("unavailable", true)
    const timeout = AbortSignal.timeout(settings.timeoutSeconds * 1000)
    const { generateAiText } = await import("@/lib/ai/stream")
    try {
        const { text } = await generateAiText({
            provider: agent.provider,
            model: agent.model,
            agent: agent.agent,
            variant: agent.variant,
            temperature: agent.temperature,
            maxOutputTokens: agent.maxOutputTokens,
            instructions,
            prompt,
            title: "Estruturador de campanhas",
            signal: AbortSignal.any([signal, timeout]),
            endUser: aiEndUserOf(userId),
            consumption: { origin, subject },
            consumptionKey: key,
            // `dispatch` impede as repetições internas da SDK e tira o texto do erro do log.
            dispatch: async () => {},
        })
        return text
    } catch {
        throw new StageError(timeout.aborted ? "timeout" : "provider")
    }
}

/** Antes de cada chamada paga: a posse, o agente, a campanha e o acesso do mestre ainda valem? */
async function clearance(job: Job) {
    alive(job)
    if (!(await structures().findOne(owned(job), { projection: { _id: 1 } }))) throw new LostLease()
    if (!(await mayRead(job.doc._id, job.doc.ownerId))) throw new StageError("access", true)
    if (!(await structurerAvailability(job.settings)).available) throw new StageError("unavailable", true)
}

export const stageId = (campaignId: string, stage: StructureStage, { instructions, prompt }: { instructions: string; prompt: string }) => `${campaignId}:${sha256(stage, "\0", instructions, "\0", prompt)}`

/** O registro de consumo é comum a todos os agentes: a rodada e a etapa de cada chamada vão na chave, e `costOf` as lê de volta. */
const consumptionKey = ({ doc, claim }: Job, stage: StructureStage, id: string) => `structure:${doc._id}:${doc.round ?? 0}:${stage}:${id.split(":")[1]}:${claim}`

/** Resposta de uma etapa. O mesmo pedido, com o mesmo conteúdo, nunca é pago duas vezes nesta campanha. */
export async function runStage<T extends z.ZodType>(job: Job, stage: StructureStage, schema: T, request: { instructions: string; prompt: string }): Promise<z.infer<T>> {
    const id = stageId(job.doc._id, stage, request)
    const known = await structureStages().findOne({ _id: id })
    // O esquema pode ter mudado desde a gravação: só vale o que ainda passa por ele.
    const kept = known && schema.safeParse(known.output)
    if (kept?.success) {
        await structureStages().updateOne({ _id: id }, { $set: { updatedAt: Date.now() } })
        return kept.data
    }
    await clearance(job)
    const answer = await askStructurer({ ...request, settings: job.settings, userId: job.doc.ownerId, origin: "campaign-structure", subject: job.doc._id, key: consumptionKey(job, stage, id), signal: job.signal }).catch((error: unknown) => {
        alive(job)
        throw error
    })
    alive(job)
    const raw = jsonOf(answer)
    const parsed = schema.safeParse(raw)
    if (!parsed.success) {
        logger.warn({ module: "campaign-structure", stage, fields: parsed.error.issues.slice(0, 5).map((issue) => issue.path.join(".")) }, "Resposta da estruturação recusada.")
        throw new StageError("invalid")
    }
    // Uma resposta aproveitada zera a conta de falhas: só falhas seguidas param a rodada.
    await commit(job, { attempts: 0 })
    await structureStages().updateOne({ _id: id }, { $set: { campaignId: job.doc._id, stage, output: raw, updatedAt: Date.now() } }, { upsert: true })
    return parsed.data
}

export async function progress(job: Job, stage: StructureStage, done: number, total: number) {
    await commit(job, { progress: { stage, done, total } })
    await notifyStructure(job.doc._id, job.doc.ownerId)
}
