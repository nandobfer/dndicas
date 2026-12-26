import { logger } from "@/lib/logger"

/** Agenda a próxima passada do coordenador da one-shot (DND-174) sem carregá-lo em quem só acorda a fila. */
let timer: NodeJS.Timeout | undefined
let due = Infinity
let held = false
/** Segura o agendamento automático (testes e manutenção); as passadas explícitas continuam funcionando. */
export function holdOneShotWorker(hold: boolean) {
    held = hold
    if (hold) {
        clearTimeout(timer)
        due = Infinity
    }
}
export function wakeOneShots(delay = 0) {
    const at = Date.now() + delay
    if (held || at >= due) return
    clearTimeout(timer)
    due = at
    timer = setTimeout(() => {
        due = Infinity
        void import("./worker").then((m) => m.sweepOneShots()).catch(() => logger.warn("Preparação da one-shot pendente."))
    }, delay)
    timer.unref?.()
}
