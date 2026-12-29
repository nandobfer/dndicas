import type { EngineKind } from "@/features/vtt-engine/contracts"
import { Feed, Sample } from "@/features/vtt-engine/diagnostics"
import type { Composed } from "../maps/composition"

/** Sem desenhar nada por este tempo, em ms, a interação acaba. */
export const COMPOSE_PERIOD_MS = 1000
/** Do pedido ao fim do desenho, em ms: acima disto a mesa travou. */
export const COMPOSE_PAUSE_MS = 100

class Bucket {
    readonly frames = new Sample()
    finished = 0
    interrupted = 0
    pauses = 0
    full = 0
    partial = 0
    regions = 0
    area = 0
    reused = 0
    report() {
        const { finished, interrupted, pauses, full, partial, regions, area, reused } = this
        /**
         * `finished` e `interrupted`: interações, pelo motor que as abriu. `full` e `partial`: quadros refeitos inteiros e quadros que
         * aproveitaram o anterior. `regions`: refeitas nos parciais. `reused`: parte dos pixels que veio do quadro anterior, de 0 a 1.
         */
        return { frames: this.frames.stats(), finished, interrupted, pauses, full, partial, regions, reused: area ? reused / area : null }
    }
}
export type ComposeReport = Record<EngineKind, ReturnType<Bucket["report"]>> & {
    /** Quadros fora da amostra: aba oculta ou falha da própria coleta. */
    dropped: number
}

/**
 * Contagem do `engine.compose` (DND-203), só neste aparelho: a cota de séries está cheia (`tests/backend/telemetry/budget.test.ts`). Guarda
 * só números agregados. Uma falha aqui nunca chega ao desenho.
 */
export class ComposeUsage {
    private data = { classic: new Bucket(), rust: new Bucket() }
    private dropped = 0
    private open?: { kind: EngineKind; at: number }
    private timer?: ReturnType<typeof setTimeout>
    /** Quando a aba voltou a aparecer. O que foi pedido antes esperou por ela, não pela mesa. */
    private shownAt = -Infinity
    private readonly feed = new Feed((): ComposeReport => ({ classic: this.data.classic.report(), rust: this.data.rust.report(), dropped: this.dropped }))
    readonly snapshot = this.feed.snapshot
    readonly subscribe = this.feed.subscribe

    /** Um mapa abriu. Devolve a saída, que interrompe a interação em curso. */
    enter() {
        const seen = () => {
            if (!document.hidden) this.shownAt = performance.now()
        }
        document.addEventListener("visibilitychange", seen)
        return () => {
            document.removeEventListener("visibilitychange", seen)
            this.interrupt()
        }
    }
    readonly clear = () => {
        this.data = { classic: new Bucket(), rust: new Bucket() }
        this.dropped = 0
        this.end()
        this.feed.changed(true)
    }
    private end() {
        clearTimeout(this.timer)
        this.timer = this.open = undefined
    }
    /** Encerra a interação que ficou parada. Um relógio só por interação, e não um por quadro. */
    private readonly settle = () => {
        const { open } = this
        if (!open) return
        const left = open.at + COMPOSE_PERIOD_MS - performance.now()
        if (left > 0) {
            this.timer = setTimeout(this.settle, left)
            return
        }
        this.data[open.kind].finished++
        this.end()
        this.feed.changed()
    }
    interrupt() {
        if (!this.open) return
        this.data[this.open.kind].interrupted++
        this.end()
        this.feed.changed()
    }
    /** `ms`: o desenho, sem a conferência com o clássico. `waited`: do pedido do quadro ao fim dele. Devolve se o quadro vale como amostra. */
    composed(kind: EngineKind, ms: number, waited: number, surfaces: readonly Composed[]): boolean {
        try {
            const now = performance.now()
            if (document.hidden || now - waited < this.shownAt) {
                this.dropped++
                this.feed.changed()
                return false
            }
            const own = this.data[kind]
            if (this.open) this.open.at = now
            else {
                this.open = { kind, at: now }
                this.timer = setTimeout(this.settle, COMPOSE_PERIOD_MS)
            }
            own.frames.add(ms)
            if (waited > COMPOSE_PAUSE_MS) own.pauses++
            if (surfaces.every(({ full }) => full)) own.full++
            else own.partial++
            for (const { full, regions, area, reused } of surfaces) {
                if (!full) own.regions += regions
                own.area += area
                own.reused += reused
            }
            this.feed.changed()
            return true
        } catch {
            this.dropped++
            return false
        }
    }
}
