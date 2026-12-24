import { DomainError } from "@/lib/api/route"
import { APP_VERSION } from "@/lib/config/version"
import { logger } from "@/lib/logger"
import { environmentLabel } from "@/lib/observability/environment"

type Result = "success" | "conflict" | "refused" | "error"
const failure = (error: unknown): Result =>
    !(error instanceof DomainError) || error.status >= 500 ? "error" : error.status === 409 ? "conflict" : "refused"

interface Attempt {
    module: string
    operation: string
    message: string
    /** Dimensões fechadas da operação. Nunca nomes, ids, coordenadas nem quantidades. */
    labels?: Record<string, string>
}

/**
 * Um registro por tentativa: resultado e tempo da transação. Sem `attempt`, nada é medido; `counts` decide no fim, quando só a transação
 * sabe se a tentativa interessa. A repetição da mesma operação não conta, e falhar ao medir não muda o resultado.
 */
export function attemptMeter(attempt: Attempt | undefined, counts: () => boolean = () => true) {
    const start = performance.now()
    function emit(result: Result) {
        if (!attempt || !counts()) return
        try {
            logger.info(
                {
                    module: attempt.module,
                    operation: attempt.operation,
                    ...attempt.labels,
                    result,
                    ms: Math.round(performance.now() - start),
                    environment: environmentLabel(),
                    version: APP_VERSION,
                },
                attempt.message,
            )
        } catch {
            // Sem registro desta tentativa.
        }
    }
    return async <T>(work: Promise<T>, repeated: (value: T) => boolean) => {
        try {
            const value = await work
            if (!repeated(value)) emit("success")
            return value
        } catch (error) {
            emit(failure(error))
            throw error
        }
    }
}

/** Ativações pela biblioteca de Cenas e pelo Escudo (DND-159). */
export const activationMeter = (counts?: () => boolean) => attemptMeter({ module: "campaign-scenes", operation: "cenas/ativar", message: "Tentativa de ativar uma cena." }, counts)
/** Preparação que muda a cena que está na mesa: mapa, nome, paredes, luz, elenco e diferenças aplicadas (DND-159). */
export const liveSceneMeter = (counts?: () => boolean) =>
    attemptMeter({ module: "campaign-scenes", operation: "cenas/atualizar-ativa", message: "Tentativa de atualizar uma cena na mesa." }, counts)
