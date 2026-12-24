import { logger } from "@/lib/logger"

/** Agenda a próxima passada da fila de cópias (DND-146) sem carregá-la em quem só a acorda. */
let timer: NodeJS.Timeout | undefined
let due = Infinity
let held = false
/** Segura o agendamento automático (testes e manutenção); as passadas explícitas continuam funcionando. */
export function holdCopyWorker(hold: boolean) {
    held = hold
    if (hold) {
        clearTimeout(timer)
        due = Infinity
    }
}
export function wakeCopies(delay = 0) {
    const at = Date.now() + delay
    if (held || at >= due) return
    clearTimeout(timer)
    due = at
    timer = setTimeout(() => {
        due = Infinity
        void import("./worker").then((m) => m.sweepCopies()).catch(() => logger.warn("Cópia de preparação pendente."))
    }, delay)
    timer.unref?.()
}
