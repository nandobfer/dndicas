import mongoose, { type ClientSession } from "mongoose"
import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { recordAudit } from "@/lib/db"
import { deployment } from "@/lib/integrations/deployment"
import { logger } from "@/lib/logger"
import { ACTIVE_ANALYSIS, stageKindOf } from "../../analysis/constants"
import { events, sessions, transcripts, type Recording } from "../../models/recordings"
import { analyses, stages, type AnalysisDoc } from "../../models/session-analysis"
import { missing, requireCampaignOwner } from "../access"
import { isImageStage } from "./images"
import { notifyAnalysis } from "./realtime"
import { wakeAnalyses } from "./worker"

/**
 * Comandos do mestre sobre o processamento (DND-103): iniciar, tentar de novo o que falhou e reprocessar. A mudança e o
 * registro da operação vão na mesma transação, então repetir a mesma operação devolve o resultado já gravado.
 */
export const analysisCommand = z.strictObject({ operation: z.uuid(), revision: z.int().nonnegative() })
export const retryCommand = analysisCommand.extend({ stage: z.string().min(1).max(120).optional() })
type Command = z.infer<typeof analysisCommand>
type Kind = "analysis-start" | "analysis-retry" | "analysis-reprocess"

export const analysisConflict = () => new DomainError(409, "A análise mudou. Atualize a página e tente novamente.")
export const operationKey = (campaignId: string, operation: string) => `${deployment("livekit").instance}:${campaignId}:${operation}`
export async function auditAnalysis(user: string, campaignId: string, depois: Record<string, unknown>) {
    await recordAudit({ userId: user, entidade: "Campanha", entidadeId: campaignId, acao: "ATUALIZAR", depois }).catch(() => logger.warn("Falha na auditoria da análise."))
}

async function run(id: string, user: string, rid: string, input: Command, kind: Kind, change: (current: AnalysisDoc | null, r: Recording, session: ClientSession) => Promise<void>) {
    const campaignId = String((await requireCampaignOwner(id, user))._id)
    const key = operationKey(campaignId, input.operation)
    const result = await mongoose.connection.transaction(async (session) => {
        await requireCampaignOwner(campaignId, user, session)
        const previous = await events().findOne({ _id: key }, { session })
        if (previous) {
            if (previous.kind !== kind || previous.actor !== user || previous.session !== rid) throw analysisConflict()
            return { revision: previous.revision ?? 0, replay: true }
        }
        const r = await sessions().findOne({ _id: rid, instance: deployment("livekit").instance, campaignId, open: false }, { session })
        if (!r) throw missing()
        const current = await analyses().findOne({ _id: rid }, { session })
        if ((current?.revision ?? 0) !== input.revision || (current && ACTIVE_ANALYSIS.includes(current.status))) throw analysisConflict()
        await change(current, r, session)
        const revision = input.revision + 1
        await events().insertOne({ _id: key, actor: user, session: rid, campaignId, kind, revision, at: Date.now() }, { session })
        return { revision, replay: false }
    })
    if (!result.replay) {
        await auditAnalysis(user, campaignId, { recording: rid, kind, revision: result.revision })
        await notifyAnalysis({ _id: rid, campaignId, createdBy: user })
        wakeAnalyses()
    }
    return { revision: result.revision }
}

const requeue = { status: "queued" as const, next: 0 }

/** Começa a análise. Sem transcrição aproveitável, entrega os dados da mesa e os feitos calculados. */
export const startAnalysis = (id: string, user: string, rid: string, input: Command) =>
    run(id, user, rid, input, "analysis-start", async (current, r, session) => {
        if (current && current.status !== "disabled") throw analysisConflict()
        const t = await transcripts().findOne({ _id: rid }, { session })
        if (t && ["queued", "running"].includes(t.status)) throw new DomainError(409, "Aguarde o fim da transcrição para analisar a sessão.")
        const now = Date.now(),
            incomplete = t?.status !== "done"
        if (current) await analyses().updateOne({ _id: rid }, { $set: { ...requeue, incomplete, updatedAt: now }, $inc: { revision: 1 } }, { session })
        else
            await analyses().insertOne(
                { _id: rid, instance: r.instance, campaignId: r.campaignId, createdBy: r.createdBy, ...requeue, revision: 1, generation: 1, incomplete, published: 0, createdAt: now, updatedAt: now },
                { session },
            )
    })

/** Só o que falhou volta à fila. Refazer uma leitura reabre o que depende dela; entrada igual é reaproveitada. Imagem tem comando próprio. */
export const retryAnalysis = (id: string, user: string, rid: string, input: z.infer<typeof retryCommand>) =>
    run(id, user, rid, input, "analysis-retry", async (current, _r, session) => {
        if (!current) throw analysisConflict()
        const failed = await stages()
            .find({ session: rid, state: "failed", $and: [{ key: { $not: isImageStage } }, input.stage ? { key: input.stage } : {}] }, { session })
            .toArray()
        if (!failed.length) throw new DomainError(409, "Não há etapa com falha para tentar de novo.")
        const dependents = failed.some((s) => stageKindOf(s.key) === "digest")
        const keys = failed.map((s) => s.key)
        // Os destaques e o capítulo da sessão usam o resumo; as propostas de pessoas, a análise.
        if (keys.includes("recap")) keys.push("highlights", "wiki:story")
        if (keys.includes("analysis")) keys.push("wiki:people")
        await stages().updateMany(
            { session: rid, $or: [{ key: { $in: keys } }, ...(dependents ? [{ key: { $not: /^(facts$|digest:|image:)/ } }] : [])] },
            { $set: { state: "pending", attempts: 0, next: 0, updatedAt: Date.now() }, $unset: { code: 1 } },
            { session },
        )
        await analyses().updateOne({ _id: rid }, { $set: { ...requeue, updatedAt: Date.now() }, $inc: { revision: 1 } }, { session })
    })

/** Refaz tudo com a transcrição atual, preservando edições, decisões e a versão no ar. */
export const reprocessAnalysis = (id: string, user: string, rid: string, input: Command) =>
    run(id, user, rid, input, "analysis-reprocess", async (current, _r, session) => {
        if (!current || current.status === "disabled") throw analysisConflict()
        const t = await transcripts().findOne({ _id: rid }, { session })
        if (t && ["queued", "running"].includes(t.status)) throw new DomainError(409, "Aguarde o fim da transcrição para reprocessar a análise.")
        await stages().updateMany({ session: rid, key: { $not: isImageStage } }, { $set: { state: "pending", attempts: 0, next: 0, updatedAt: Date.now() }, $unset: { code: 1 } }, { session })
        await analyses().updateOne({ _id: rid }, { $set: { ...requeue, incomplete: t?.status !== "done", updatedAt: Date.now() }, $inc: { revision: 1, generation: 1 } }, { session })
    })
