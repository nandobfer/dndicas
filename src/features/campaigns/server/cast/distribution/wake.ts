import { logger } from "@/lib/logger"

/** Agenda a próxima passada do worker. Fica à parte para que as rotas e os gatilhos não carreguem a distribuição. */
let timer: ReturnType<typeof setTimeout> | undefined
let due = Infinity
let held = false
/** Segura o agendamento automático (testes e manutenção); as passadas explícitas continuam funcionando. */
export function holdDistributionWorker(hold: boolean) {
    held = hold
    if (hold) {
        clearTimeout(timer)
        due = Infinity
    }
}
export function wakeDistributions(delay = 0) {
    const at = Date.now() + delay
    if (held || at >= due) return
    clearTimeout(timer)
    due = at
    timer = setTimeout(() => {
        due = Infinity
        void import("./worker").then((m) => m.sweepDistributions()).catch(() => logger.warn("Distribuição do elenco pendente."))
    }, delay)
    timer.unref?.()
}
