import { logger } from "@/lib/logger"

/** Agenda a próxima passada do worker. Fica à parte para que as rotas não carreguem as etapas. */
let timer: ReturnType<typeof setTimeout> | undefined
let due = Infinity
let held = false
/** Segura o agendamento automático (testes e manutenção); as passadas explícitas continuam funcionando. */
export function holdCoherenceWorker(hold: boolean) {
    held = hold
    if (hold) {
        clearTimeout(timer)
        due = Infinity
    }
}
export function wakeCoherence(delay = 0) {
    const at = Date.now() + delay
    if (held || at >= due) return
    clearTimeout(timer)
    due = at
    timer = setTimeout(() => {
        due = Infinity
        void import("./worker").then((m) => m.sweepCoherence()).catch(() => logger.warn("Leitura de coerência pendente."))
    }, delay)
    timer.unref?.()
}
