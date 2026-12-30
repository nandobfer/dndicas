// Trechos de src/features/observability/{constants,logic/percentiles}.ts do repositório nandobfer/opex, commit b6065a9c (OPE-294): não edite aqui.
export const MIN_SAMPLE_P50 = 20
export const MIN_SAMPLE_P95 = 100
export const MIN_SAMPLE_COMPARE = 30

/** Limite superior da faixa em que o quantil cai, na unidade dos limites. `above` = passou da última faixa: o valor é o piso. */
export function bucketQuantile(buckets: readonly number[] | null, limits: readonly number[] | null, quantile: number, minimum: number): { value: number; above: boolean } | null {
    if (!buckets || !limits?.length || buckets.length !== limits.length + 1) return null
    const total = buckets.reduce((sum, count) => sum + count, 0)
    // O aumento estimado pode dar 19,98 para 20 medições.
    if (Math.round(total) < minimum) return null
    let reached = 0
    const index = limits.findIndex((_, position) => (reached += buckets[position]) >= total * quantile - 1e-9)
    return index >= 0 ? { value: limits[index], above: false } : { value: limits[limits.length - 1], above: true }
}
