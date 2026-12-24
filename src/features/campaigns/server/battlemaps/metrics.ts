import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { APP_VERSION } from "@/lib/config/version"
import { deployment } from "@/lib/integrations/deployment"
import { logger } from "@/lib/logger"
import type { Environment } from "../../battlemaps/environment"
import type { Problem } from "../../battlemaps/problems"
import type { FailureCode, Stage } from "../../battlemaps/schema"
import { STAGE_TIMEOUT } from "../../battlemaps/stages"
import type { Attempt } from "./failures"

/**
 * Um registro por chamada e por retomada (DND-158), comparável por ambiente e versão. Só códigos, tempos e contagens: identificadores,
 * nomes, descrições, pedidos e respostas nunca entram.
 */
const environment = () => {
    try {
        return deployment("livekit").label
    } catch {
        return "Desconhecido"
    }
}
function emit(operation: string, failed: boolean, fields: object, message: string) {
    try {
        logger[failed ? "warn" : "info"]({ module: "campaign-battlemap", operation: `battlemaps/${operation}`, environment: environment(), version: APP_VERSION, ...fields }, message)
    } catch {
        // O registro é só diagnóstico.
    }
}
type Model = { provider?: string | null; model?: string | null }
type Job = Model & { _id: unknown; campaignId: string }
export const originOf = (stage: Stage) => `campaign-battlemap-${stage === "detect" ? "detection" : stage}`
export const REPAIR_ORIGIN = "campaign-battlemap-repair"
export const subjectOf = ({ campaignId, _id }: Pick<Job, "_id" | "campaignId">) => `${campaignId}/${_id}`
/**
 * O que as chamadas desta etapa consumiram, com a correção. Um valor que alguma chamada não informou fica nulo, nunca zero: a soma parcial
 * pareceria mais barata do que foi.
 */
async function spentBy(job: Job, stage: Stage) {
    try {
        const rows = await AiConsumption.find({ origin: { $in: [originOf(stage), REPAIR_ORIGIN] }, subject: subjectOf(job) })
            .select("inputTokens outputTokens costUsd listCost")
            .lean<{ inputTokens?: number | null; outputTokens?: number | null; costUsd?: number | null; listCost?: { usd?: number | null } | null }[]>()
        const sum = (values: (number | null | undefined)[]) => (values.length && values.every((value) => typeof value === "number") ? values.reduce<number>((total, value) => total + value!, 0) : null)
        return { calls: rows.length, inputTokens: sum(rows.map((row) => row.inputTokens)), outputTokens: sum(rows.map((row) => row.outputTokens)), costUsd: sum(rows.map((row) => row.costUsd ?? row.listCost?.usd)) }
    } catch {
        return {}
    }
}
const found = (problems: readonly Problem[] | undefined) => (problems?.length ? { problems: problems.length, issues: problems.map(({ path, reason }) => ({ path, reason })) } : {})

export async function measureStage(job: Job, stage: Stage, startedAt: number, { phase, sent, waitMs, repair, issues }: Attempt, place?: Environment, code?: FailureCode) {
    const { provider, model } = job,
        durationMs = Math.max(0, Date.now() - startedAt),
        spent = sent ? await spentBy(job, stage) : {}
    emit(
        stage,
        !!code,
        {
            stage,
            place: place ?? null,
            result: code ? "failed" : "done",
            ...(code ? { code } : {}),
            phase,
            sent,
            ...(waitMs === undefined ? {} : { waitMs }),
            ...(repair ? { repair } : {}),
            ...found(issues),
            provider: provider ?? null,
            model: model ?? null,
            ...spent,
            durationMs,
            timeoutMs: STAGE_TIMEOUT[stage],
        },
        "Etapa do Battlemaps concluída",
    )
}
/** A chamada extra, além do registro da planta. `asked`: o que ela deveria corrigir; `left`: o que continuou errado. */
export function measureRepair({ provider, model }: Model, startedAt: number, place: Environment | undefined, asked: readonly Problem[], result: "done" | "failed", left?: readonly Problem[]) {
    emit("repair", result === "failed", { place: place ?? null, result, ...found(asked), left: left?.length ?? 0, provider: provider ?? null, model: model ?? null, durationMs: Math.max(0, Date.now() - startedAt) }, "Correção de planta concluída")
}
/** `lostAt`: quando a posse se perdeu. O tempo que a etapa rodou antes da queda não conta como demora da recuperação. */
export async function measureRecovery(job: Job, stage: Stage, result: "resumed" | "reconciled" | "interrupted", sent: boolean, lostAt: Date) {
    const durationMs = Math.max(0, Date.now() - lostAt.getTime()),
        spent = sent ? await spentBy(job, stage) : {}
    emit("recovery", result === "interrupted", { stage, result, sent, ...spent, durationMs }, "Etapa interrompida do Battlemaps recuperada")
}
