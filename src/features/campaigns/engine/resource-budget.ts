import { MAP_BLOCK } from "@/features/vtt-engine/contracts"

export type Budget = { bytes: number; concurrency: number }
/** 0: qualidade escolhida. 1: menos memória e menos nitidez. 2: só o necessário para jogar. */
export type Level = 0 | 1 | 2
/** O que denuncia falta de memória: o heap informado pelo navegador, uma região que não pôde ser preparada ou o Canvas perdido. */
export type Strain = "heap" | "decode" | "context"

/** Parte do orçamento inicial que vale em cada nível. */
const SHARE = [1, 0.5, 0.25] as const
/** Ocupação do heap que reduz, que leva direto ao mínimo e abaixo da qual a qualidade pode voltar. A distância entre elas evita o vaivém. */
const HEAP = { reduced: 0.85, critical: 0.95, recovered: 0.7 }
/** Sinais neste intervalo são o mesmo aperto. */
const BURST_MS = 1000
/** Um aperto resolvido só com descarte não reduz nada, a menos que outro venha neste prazo. */
const GRACE_MS = 10_000
/** Tempo estável antes de subir um nível. Dobra quando o aperto volta logo depois. */
export const RECOVER_MS = 30_000
const RECOVER_MAX_MS = 240_000
const SAMPLE_MS = 5000

/** Aparelho modesto guarda menos e prepara menos de cada vez. */
export function deviceBudget(): Budget {
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8,
        coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches
    const blocks = coarse || memory <= 4 ? 24 : 64
    return { bytes: blocks * MAP_BLOCK * MAP_BLOCK * 4, concurrency: blocks > 24 ? 4 : 2 }
}
type Heap = { usedJSHeapSize?: number; jsHeapSizeLimit?: number }
/** Ocupação do heap, de 0 a 1. Sem a API, `null`: a mesa segue pelos outros sinais. */
function heapUse() {
    const { usedJSHeapSize: used, jsHeapSizeLimit: limit } = (performance as Performance & { memory?: Heap }).memory ?? {}
    return used && limit ? used / limit : null
}

/** Capacidade para os recursos da mesa neste momento. Reduz sob pressão e volta sozinha, um nível por vez. */
export class ResourceBudget {
    private base?: Budget
    private now: Level = 0
    private strainedAt = -Infinity
    private recoveredAt = -Infinity
    private sampledAt = -Infinity
    private wait = RECOVER_MS
    private timer?: ReturnType<typeof setTimeout>
    private readonly listeners = new Set<() => void>()

    constructor(
        /** Lido no primeiro uso: o motor avulso nasce com o módulo, também no servidor. */
        private readonly measure: () => Budget = deviceBudget,
        private readonly onChange: (from: Level, to: Level) => void = () => {},
    ) {}
    private get full() {
        return (this.base ??= this.measure())
    }
    readonly level = () => this.now
    get bytes() {
        return this.full.bytes * SHARE[this.now]
    }
    get concurrency() {
        return Math.max(1, Math.floor(this.full.concurrency * SHARE[this.now]))
    }
    /** Prepara também o que está perto da tela. */
    get ahead() {
        return this.now === 0
    }
    readonly subscribe = (notify: () => void) => {
        this.listeners.add(notify)
        return () => void this.listeners.delete(notify)
    }
    /** Lê o heap, no máximo uma vez a cada cinco segundos. Devolve se ele está apertado. */
    tight() {
        const now = performance.now()
        if (now - this.sampledAt < SAMPLE_MS) return false
        this.sampledAt = now
        return (heapUse() ?? 0) >= HEAP.reduced
    }
    /** `relieved`: o descarte do que era dispensável já soltou memória. */
    strain(cause: Strain, relieved: boolean) {
        const now = performance.now(),
            since = now - this.strainedAt
        if (since < BURST_MS) return
        this.strainedAt = now
        const wanted = cause === "heap" ? ((heapUse() ?? 0) >= HEAP.critical ? 2 : 1) : Math.min(2, this.now + 1)
        if (wanted > this.now && !(relieved && wanted === 1 && since >= GRACE_MS)) {
            this.wait = now - this.recoveredAt < this.wait * 2 ? Math.min(RECOVER_MAX_MS, this.wait * 2) : RECOVER_MS
            this.move(wanted as Level)
        }
        this.arm()
    }
    private arm() {
        clearTimeout(this.timer)
        this.timer = undefined
        if (this.now) this.timer = setTimeout(() => this.recover(), this.wait)
    }
    private recover() {
        // Oculta, a página não prova que há folga.
        if (!document.hidden && (heapUse() ?? 0) <= HEAP.recovered) {
            this.recoveredAt = performance.now()
            this.move((this.now - 1) as Level)
        }
        this.arm()
    }
    private move(next: Level) {
        const from = this.now
        this.now = next
        this.onChange(from, next)
        for (const notify of [...this.listeners]) notify()
    }
    /** Saída da mesa: o aperto dela não vale para a próxima. */
    reset() {
        clearTimeout(this.timer)
        this.timer = undefined
        this.strainedAt = this.recoveredAt = this.sampledAt = -Infinity
        this.wait = RECOVER_MS
        if (this.now) this.move(0)
    }
}
