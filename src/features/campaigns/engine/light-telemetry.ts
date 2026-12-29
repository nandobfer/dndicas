import type { EngineKind } from "@/features/vtt-engine/contracts"
import { bandOf, bands, Feed, FRAME_30, FRAME_60, IDLE_MS, Sample, type Band, type Stats } from "@/features/vtt-engine/diagnostics"

/** Faixas pela quantidade de fontes que alcançam a região. */
export const lampBands = ["one", "few", "many", "crowd"] as const
export type LampBand = (typeof lampBands)[number]
export const lampBandOf = (lamps: number): LampBand => (lamps <= 1 ? "one" : lamps <= 4 ? "few" : lamps <= 10 ? "many" : "crowd")

/** Quadros acima de cada limite. */
export type Slow = { over60: number; over30: number }
const slow = <K extends string>(names: readonly K[]) => Object.fromEntries(names.map((name) => [name, { over60: 0, over30: 0 }])) as Record<K, Slow>

class Bucket {
    readonly regions = new Sample()
    readonly lamps = Object.fromEntries(lampBands.map((band) => [band, new Sample()])) as Record<LampBand, Sample>
    readonly walls = Object.fromEntries(bands.map((band) => [band, new Sample()])) as Record<Band, Sample>
    readonly lighting = new Sample()
    readonly draws = new Sample()
    readonly intervals = new Sample()
    over60 = 0
    over30 = 0
    readonly slowLamps = slow(lampBands)
    readonly slowWalls = slow(bands)
    reduced = 0
    refined = 0
    report() {
        const { over60, over30, reduced, refined } = this
        const stats = <K extends string>(all: Record<K, Sample>) => Object.fromEntries(Object.entries<Sample>(all).map(([band, s]) => [band, s.stats()])) as Record<K, Stats | null>
        return {
            regions: this.regions.stats(),
            lamps: stats(this.lamps),
            walls: stats(this.walls),
            /** Só a luz, por quadro que a calculou. */
            lighting: this.lighting.stats(),
            /** O quadro inteiro do Canvas nesses mesmos quadros. */
            draws: this.draws.stats(),
            intervals: this.intervals.stats(),
            over60,
            over30,
            /** Os mesmos quadros lentos, pela região mais complexa de cada um: uma vez por fontes e uma por paredes. */
            slowLamps: structuredClone(this.slowLamps),
            slowWalls: structuredClone(this.slowWalls),
            /** Regiões que saíram em resolução menor, e as refinadas com a luz parada. */
            reduced,
            refined,
        }
    }
}
export type LightEngineReport = ReturnType<Bucket["report"]>
export type LightReport = {
    /** Períodos seguidos de cálculo. */
    windows: number
    engines: Record<EngineKind, LightEngineReport>
    /** Quadros cuja medida não pôde ser fechada. */
    dropped: number
}
export type LightFrame = { ms: number; reduced: number; refined: number; pending: boolean }
/** Um mapa aberto. Falha aqui nunca chega ao desenho. */
export type LightWatch = {
    region: (kind: EngineKind, ms: number, lamps: number, walls: number) => void
    /** A luz deste quadro terminou. Sem nenhuma região calculada, ele não conta: repouso, vídeo e outros redesenhos. */
    lit: (frame: LightFrame) => void
    /** O quadro completo do Canvas saiu e levou `ms`. */
    drawn: (ms: number) => void
    stop: () => void
}

/**
 * Contagem do `engine.light` (DND-195), só neste aparelho: a cota de séries está cheia (`tests/backend/telemetry/budget.test.ts`). Um
 * quadro conta uma vez, com qualquer número de regiões, pelo motor que calculou a última.
 */
export class LightUsage {
    private data = { classic: new Bucket(), rust: new Bucket() }
    private windows = 0
    private dropped = 0
    /** Muda ao zerar: o que estava em curso sai da conta. */
    private round = 0
    private readonly feed = new Feed(
        (): LightReport => ({ windows: this.windows, dropped: this.dropped, engines: { classic: this.data.classic.report(), rust: this.data.rust.report() } }),
    )
    readonly snapshot = this.feed.snapshot
    readonly subscribe = this.feed.subscribe

    readonly clear = () => {
        this.data = { classic: new Bucket(), rust: new Bucket() }
        this.windows = this.dropped = 0
        this.round++
        this.feed.changed(true)
    }
    watch(): LightWatch {
        let kind: EngineKind | undefined,
            /** Maiores contagens entre as regiões do quadro. */
            peak = { lamps: 0, walls: 0 },
            open: (LightFrame & { kind: EngineKind; round: number; peak: { lamps: number; walls: number } }) | undefined,
            /** Fim do último quadro contado, e se ele deixou trabalho para o seguinte. */
            last: { at: number; pending: boolean; round: number } | undefined
        const drop = () => {
            open = undefined
            this.dropped++
        }
        const safe =
            <A extends unknown[]>(run: (...args: A) => void) =>
            (...args: A) => {
                try {
                    run(...args)
                } catch {
                    // Medir não pode interromper a mesa.
                }
            }
        const hide = () => {
            if (document.hidden) last = open = undefined
        }
        document.addEventListener("visibilitychange", hide)
        return {
            region: safe((by, ms, lamps, walls) => {
                kind = by
                peak = { lamps: Math.max(peak.lamps, lamps), walls: Math.max(peak.walls, walls) }
                if (document.hidden) return
                const own = this.data[by]
                own.regions.add(ms)
                own.lamps[lampBandOf(lamps)].add(ms)
                own.walls[bandOf(walls)].add(ms)
                this.feed.changed()
            }),
            lit: safe((frame) => {
                const by = kind,
                    most = peak
                kind = undefined
                peak = { lamps: 0, walls: 0 }
                if (open) drop()
                if (by && !document.hidden) open = { ...frame, kind: by, round: this.round, peak: most }
            }),
            drawn: safe((ms) => {
                const frame = open
                open = undefined
                if (!frame || frame.round !== this.round) return
                const now = performance.now(),
                    own = this.data[frame.kind]
                own.lighting.add(frame.ms)
                own.draws.add(ms)
                own.reduced += frame.reduced
                own.refined += frame.refined
                // Com a mão parada não há quadro a cobrar. Se o anterior deixou refinamento, o atraso é da página.
                if (last && last.round === this.round && (last.pending || now - ms - last.at <= IDLE_MS)) {
                    const interval = now - last.at
                    own.intervals.add(interval)
                    for (const tally of [own, own.slowLamps[lampBandOf(frame.peak.lamps)], own.slowWalls[bandOf(frame.peak.walls)]]) {
                        if (interval > FRAME_60) tally.over60++
                        if (interval > FRAME_30) tally.over30++
                    }
                } else this.windows++
                last = { at: now, pending: frame.pending, round: this.round }
                this.feed.changed()
            }),
            stop: safe(() => {
                document.removeEventListener("visibilitychange", hide)
                if (open) drop()
                last = undefined
            }),
        }
    }
}
