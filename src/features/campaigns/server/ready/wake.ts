import { logger } from "@/lib/logger"

/** Agenda a próxima passada do coordenador (DND-138) sem carregá-lo em quem só acorda a fila. */
let timer: NodeJS.Timeout | undefined
let due = Infinity
let held = false
/** Segura o agendamento automático (testes e manutenção); as passadas explícitas continuam funcionando. */
export function holdReadyWorker(hold: boolean) {
    held = hold
    if (hold) {
        clearTimeout(timer)
        due = Infinity
    }
}
export function wakeReady(delay = 0) {
    const at = Date.now() + delay
    if (held || at >= due) return
    clearTimeout(timer)
    due = at
    timer = setTimeout(() => {
        due = Infinity
        void import("./worker").then((m) => m.sweepReady()).catch(() => logger.warn("Preparação da sessão pendente."))
    }, delay)
    timer.unref?.()
}
