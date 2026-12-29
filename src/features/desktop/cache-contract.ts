import { z } from "zod"
import { MAX_MAP_REGIONS, type MapPlan } from "@/features/vtt-engine/contracts"

/** Pedido do aplicativo: a cena e a revisão que a tela espera, em `<cena>:<revisão>`. Sem ele, a rota responde como sempre respondeu. */
export const MAP_CACHE_HEADER = "X-Map-Cache"
/** Chave deste arquivo para esta pessoa, só na resposta a quem mandou `MAP_CACHE_HEADER`. Nunca é guardada. */
export const MAP_KEY_HEADER = "X-Map-Key"
/** Igual ao limite do aplicativo (`cache/mod.rs`). */
export const MAX_CACHED_MAP = 64 * 1024 * 1024

export type CachedMapKind = "image" | "thumbnail"
/** Onde um arquivo vale. No disco vira só resumo. */
export type MapAddress = { account: string; campaign: string; access: string; slot: string }
export type MapEntry = { at: MapAddress; tag: string; key: string; generation: number }
/** O que deixa de valer: um arquivo, uma campanha ou tudo o que não é desta conta. */
export type MapCacheTarget = { kind: "slot"; account: string; campaign: string; slot: string } | { kind: "campaign"; campaign: string } | { kind: "others"; account: string }

const count = z.number().int().nonnegative()
export const foundMapSchema = z.object({ generation: count, entry: z.object({ tag: z.string().min(1).max(200), bytes: count }).nullable() })
export type FoundMap = z.infer<typeof foundMapSchema>

export const mapCacheStatusSchema = z.object({
    available: z.boolean(),
    bytes: count,
    /** `null`: o Windows não informou o espaço livre, e nada novo é guardado. */
    limit: count.nullable(),
    files: count,
    /** Já invalidados, que o sistema ainda não deixou apagar. */
    pending: count,
    discards: z.object({ replaced: count, space: count, expired: count, corrupt: count, revoked: count, cleared: count }),
    faults: z.object({ read: count, write: count, integrity: count, space: count, index: count }),
    late: count,
})
export type MapCacheStatus = z.infer<typeof mapCacheStatusSchema>

const finite = z.number().finite()
/** Regiões em coluna, linha, x, y, largura e altura. */
export const nativePlanSchema = z
    .object({
        level: count.max(32),
        visible: count,
        regions: z.array(z.tuple([finite, finite, finite, finite, finite, finite])).max(MAX_MAP_REGIONS),
        computeUs: finite.nonnegative(),
    })
    .refine(({ visible, regions }) => visible <= regions.length)
    .transform(({ level, visible, regions, computeUs }): { plan: MapPlan; computeMs: number } => ({
        plan: { level, visible, regions: regions.map(([col, row, x, y, width, height]) => ({ col, row, x, y, width, height })) },
        computeMs: computeUs / 1000,
    }))
export type NativePlan = z.infer<typeof nativePlanSchema>
