import { logger } from "@/lib/logger"

/** Agenda a próxima passada do worker. Fica à parte para que o envio e os comandos não carreguem os leitores. */
let timer: ReturnType<typeof setTimeout> | undefined
let due = Infinity
let held = false
/** Segura o agendamento automático (testes e manutenção); as passadas explícitas continuam funcionando. */
export function holdMaterialsWorker(hold: boolean) {
    held = hold
    if (hold) {
        clearTimeout(timer)
        due = Infinity
    }
}
export function wakeMaterials(delay = 0) {
    const at = Date.now() + delay
    if (held || at >= due) return
    clearTimeout(timer)
    due = at
    timer = setTimeout(() => {
        due = Infinity
        void import("./worker").then((m) => m.sweepMaterials()).catch(() => logger.warn("Leitura de materiais pendente."))
    }, delay)
    timer.unref?.()
}
