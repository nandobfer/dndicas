/** Agregados que se somam entre janelas, quadros e pessoas sem perder a distribuição. Nunca guardam percentis prontos. */
type Named = { operation: string; metric: string; dimensions: Readonly<Record<string, string>> }
export type Distribution = Named & { kind: "distribution"; count: number; sum: number; min: number; max: number; buckets: number[] }
export type Total = Named & { kind: "total"; total: number }
export type Ratio = Named & { kind: "ratio"; numerator: number; denominator: number }
export type Series = Distribution | Total | Ratio

const keyOf = ({ operation, metric, dimensions }: Named) => {
    let key = `${operation}|${metric}`
    for (const name of Object.keys(dimensions).sort()) key += `|${name}=${dimensions[name]}`
    return key
}
/** Medições individuais por trás de uma série. */
export const amountOf = (series: Series) => (series.kind === "distribution" ? series.count : 1)
export const amountsOf = (all: readonly Series[]) => all.reduce((sum, series) => sum + amountOf(series), 0)

/** Uma observação. `limits`: cada faixa inclui o próprio limite, e a última guarda o que passa de todos. */
export function observed(named: Named, value: number, limits: readonly number[]): Distribution {
    const at = limits.findIndex((limit) => value <= limit),
        buckets = Array<number>(limits.length + 1).fill(0)
    buckets[at < 0 ? limits.length : at] = 1
    return { ...named, kind: "distribution", count: 1, sum: value, min: value, max: value, buckets }
}

/** Uma soma que perde a exatidão estragaria o envio inteiro: a parcela fica de fora. */
function fits(own: Series, more: Series) {
    if (own.kind === "distribution" && more.kind === "distribution") return own.buckets.length === more.buckets.length && own.sum + more.sum <= Number.MAX_SAFE_INTEGER
    if (own.kind === "total" && more.kind === "total") return own.total + more.total <= Number.MAX_SAFE_INTEGER
    return own.kind === "ratio" && more.kind === "ratio" && Math.max(own.numerator + more.numerator, own.denominator + more.denominator) <= Number.MAX_SAFE_INTEGER
}

/** Séries de uma janela. */
export class SeriesSet {
    private all = new Map<string, Series>()
    get size() {
        return this.all.size
    }
    /** `admit`: decide se uma série que ainda não está aqui pode entrar. Devolve se ela foi somada. */
    add(series: Series, admit?: (key: string) => boolean): boolean {
        const key = keyOf(series),
            own = this.all.get(key)
        if (!own) {
            if (admit && !admit(key)) return false
            this.all.set(key, series.kind === "distribution" ? { ...series, buckets: [...series.buckets] } : { ...series })
        } else if (!fits(own, series)) return false
        else if (own.kind === "distribution" && series.kind === "distribution") {
            own.count += series.count
            own.sum += series.sum
            own.min = Math.min(own.min, series.min)
            own.max = Math.max(own.max, series.max)
            series.buckets.forEach((count, i) => (own.buckets[i] += count))
        } else if (own.kind === "total" && series.kind === "total") own.total += series.total
        else if (own.kind === "ratio" && series.kind === "ratio") {
            own.numerator += series.numerator
            own.denominator += series.denominator
        }
        return true
    }
    /** Entrega o que juntou e recomeça vazio. */
    take(): Series[] {
        const all = [...this.all.values()]
        this.all = new Map()
        return all
    }
}
