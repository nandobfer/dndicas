import { Feed } from "@/features/vtt-engine/diagnostics"
import type { Holdings } from "./memory-telemetry"

/** Intervalo mínimo entre duas leituras, em ms. Só há leitura com a mesa desenhando. */
export const MEMORY_EVERY = 5000
export type Level = { current: number; peak: number }
/**
 * Fontes medidas em separado, que nunca se somam: o heap e a memória do WebView2, por exemplo, cobrem parte dos mesmos bytes.
 * `null`: este aparelho não informa. `managed`: imagens e regiões da mesa. `graphics`: estimativa pelas dimensões.
 */
export const memorySources = ["heap", "wasm", "managed", "graphics", "app", "webview"] as const
export type MemorySource = (typeof memorySources)[number]
export type FrameMemoryReport = { readings: number; failures: number; sources: Record<MemorySource, Level | null> }
type Reading = Partial<Record<MemorySource, number | null | undefined>>
/** `since`: uma leitura começada até este instante não serve. */
export type DesktopReading = (since: number) => Promise<Reading | null> | null

const blank = (): FrameMemoryReport => ({ readings: 0, failures: 0, sources: { heap: null, wasm: null, managed: null, graphics: null, app: null, webview: null } })

/** Picos de memória durante o uso da mesa, sem depender do Diagnóstico aberto. */
export class FrameMemory {
    private data = blank()
    private at = -Infinity
    /** Quando a amostra foi zerada. */
    private since = -Infinity
    private readonly feed = new Feed((): FrameMemoryReport => ({ ...this.data, sources: { ...this.data.sources } }))
    readonly snapshot = this.feed.snapshot
    readonly subscribe = this.feed.subscribe

    constructor(
        private readonly wasm: () => number | null,
        private readonly held: () => Pick<Holdings, "active" | "reserved" | "kept" | "estimated">,
        /** `null`: não é o aplicativo, ou ele não informa. */
        private readonly desktop: DesktopReading = () => null,
        private readonly read?: (source: MemorySource, bytes: number) => void,
    ) {}
    sample() {
        const now = performance.now()
        if (now - this.at < MEMORY_EVERY) return
        this.at = now
        const { data } = this
        try {
            const heap = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize,
                { active, reserved, kept, estimated } = this.held()
            data.readings++
            this.keep({ heap, wasm: this.wasm(), managed: active + reserved + kept, graphics: estimated })
            // Zerar no meio da consulta troca `data`: a resposta antiga não entra na amostra nova.
            void this.desktop(this.since)?.then(
                (reading) => data === this.data && reading && this.keep(reading),
                () => this.failed(data),
            )
        } catch {
            this.failed(data)
        }
    }
    private failed(data: FrameMemoryReport) {
        data.failures++
        this.feed.changed()
    }
    private keep(reading: Reading) {
        const { sources } = this.data
        for (const source of memorySources) {
            const current = reading[source]
            if (typeof current !== "number" || !Number.isFinite(current)) continue
            sources[source] = { current, peak: Math.max(current, sources[source]?.peak ?? 0) }
            this.read?.(source, current)
        }
        this.feed.changed()
    }
    readonly clear = () => {
        this.data = blank()
        this.at = -Infinity
        this.since = performance.now()
        this.feed.changed(true)
    }
}
