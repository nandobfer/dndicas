import type { Board } from "../tokens/schema"
export type Batch = {
    board: Board
    document?: string
    removed: string[]
    order?: string[]
    revoked?: string[]
    operation?: string
    revision: number
}
export type Fragment = { type: "perspective"; generation: number; index: number; total: number; chunk: string }
export function fragments(batch: Batch, generation: number) {
    const text = JSON.stringify(batch),
        size = 10000,
        total = Math.ceil(text.length / size)
    return Array.from(
        { length: total },
        (_, index): Fragment => ({ type: "perspective", generation, index, total, chunk: text.slice(index * size, (index + 1) * size) }),
    )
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
