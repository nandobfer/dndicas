import { deployment } from "@/lib/integrations/deployment"
import { Jobs } from "../../models/media"

/** Posse de uma etapa (DND-158): quem a executa renova; parou de renovar, o processo caiu. */
export const LEASE = 30_000
const RENEW = 10_000

/** Implantação que cuida do trabalho. Sem identidade confirmada, ele só é retomado pela leitura da tela. */
export function here(): string | undefined {
    try {
        return deployment("livekit").instance
    } catch {
        return undefined
    }
}
const shared = globalThis as typeof globalThis & { __battlemapJobs?: Set<string> }
/** Etapas em execução neste processo, qualquer que seja o pacote que as iniciou: um atraso na renovação não as derruba. */
const local = (shared.__battlemapJobs ??= new Set())
export const isLocal = (id: string) => local.has(id)

/** Renova até `release`. O sinal cai quando outra passada assume o trabalho. */
export function hold(id: string, claim: string) {
    const lost = new AbortController()
    local.add(id)
    const timer = setInterval(
        () =>
            void Jobs.updateOne({ _id: id, claim, status: "running" }, { until: new Date(Date.now() + LEASE) })
                .then((saved) => {
                    if (!saved.matchedCount) lost.abort()
                })
                .catch(() => {}),
        RENEW,
    )
    timer.unref?.()
    return {
        signal: lost.signal,
        release() {
            clearInterval(timer)
            local.delete(id)
        },
    }
}
