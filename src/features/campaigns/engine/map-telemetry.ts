import { Sample, type Stats } from "@/features/vtt-engine/diagnostics"

export const mapOrigins = ["table", "preparation"] as const
export type MapOrigin = (typeof mapOrigins)[number]
/** `direct`: caminho clássico. Os outros dois são o carregamento progressivo, pelo motor que planejou as regiões. */
export const mapModes = ["direct", "typescript", "rust"] as const
export type MapMode = (typeof mapModes)[number]
export type MapReport = {
    /** Aberturas encerradas neste modo: refinadas, com falha ou canceladas. */
    opened: number
    /** Chegaram a mostrar um mapa utilizável. */
    completed: number
    cancelled: number
    /** Aberturas perdidas e leituras do original que falharam, mesmo que uma nova tentativa tenha dado certo. */
    failed: number
    /** Voltas ao planejador TypeScript ou ao desenho direto. */
    recovered: number
    usable: Stats | null
    refined: Stats | null
    /** Maior total de regiões guardadas e reservadas, em bytes. */
    peak: number
}
export type MapUsageReport = Record<MapOrigin, { started: number; /** Em uso pela miniatura, sem nenhuma leitura em curso. */ waiting: number; modes: Record<MapMode, MapReport> }>

class Bucket {
    opened = 0
    completed = 0
    cancelled = 0
    failed = 0
    recovered = 0
    peak = 0
    readonly usable = new Sample()
    readonly refined = new Sample()
    report(): MapReport {
        const { opened, completed, cancelled, failed, recovered, peak } = this
        return { opened, completed, cancelled, failed, recovered, peak, usable: this.usable.stats(), refined: this.refined.stats() }
    }
}
const blank = () => ({ started: 0, waiting: 0, modes: { direct: new Bucket(), typescript: new Bucket(), rust: new Bucket() } })

/** Uma abertura de mapa. Cada marco vale uma vez; zoom e regiões novas depois do refinamento não contam. */
export type MapOpening = {
    /** O mapa apareceu, mesmo só com a miniatura. */
    usable: () => void
    /** A tela apareceu na qualidade certa. */
    refined: () => void
    /** Nada abriu: encerra a abertura. */
    failed: () => void
    /** O original falhou, mas a miniatura mantém o mapa em uso: a abertura continua, à espera de nova tentativa. */
    interrupted: () => void
    /** Nova tentativa de ler o original, na mesma abertura. */
    resumed: () => void
    recovered: () => void
    buffers: (bytes: number) => void
    /** Encerramento. Antes do refinamento e sem nenhuma falha, é cancelamento. */
    end: () => void
}

/**
 * Contagem do `engine.map` (DND-192), só neste aparelho: a cota de séries de Campanhas está cheia
 * (`tests/backend/telemetry/budget.test.ts`). O tempo com a página oculta não entra. Falha aqui nunca chega ao carregamento.
 */
export class MapUsage {
    private data = { table: blank(), preparation: blank() }
    private report?: MapUsageReport
    private readonly listeners = new Set<() => void>()

    readonly snapshot = () =>
        (this.report ??= Object.fromEntries(
            mapOrigins.map((origin) => {
                const { started, waiting, modes } = this.data[origin]
                return [origin, { started, waiting, modes: Object.fromEntries(mapModes.map((mode) => [mode, modes[mode].report()])) }]
            }),
        ) as MapUsageReport)
    readonly subscribe = (notify: () => void) => {
        this.listeners.add(notify)
        return () => void this.listeners.delete(notify)
    }
    private changed() {
        this.report = undefined
        this.listeners.forEach((notify) => notify())
    }
    /** Zera a contagem. As aberturas em curso saem dela. */
    readonly clear = () => {
        this.data = { table: blank(), preparation: blank() }
        this.changed()
    }
    /** `mode` é lido no desfecho: vale o motor que de fato respondeu. */
    open(origin: MapOrigin, mode: () => MapMode): MapOpening {
        const own = this.data[origin],
            begun = performance.now()
        let hidden = 0,
            since = document.hidden ? begun : undefined,
            usable: number | undefined,
            recovered = 0,
            peak = 0,
            failures = 0,
            waiting = false,
            /** Onde as falhas aparecem enquanto a abertura não termina. */
            noted: Bucket | undefined,
            bucket: Bucket | undefined
        const elapsed = () => {
            const now = performance.now()
            return now - begun - hidden - (since === undefined ? 0 : now - since)
        }
        const visibility = () => {
            const now = performance.now()
            if (document.hidden) since ??= now
            else if (since !== undefined) {
                hidden += now - since
                since = undefined
            }
        }
        document.addEventListener("visibilitychange", visibility)
        const safe =
            <A extends unknown[]>(run: (...args: A) => void) =>
            (...args: A) => {
                try {
                    run(...args)
                } catch {
                    // Medir não pode interromper a mesa.
                }
            }
        const wait = (next: boolean) => {
            if (waiting === next) return
            waiting = next
            own.waiting += next ? 1 : -1
        }
        const close = (outcome: "refined" | "failed" | "cancelled") => {
            if (bucket) return
            document.removeEventListener("visibilitychange", visibility)
            wait(false)
            bucket = own.modes[mode()]
            bucket.opened++
            bucket.recovered += recovered
            if (noted) noted.failed -= failures
            bucket.failed += failures
            bucket.peak = Math.max(bucket.peak, peak)
            if (usable !== undefined) {
                bucket.completed++
                bucket.usable.add(usable)
            }
            if (outcome === "refined") bucket.refined.add(elapsed())
            else if (outcome === "failed" || !failures) bucket[outcome]++
            this.changed()
        }
        own.started++
        safe(() => this.changed())()
        return {
            usable: safe(() => {
                if (!bucket) usable ??= elapsed()
            }),
            refined: safe(() => close("refined")),
            failed: safe(() => close("failed")),
            interrupted: safe(() => {
                if (bucket) return
                noted ??= own.modes[mode()]
                noted.failed++
                failures++
                wait(true)
                this.changed()
            }),
            resumed: safe(() => {
                wait(false)
                this.changed()
            }),
            end: safe(() => close("cancelled")),
            recovered: safe(() => {
                if (!bucket) return void recovered++
                bucket.recovered++
                this.changed()
            }),
            buffers: safe((bytes) => {
                peak = Math.max(peak, bytes)
                if (!bucket || bucket.peak >= peak) return
                bucket.peak = peak
                this.changed()
            }),
        }
    }
}
/** Uma contagem por página: soma o que foi aberto na mesa e na Preparação, com ou sem mesa montada. */
export const mapUsage = new MapUsage()
