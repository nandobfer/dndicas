import type { EngineKind } from "@/features/vtt-engine/contracts"
import { Feed, Sample } from "@/features/vtt-engine/diagnostics"

/** Sem compor nada por este tempo, em ms, o período de uso acaba. Os blocos chegam pela rede, em lotes. */
export const FOG_PERIOD_MS = 1000

class Bucket {
    readonly blocks = new Sample()
    refined = 0
    windows = 0
    report() {
        const { refined, windows } = this
        /** `blocks`: cada lembrança composta. `refined`: as refeitas quando o mapa original chegou. `windows`: períodos de uso. */
        return { blocks: this.blocks.stats(), refined, windows }
    }
}
export type FogReport = Record<EngineKind, ReturnType<Bucket["report"]>> & {
    /** Composições interrompidas por falha ou feitas com a aba oculta. */
    dropped: number
}

/**
 * Contagem do `engine.fog` (DND-201), só neste aparelho: a cota de séries está cheia (`tests/backend/telemetry/budget.test.ts`). Guarda só
 * números agregados: nem posições, nem máscaras. A ação do mestre continua em `table.explore`.
 */
export class FogUsage {
    private data = { classic: new Bucket(), rust: new Bucket() }
    private dropped = 0
    private last?: { at: number; kind: EngineKind }
    private readonly feed = new Feed((): FogReport => ({ classic: this.data.classic.report(), rust: this.data.rust.report(), dropped: this.dropped }))
    readonly snapshot = this.feed.snapshot
    readonly subscribe = this.feed.subscribe

    readonly clear = () => {
        this.data = { classic: new Bucket(), rust: new Bucket() }
        this.dropped = 0
        this.last = undefined
        this.feed.changed(true)
    }
    lost() {
        this.dropped++
        this.feed.changed()
    }
    /** `ms`: sem a conferência com o clássico. */
    composed(kind: EngineKind, ms: number, refining: boolean) {
        if (document.hidden) return this.lost()
        const now = performance.now(),
            own = this.data[kind]
        if (this.last?.kind !== kind || now - this.last.at > FOG_PERIOD_MS) own.windows++
        this.last = { at: now, kind }
        own.blocks.add(ms)
        if (refining) own.refined++
        this.feed.changed()
    }
}
