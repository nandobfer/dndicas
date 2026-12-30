import type { NativeCost } from "@/features/vtt-engine/bridge"
import type { Capability } from "@/features/vtt-engine/contracts"
import { PAUSE_MS } from "@/features/vtt-engine/diagnostics"
import { amountsOf, observed, SeriesSet, type Series } from "@/features/telemetry/series"
import { COLLECTION, engineOperation, FRAME, GROUND, limits, MEMORY, NATIVE, stageOperation, type Platform } from "./diagnostic-catalog"
import { hourOf, SPAN_MS, type Interval } from "./diagnostic-contract"
import { engineOf, type Served } from "./frame-context"
import type { MemorySource } from "./frame-memory"
import type { FrameRecord, GroundRecord, ProfileObserver } from "./frame-profiler"

type By = Readonly<Record<string, string>>
/** `unsure`: pode ser de uma hora ou da seguinte. */
type Slot = Interval & { series: SeriesSet; unsure: boolean }

/** Agregados da janela em curso, para o envio. Fechada, não guarda nada. Zerar a amostra do Diagnóstico não mexe aqui. */
export class DiagnosticWindow implements ProfileObserver {
    private slots: Slot[] = []
    private series = new SeriesSet()
    private platform?: Platform
    /** Entre quanto e quanto o relógio do servidor está à frente do deste aparelho. */
    private ahead?: { min: number; max: number }

    open(platform: Platform) {
        this.platform = platform
    }
    close() {
        this.platform = undefined
        this.slots = []
    }
    /** O que juntou, separado por hora cheia. O que tem hora incerta fica para `doubts`. */
    take(): { window: Interval; series: Series[] }[] {
        const slots = this.slots.filter(({ unsure }) => !unsure)
        this.slots = this.slots.filter(({ unsure }) => unsure)
        return slots.map(({ from, to, series }) => ({ window: { from, to }, series: series.take() }))
    }
    /**
     * Acerta o relógio pelo do servidor, lido em algum momento entre o pedido e a resposta: a demora vira incerteza, e não desvio. Cada
     * resposta estreita a faixa; se ela não combina com as anteriores, algum relógio mudou, e vale a nova.
     */
    sync(now: number, asked: number, received: number) {
        const first = !this.ahead,
            min = Math.max(now - received, this.ahead?.min ?? -Infinity),
            max = Math.min(now - asked, this.ahead?.max ?? Infinity)
        this.ahead = min <= max ? { min, max } : { min: now - received, max: Math.max(now - asked, now - received) }
        if (!first) return
        for (const slot of this.slots) {
            const start = this.at(slot.from),
                end = this.at(slot.to)
            slot.from = start.now
            slot.to = end.now
            slot.unsure = hourOf(start.min) !== hourOf(end.max)
        }
    }
    /** Descarta o que tem hora incerta e devolve quantas medições eram. Espera a hora ficar certa, para a perda poder ser anotada nela. */
    doubts(): number {
        const { min, max } = this.at(Date.now())
        return hourOf(min) === hourOf(max) ? this.drop(({ unsure }) => unsure) : 0
    }
    /** Descarta o que passou da validade e devolve quantas medições eram. */
    expire(ms: number): number {
        const { now } = this.at(Date.now())
        return this.drop(({ from }) => now - from > ms)
    }
    private drop(when: (slot: Slot) => boolean) {
        const gone = this.slots.filter(when)
        this.slots = this.slots.filter((slot) => !gone.includes(slot))
        return gone.reduce((sum, { series }) => sum + amountsOf(series.take()), 0)
    }
    /** Um instante deste aparelho no relógio do servidor. */
    private at(local: number) {
        const { min, max } = this.ahead ?? { min: 0, max: 0 }
        return { min: local + min, now: Math.round(local + (min + max) / 2), max: local + max }
    }
    private slot(): Slot {
        const { min, now, max } = this.at(Date.now()),
            unsure = hourOf(min) !== hourOf(max),
            last = this.slots.at(-1)
        // Relógio que recuou no acerto também abre outro trecho.
        if (last && now >= last.to && last.unsure === unsure && (unsure || hourOf(last.from) === hourOf(now)) && now - last.from <= SPAN_MS) {
            last.to = now
            return last
        }
        const slot = { from: now, to: now, series: new SeriesSet(), unsure }
        this.slots.push(slot)
        return slot
    }
    private each(run: (by: { platform: Platform }) => void) {
        if (!this.platform) return
        try {
            this.series = this.slot().series
            run({ platform: this.platform })
        } catch {
            // O envio nunca atrapalha o desenho nem a leitura local.
        }
    }
    private time(operation: string, metric: string, dimensions: By, value: number, unit: keyof typeof limits = "ms") {
        this.series.add(observed({ operation, metric, dimensions }, Math.max(0, value), limits[unit]))
    }
    private count(operation: string, metric: string, dimensions: By, total = 1) {
        this.series.add({ operation, metric, dimensions, kind: "total", total })
    }
    private part(metric: string, dimensions: By, numerator: number, denominator: number) {
        this.series.add({ operation: FRAME, metric, dimensions, kind: "ratio", numerator, denominator })
    }

    frame({ activity, complexity, quality, draw, waited, interval, spent, bridge, kinds, surfaces }: FrameRecord) {
        this.each(({ platform }) => {
            const by = { gesture: activity, complexity, quality, platform }
            this.time(FRAME, "draw", by, draw)
            this.time(FRAME, "work", { engine: kinds.compose ?? "idle", ...by }, draw - (spent.get("checks") ?? 0))
            this.time(FRAME, "wait", by, waited)
            if (interval !== null) {
                this.time(FRAME, "interval", by, interval)
                if (interval > PAUSE_MS) this.count(FRAME, "pauses", by)
            }
            this.part("full_frames", by, Number(surfaces.every(({ full }) => full)), 1)
            let area = 0,
                reused = 0
            for (const surface of surfaces) {
                area += surface.area
                reused += surface.reused
            }
            if (area > 0) this.part("reused_area", by, reused, area)
            for (const [stage, ms] of spent) this.time(stageOperation(stage), "duration", { engine: engineOf(stage, kinds), ...by }, ms)
            const place = { complexity, platform }
            for (const [stage, cost] of bridge) {
                const operation = stageOperation(stage)
                this.count(operation, "wasm_calls", place, cost.calls)
                this.count(operation, "wasm_input", place, cost.input)
                this.count(operation, "wasm_run", place, cost.call)
                this.count(operation, "wasm_output", place, cost.output)
                this.count(operation, "wasm_sent", place, cost.sent)
                this.count(operation, "wasm_received", place, cost.received)
            }
        })
    }
    ground({ draw }: GroundRecord) {
        this.each((by) => this.time(GROUND, "draw", by, draw))
    }
    outside(capability: Capability, engine: Served, ms: number) {
        this.each((by) => this.time(engineOperation(capability), "duration", { engine, ...by }, ms))
    }
    native({ outcome, compute, total }: NativeCost) {
        this.each((by) => {
            this.count(NATIVE, outcome, by)
            if (compute !== undefined) this.time(NATIVE, "compute", by, compute)
            if (total !== undefined) this.time(NATIVE, "round_trip", by, total)
        })
    }
    checked(capability: Capability, what: "failures" | "fallbacks" | "compared" | "diverged") {
        this.each((by) => this.count(engineOperation(capability), what, by))
    }
    held(source: MemorySource, bytes: number) {
        this.each((by) => this.time(MEMORY, source, by, bytes, "bytes"))
    }
    dropped() {
        this.each((by) => this.count(COLLECTION, "dropped_frames", by))
    }
    overhead(ms: number) {
        this.each((by) => this.time(COLLECTION, "overhead", by, ms))
    }
    /** Medições que não chegaram ao servidor. */
    lost(amount: number) {
        this.each((by) => this.count(COLLECTION, "lost", by, amount))
    }
}
