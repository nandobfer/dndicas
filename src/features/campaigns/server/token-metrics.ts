import { DomainError } from "@/lib/api/route"
import { APP_VERSION } from "@/lib/config/version"
import { logger } from "@/lib/logger"
import { environmentLabel } from "@/lib/observability/environment"
import type { Command } from "../tokens/schema"

type Result = "success" | "conflict" | "refused" | "error"
const failure = (error: unknown): Result =>
    !(error instanceof DomainError) || error.status >= 500 ? "error" : error.status === 409 ? "conflict" : "refused"

/**
 * Um registro por tentativa de mostrar ou ocultar (DND-160): alcance, resultado e tempo da transação. Nomes, ids,
 * coordenadas e quantidades nunca entram. A repetição da mesma operação não conta, e falhar ao medir não muda o resultado.
 */
export function visibilityMeter(cmd: Pick<Command, "action"> | undefined) {
    const start = performance.now(),
        scope = cmd?.action === "visibility" ? (cmd as Extract<Command, { action: "visibility" }>).scope : undefined
    function emit(result: Result) {
        if (!scope) return
        try {
            logger.info(
                {
                    module: "campaign-tokens",
                    operation: "tokens/visibilidade",
                    scope,
                    result,
                    ms: Math.round(performance.now() - start),
                    environment: environmentLabel(),
                    version: APP_VERSION,
                },
                "Tentativa de mostrar ou ocultar tokens.",
            )
        } catch {
            // Sem registro desta tentativa.
        }
    }
    return async <T>(attempt: Promise<T>, repeated: (value: T) => boolean) => {
        try {
            const value = await attempt
            if (!repeated(value)) emit("success")
            return value
        } catch (error) {
            emit(failure(error))
            throw error
        }
    }
}
