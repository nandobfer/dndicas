import type { Board } from "../tokens/schema"
import type { Manifest } from "../exploration/schema"
import type { Glimpse } from "./scene"
export function memoryDelta(before: Manifest | undefined, next: Manifest | undefined) {
    if (!before || !next || before.scope !== next.scope) return next
    const parts = Object.fromEntries(Object.entries(next.parts).filter(([k, v]) => before.parts[k] !== v))
    return { ...next, parts }
}
export function mergeMemory(before: Manifest | undefined, next: Manifest | undefined) {
    if (!before || !next || before.scope !== next.scope) return next
    // Dentro do mesmo escopo a exploração só cresce: uma revisão anterior chegou atrasada.
    if (next.revision < before.revision) return before
    return { ...next, parts: { ...before.parts, ...next.parts } }
}
export type Batch = {
    replace?: boolean
    board: Board
    document?: string
    order?: string[]
    revoked?: string[]
    operation?: string
    revision: number
    /** Substitui o que estava revelado: o lote vale também para os arrastes em curso. */
    glimpse?: Glimpse
    /** Sessões dos arrastes que terminam neste lote: gravados ou desfeitos por uma mudança nas paredes. */
    ended?: string[]
}
export type Fragment = { type: "perspective"; generation: number; index: number; total: number; chunk: string }
export function fragments(batch: Batch, generation: number) {
    const text = JSON.stringify(batch),
        size = 10000,
        total = Math.ceil(text.length / size)
    return Array.from({ length: total }, (_, index): Fragment => ({
        type: "perspective",
        generation,
        index,
        total,
        chunk: text.slice(index * size, (index + 1) * size),
    }))
}
export class Assembly {
    get incomplete() {
        return this.total > 0
    }
    generation = 0
    private parts: string[] = []
    private total = 0
    append(m: Fragment): Batch | undefined {
        if (m.generation < this.generation) return
        if (m.generation > this.generation) {
            this.parts = []
            this.generation = m.generation
            this.total = m.total
        }
        if (this.total !== m.total || m.index !== this.parts.length) return
        this.parts.push(m.chunk)
        if (this.parts.length !== this.total) return
        const batch = JSON.parse(this.parts.join("")) as Batch
        this.parts = []
        this.total = 0
        return batch
    }
}
