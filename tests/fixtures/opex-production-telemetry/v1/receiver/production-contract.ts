// Cópia de src/features/production-telemetry/contract.ts do repositório nandobfer/opex, commit b6065a9c (OPE-294). Só os imports mudam: não edite aqui.
import { z } from "zod"
import { batchShape, dimensionShape, identifier, label, listOfDimensions, parseContract, RELEASE_ERRORS, TELEMETRY_ERRORS, TELEMETRY_LIMITS } from "./contract"

/**
 * Contrato `opex.production-telemetry` v1 (OPE-294), ver `aicontext/modules/production-telemetry.md`: agregados que o servidor de uma
 * aplicação em produção envia ao Opex. É o contrato de teste com o commit da versão e os valores das dimensões. Os exemplos de
 * `__tests__/fixtures/production-telemetry/v1` são os mesmos nas duas pontas.
 */

export const PRODUCTION_TELEMETRY_SCHEMA = "opex.production-telemetry"
export const PRODUCTION_TELEMETRY_VERSION = 1
export const PRODUCTION_TELEMETRY_PATH = "/api/v1/production-telemetry/batches"

export const PRODUCTION_ENV_PREFIX = "OPEX_PRODUCTION_TELEMETRY_"
export const PRODUCTION_ENV = { url: `${PRODUCTION_ENV_PREFIX}URL`, token: `${PRODUCTION_ENV_PREFIX}TOKEN`, version: `${PRODUCTION_ENV_PREFIX}VERSION` } as const

const DAY = 86_400_000
/** Somas por hora: cobrem o maior período de uma análise. */
export const HOURS_RETENTION_MS = 90 * DAY
/** Lotes individuais: reconhecem o reenvio e servem aos períodos que cortam uma hora. */
export const BATCHES_RETENTION_MS = 7 * DAY
/** Depois de gerar outra credencial, a anterior ainda vale por este tempo. */
export const PREVIOUS_CREDENTIAL_MS = DAY
/** A versão nova responde antes de o deploy terminar, e a antiga ainda envia o que mediu: folga nas duas pontas do período no ar. */
export const SWAP_MARGIN_MS = 15 * 60_000
/** Tempo em que uma versão que já saiu ainda pode ter voltado sem o deploy ter terminado. */
export const PROOF_WAIT_MS = 30 * 60_000

export const PRODUCTION_ERRORS = {
    ...(({ PUBLICATION_PENDING: _pending, PUBLICATION_ENDED: _ended, ...rest }) => rest)(TELEMETRY_ERRORS),
    ...RELEASE_ERRORS,
}
export type ProductionErrorCode = keyof typeof PRODUCTION_ERRORS

const valueSchema = z.strictObject({ id: identifier, label, side: z.boolean("Informe true ou false") })
const dimensionSchema = z.strictObject({
    ...dimensionShape,
    values: z
        .array(valueSchema)
        .min(1, "Informe ao menos um valor ou tire o campo")
        .max(TELEMETRY_LIMITS.valuesPerDimension, `Máximo de ${TELEMETRY_LIMITS.valuesPerDimension} valores por dimensão`)
        .refine((values) => new Set(values.map(({ id }) => id)).size === values.length, "Há um valor repetido")
        .optional(),
})

export const productionBatchSchema = z.strictObject({
    schema: z.literal(PRODUCTION_TELEMETRY_SCHEMA),
    version: z.literal(PRODUCTION_TELEMETRY_VERSION),
    release: z.strictObject({ commit: z.string("Informe o commit").regex(/^[a-f0-9]{40}$/, "Use os 40 caracteres do commit, em minúsculas") }),
    ...batchShape,
    dimensions: listOfDimensions(dimensionSchema),
})
export type ProductionBatch = z.infer<typeof productionBatchSchema>

/** Confere versão do contrato, formato e relações. Lança `BatchRefused`. */
export const parseProductionBatch = (raw: unknown): ProductionBatch => parseContract(raw, { name: PRODUCTION_TELEMETRY_SCHEMA, version: PRODUCTION_TELEMETRY_VERSION, schema: productionBatchSchema })
