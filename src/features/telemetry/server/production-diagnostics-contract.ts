import { dimensions, engineSides, type Dimension } from "@/features/campaigns/engine/diagnostic-catalog"

/**
 * O que é próprio do contrato `opex.production-telemetry` v1 (DND-208 e OPE-294). O resto do lote é o mesmo do ambiente de teste. A fonte é
 * `src/features/production-telemetry/contract.ts`, no repositório `opex`; `tests/fixtures/opex-production-telemetry/v1` são os exemplos de lá.
 */
export const PRODUCTION_PATH = "/api/v1/production-telemetry/batches"

/** `pending`: o Opex ainda não comprovou o deploy. Vale tentar de novo, e não é falha. `stop`: nada mais será aceito. */
export type Verdict = "retry" | "pending" | "lost" | "stop"
export type Contract = {
    head: Readonly<Record<string, unknown>>
    /** Como o contrato declara estas dimensões. */
    declare(ids: readonly Dimension[]): object[]
    /** O que fazer com um lote recusado. */
    judge(status: number, code: string | null): Verdict
}

const named = (id: Dimension) => ({ id, label: dimensions[id].label, comparable: dimensions[id].comparable })

export const productionContract = (commit: string): Contract => ({
    head: { schema: "opex.production-telemetry", version: 1, release: { commit } },
    // Sem a lista, o Opex trataria todo valor medido como um lado. A primeira definição vale pela versão inteira: vai sempre completa.
    declare: (ids) => ids.map((id) => (id === "engine" ? { ...named(id), values: engineSides } : named(id))),
    judge(status, code) {
        if (status === 409 && code === "RELEASE_PENDING") return "pending"
        if (status === 429 || status >= 500) return "retry"
        // 410 aqui é só deste lote: a janela dele ficou fora do período da versão, e os seguintes ainda valem.
        return status === 401 || status === 403 ? "stop" : "lost"
    },
})

export const testContract: Contract = {
    head: { schema: "opex.test-telemetry", version: 1 },
    declare: (ids) => ids.map(named),
    judge(status, code) {
        if (status === 409 && code === "PUBLICATION_PENDING") return "pending"
        if (status === 429 || status >= 500) return "retry"
        return [401, 403, 410].includes(status) ? "stop" : "lost"
    },
}

/** Só a resposta do próprio Opex, sobre este envio e depois de gravar, vale como confirmação. */
export function confirms(answer: unknown, id: string) {
    const { success, data } = (answer ?? {}) as { success?: unknown; data?: { status?: unknown; batch?: unknown; receivedAt?: unknown } | null }
    return success === true && (data?.status === "accepted" || data?.status === "duplicate") && data.batch === id && typeof data.receivedAt === "string" && Number.isFinite(Date.parse(data.receivedAt))
}
