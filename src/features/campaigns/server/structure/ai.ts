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
import type { Budget } from "./capacity"
import { commit, LostLease, owned, StageError, TooLong, type Job } from "./job"
import { notifyStructure } from "./realtime"
import { countReusedAnswer } from "../preparation-telemetry"

export interface Ask {
    settings: CampaignStructurerSettings
    userId: string
    /** Identificar nomes e preparar capítulos, sessões ou elenco têm as suas: o gasto da proposta soma só `campaign-structure`. */
    origin: "campaign-structure" | "campaign-pregens" | "campaign-entity-linking" | "campaign-chapters" | "campaign-sessions" | "campaign-cast" | "campaign-divergences" | "campaign-arcs" | "campaign-reconcile" | "campaign-atlas" | "campaign-history" | "campaign-cast-placement" | "campaign-coherence" | "campaign-conclusion" | "campaign-presentation" | "campaign-encounters" | "campaign-routes"
    subject: string
    key: string
    signal: AbortSignal
    instructions: string
    prompt: string
    /** Na hora do envio: o que falhar depois pode ter sido cobrado sem deixar registro. */
    sending?: () => Promise<void>
}

/** Uma chamada de texto do agente "Estruturador de campanhas", sem ferramentas. A mensagem do provedor nunca sai daqui. */
export async function askStructurer({ settings, userId, origin, subject, key, signal, instructions, prompt, sending }: Ask): Promise<string> {
    const agent = settings.structurer
    if (!agent.provider || !agent.model) throw new StageError("unavailable", true)
    const timeout = AbortSignal.timeout(settings.timeoutSeconds * 1000)
    const { generateAiText } = await import("@/lib/ai/stream")
    try {
        const { text, finishReason } = await generateAiText({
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
            dispatch: async () => void (await sending?.()),
        })
        // Texto cortado no meio nunca é aproveitado, nem quando o que sobrou parece válido.
        if (finishReason === "length") throw new TooLong()
        return text
    } catch (error) {
        if (error instanceof TooLong) throw error
        throw new StageError(timeout.aborted ? "timeout" : "provider")
    }
}

export interface StageRequest {
    instructions: string
    prompt: string
    /** Instruções que este mesmo pedido já teve: uma resposta paga com elas continua valendo. */
    earlier?: readonly string[]
    /** Quem pede sabe dividir este pedido em menores (`divide`). */
    divisible?: boolean
    /** A resposta bruta não fica guardada nem é reaproveitada: quem pede guarda só o que validou, no lugar que pode apagar (DND-143). */
    unstored?: boolean
}
/** O que um trabalho em segundo plano precisa oferecer para pagar um pedido: posse, chave do gasto e a conta de falhas. */
export interface StageJob<S extends string> {
    campaignId: string
    ownerId: string
    settings: CampaignStructurerSettings
    signal: AbortSignal
    origin: Ask["origin"]
    /** Tamanho máximo de cada pedido. Passar daqui divide o pedido, quando dá, ou é erro; nunca corte. */
    budget?: Pick<Budget, "total">
    /** Rodada em que uma etapa concluída vale até o fim, mesmo que as instruções do agente mudem antes da retomada. */
    round?: string
    /** Etapas que escrevem de novo a cada rodada: a resposta de outra rodada não serve, mesmo que o pedido seja igual. */
    fresh?: ReadonlySet<S>
    /** O registro de consumo é comum a todos os agentes: a rodada e a etapa de cada chamada vão na chave, e o custo as lê de volta. */
    keyOf: (stage: S, hash: string) => string
    owns: () => Promise<boolean>
    authorize?: () => Promise<boolean>
    dispatching?: (id: string) => Promise<void>
    received?: (id: string) => Promise<void>
    sending?: Ask["sending"]
    /** Uma resposta aproveitada zera a conta de falhas: só falhas seguidas param a rodada. */
    settled: () => Promise<void>
}

const stopped = ({ signal }: { signal: AbortSignal }) => {
    if (signal.aborted) throw new LostLease()
}
/** Antes de cada chamada paga: a posse, o agente, a campanha e o acesso do mestre ainda valem? */
async function clearance<S extends string>(job: StageJob<S>) {
    stopped(job)
    if (!(await job.owns())) throw new LostLease()
    if (!(await (job.authorize ? job.authorize() : mayRead(job.campaignId, job.ownerId)))) throw new StageError("access", true)
    if (!(await structurerAvailability(job.settings)).available) throw new StageError("unavailable", true)
}

export const stageId = (campaignId: string, stage: string, { instructions, prompt }: StageRequest) => `${campaignId}:${sha256(stage, "\0", instructions, "\0", prompt)}`

/** Resposta de uma etapa. O mesmo pedido, com o mesmo conteúdo, nunca é pago duas vezes nesta campanha (nas etapas `fresh`, na mesma rodada). */
export async function payStage<S extends string, T extends z.ZodType>(job: StageJob<S>, stage: S, schema: T, request: StageRequest): Promise<z.infer<T>> {
    if (request.unstored && (request.divisible || job.budget || job.round)) throw new Error("Um pedido sem registro não se divide nem se liga a uma rodada.")
    const id = stageId(job.campaignId, job.round && job.fresh?.has(stage) ? `${stage}:${job.round}` : stage, request)
    // Sem as instruções na chave: na mesma rodada, a etapa e o pedido dizem qual é a resposta.
    const bound = job.round && `${job.campaignId}:${job.round}:${sha256(stage, "\0", request.prompt)}`
    const binding = bound ? { $addToSet: { rounds: bound } } : {}
    const ids = [id, ...(request.earlier ?? []).map((instructions) => stageId(job.campaignId, stage, { instructions, prompt: request.prompt }))]
    const paid = request.unstored ? [] : await structureStages().find({ _id: { $in: ids } }).toArray()
    // A desta rodada vem antes da que outra pagou com as instruções de agora, e esta antes da paga com as anteriores.
    const known = [...(bound ? await structureStages().find({ rounds: bound }).toArray() : []), ...ids.flatMap((id) => paid.find((row) => row._id === id) ?? [])]
    for (const row of known) {
        // O esquema pode ter mudado desde a gravação: só vale o que ainda passa por ele.
        const kept = schema.safeParse(row.output)
        if (!kept.success) continue
        await structureStages().updateOne({ _id: row._id }, { $set: { updatedAt: Date.now() }, ...binding })
        countReusedAnswer(job.origin)
        await job.received?.(id)
        return kept.data
    }
    if (request.divisible && paid.some((row) => row._id === id && row.refused)) throw new TooLong()
    /** Sem isto, a retomada pagaria de novo o pedido que já se sabe que não cabe. */
    const mark = (change: Record<string, unknown>) => structureStages().findOneAndUpdate({ _id: id }, { $set: { campaignId: job.campaignId, stage, updatedAt: Date.now(), ...change }, $setOnInsert: { output: null } }, { upsert: true, returnDocument: "after" })
    if (job.budget && request.instructions.length + request.prompt.length > job.budget.total) {
        if (!request.divisible) throw new StageError("size", true)
        await mark({ refused: true })
        throw new TooLong()
    }
    await clearance(job)
    const answer = await askStructurer({ instructions: request.instructions, prompt: request.prompt, settings: job.settings, userId: job.ownerId, origin: job.origin, subject: job.campaignId, key: job.keyOf(stage, id.split(":")[1]!), signal: job.signal, sending: job.dispatching ? () => job.dispatching!(id) : job.sending }).catch(async (error: unknown) => {
        stopped(job)
        if (error instanceof TooLong) await job.received?.(id)
        if (job.dispatching && !(error instanceof TooLong)) throw error
        if (request.divisible && error instanceof TooLong) await mark({ refused: true })
        if (request.divisible && error instanceof StageError && error.code === "timeout") {
            const slow = (paid.find((row) => row._id === id)?.slow ?? 0) + 1
            await mark(slow > 1 ? { slow, refused: true } : { slow })
            if (slow > 1) throw new TooLong()
        }
        throw error
    })
    stopped(job)
    const raw = jsonOf(answer)
    const parsed = schema.safeParse(raw)
    if (!parsed.success) {
        await job.received?.(id)
        logger.warn({ module: job.origin, stage, fields: parsed.error.issues.slice(0, 5).map((issue) => issue.path.join(".")) }, "Resposta da estruturação recusada.")
        throw new StageError("invalid")
    }
    await job.settled()
    if (request.unstored) return parsed.data
    await structureStages().updateOne({ _id: id }, { $set: { campaignId: job.campaignId, stage, output: raw, updatedAt: Date.now() }, $unset: { refused: 1, slow: 1 }, ...binding }, { upsert: true })
    await job.received?.(id)
    return parsed.data
}

export const runStage = <T extends z.ZodType>(job: Job, stage: StructureStage, schema: T, request: StageRequest) =>
    payStage(
        job.adapter ? { ...job.adapter.stage, budget: job.doc.budget } : {
            campaignId: job.doc._id,
            ownerId: job.doc.ownerId,
            settings: job.settings,
            signal: job.signal,
            origin: "campaign-structure",
            budget: job.doc.budget,
            keyOf: (name, hash) => `structure:${job.doc._id}:${job.doc.round ?? 0}:${name}:${hash}:${job.claim}`,
            owns: async () => Boolean(await structures().findOne(owned(job), { projection: { _id: 1 } })),
            settled: () => commit(job, { attempts: 0 }),
        },
        stage,
        schema,
        request,
    )

export async function progress(job: Job, stage: StructureStage, done: number, total: number) {
    await commit(job, { progress: { stage, done, total } })
    if (job.adapter) return
    await notifyStructure(job.doc._id, job.doc.ownerId)
}
