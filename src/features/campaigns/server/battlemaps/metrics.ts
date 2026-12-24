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
const found = (problems: readonly Problem[] | undefined) => (problems?.length ? { problems: problems.length, issues: problems.map(({ path, reason }) => ({ path, reason })) } : {})

export function measureStage({ provider, model }: Model, stage: Stage, startedAt: number, { phase, sent, waitMs, repair, issues }: Attempt, place?: Environment, code?: FailureCode) {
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
            durationMs: Math.max(0, Date.now() - startedAt),
            timeoutMs: STAGE_TIMEOUT[stage],
        },
        "Etapa do Battlemaps concluída",
    )
}
/** A chamada extra, além do registro da planta. `asked`: o que ela deveria corrigir; `left`: o que continuou errado. */
export function measureRepair({ provider, model }: Model, startedAt: number, place: Environment | undefined, asked: readonly Problem[], result: "done" | "failed", left?: readonly Problem[]) {
    emit("repair", result === "failed", { place: place ?? null, result, ...found(asked), left: left?.length ?? 0, provider: provider ?? null, model: model ?? null, durationMs: Math.max(0, Date.now() - startedAt) }, "Correção de planta concluída")
}
export function measureRecovery(stage: Stage, result: "resumed" | "reconciled" | "interrupted", sent: boolean, startedAt?: Date | null) {
    emit("recovery", result === "interrupted", { stage, result, sent, ...(startedAt ? { durationMs: Math.max(0, Date.now() - startedAt.getTime()) } : {}) }, "Etapa interrompida do Battlemaps recuperada")
}
