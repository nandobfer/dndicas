import { logger } from "@/lib/logger"

/** Agenda a próxima passada do worker. Fica à parte para que as rotas não carreguem o leitor de PDF nem a IA. */
let timer: ReturnType<typeof setTimeout> | undefined
let due = Infinity
let held = false
/** Segura o agendamento automático (testes e manutenção); as passadas explícitas continuam funcionando. */
export function holdPlaceWorker(hold: boolean) {
    held = hold
    if (hold) {
        clearTimeout(timer)
        due = Infinity
    }
}
export function wakePlaces(delay = 0) {
    const at = Date.now() + delay
    if (held || at >= due) return
    clearTimeout(timer)
    due = at
    timer = setTimeout(() => {
        due = Infinity
        void import("./worker").then((m) => m.sweepPlaces()).catch(() => logger.warn("Preparação de lugares pendente."))
    }, delay)
    timer.unref?.()
}
