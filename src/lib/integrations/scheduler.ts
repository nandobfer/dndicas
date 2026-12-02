import "./runtime"
import { registerBuiltInJobs, runSchedulerTick as libRunSchedulerTick, startCronScheduler as libStartCronScheduler, SCHEDULER_TICK_MS, type TickResult } from "@nandobfer/integracoes/server"
import { runDueOpexJobsTick } from "@/features/integrations/registry/server"
import { logger } from "@/lib/logger"

/**
 * Agendador das rotinas (Integrações › Crons) — o da central `@nandobfer/integracoes` (DND-79), com o lease no Mongo
 * e as rotinas declaradas pelas integrações. Os jobs do Agente Opex (prompts agendados pelos usuários) rodam a cada
 * tick como gancho do agendador e continuam rodando com o agendador desligado: o interruptor pausa as rotinas de
 * manutenção, não os lembretes dos usuários.
 */

export { registerBuiltInJobs, runJobNow, rescheduleJobs, CronJobRunError, type ManualRunResult, type TickResult } from "@nandobfer/integracoes/server"

async function opexJobsWhenDisabled(result: TickResult, now: Date): Promise<void> {
    if (result.skipped !== "disabled") return
    try {
        await runDueOpexJobsTick(now)
    } catch (error) {
        logger.error({ err: error }, "[scheduler] Falha nos jobs do Agente Opex")
    }
}

/** Um tick do agendador (o mesmo motor do tick interno), mais os jobs do Agente Opex com o agendador desligado. */
export async function runSchedulerTick(now: Date = new Date()): Promise<TickResult> {
    const result = await libRunSchedulerTick(now)
    await opexJobsWhenDisabled(result, now)
    return result
}

let started = false

/** Inicia o tick periódico da central e o dos jobs do Agente Opex com o agendador desligado. Idempotente. */
export function startCronScheduler(): void {
    if (started) return
    started = true
    registerBuiltInJobs()
    libStartCronScheduler()
    const tick = () => {
        void (async () => {
            const { getIntegrationConfig } = await import("./config")
            if ((await getIntegrationConfig("crons")).schedulerEnabled) return
            await runDueOpexJobsTick(new Date())
        })().catch((error) => logger.error({ err: error }, "[scheduler] Falha nos jobs do Agente Opex"))
    }
    const delay = SCHEDULER_TICK_MS - (Date.now() % SCHEDULER_TICK_MS) + 1500
    const first = setTimeout(() => {
        tick()
        setInterval(tick, SCHEDULER_TICK_MS).unref?.()
    }, delay)
    first.unref?.()
}
