import { telemetry } from "@/features/telemetry/server/telemetry"
import { safely } from "@/features/campaigns/server/telemetry"

export const PLAN_SIGNALS = ["confirmed","applied","failed","retry","recovered","wait_ms","work_ms","total_ms"] as const
const count = telemetry.counter("dndicas_preparation_maddox_plan_total", "Preparação do Maddox: ocorrências e tempos acumulados em milissegundos")
export function measurePlan(signal: typeof PLAN_SIGNALS[number], value = 1) {
    if (PLAN_SIGNALS.includes(signal) && Number.isFinite(value) && value >= 0) safely(() => count({ signal }, value))
}
