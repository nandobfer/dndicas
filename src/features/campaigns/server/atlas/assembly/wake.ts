import { logger } from "@/lib/logger"

/** Agenda a próxima passada do worker. Fica à parte para que as rotas e as aprovações não carreguem as etapas. */
let timer: ReturnType<typeof setTimeout> | undefined
let due = Infinity
let held = false
/** Segura o agendamento automático (testes e manutenção); as passadas explícitas continuam funcionando. */
export function holdAssemblyWorker(hold: boolean) {
    held = hold
    if (hold) {
        clearTimeout(timer)
        due = Infinity
    }
}
export function wakeAssemblies(delay = 0) {
    const at = Date.now() + delay
    if (held || at >= due) return
    clearTimeout(timer)
    due = at
    timer = setTimeout(() => {
        due = Infinity
        void import("./worker").then((m) => m.sweepAssemblies()).catch(() => logger.warn("Montagem do atlas pendente."))
    }, delay)
    timer.unref?.()
}
