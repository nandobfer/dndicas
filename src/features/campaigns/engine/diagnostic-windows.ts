import type { NativeCost } from "@/features/vtt-engine/bridge"
import type { Capability, EngineKind } from "@/features/vtt-engine/contracts"
import { PAUSE_MS } from "@/features/vtt-engine/diagnostics"
import { observed, SeriesSet, type Series } from "@/features/telemetry/series"
import { COLLECTION, engineOperation, FRAME, GROUND, limits, MEMORY, NATIVE, stageOperation, type Platform } from "./diagnostic-catalog"
import { engineOf } from "./frame-context"
import type { MemorySource } from "./frame-memory"
import type { FrameRecord, GroundRecord, ProfileObserver } from "./frame-profiler"

type By = Readonly<Record<string, string>>

/** Agregados da janela em curso, para o envio. Fechada, não guarda nada. Zerar a amostra do Diagnóstico não mexe aqui. */
export class DiagnosticWindow implements ProfileObserver {
    private readonly series = new SeriesSet()
    private platform?: Platform

    open(platform: Platform) {
        this.platform = platform
    }
    close() {
        this.platform = undefined
        this.series.take()
    }
    take(): Series[] {
        return this.series.take()
    }
    private each(run: (by: { platform: Platform }) => void) {
        if (!this.platform) return
        try {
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
            this.part("reused_area", by, reused, area)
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
    outside(capability: Capability, engine: EngineKind, ms: number) {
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
