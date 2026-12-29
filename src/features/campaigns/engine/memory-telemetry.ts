import { Feed } from "@/features/vtt-engine/diagnostics"
import type { Level } from "./resource-budget"
import { mapModes, type MapMode } from "./map-telemetry"

/** `space`: deu lugar a algo mais importante. `pressure`: faltou memória. `ended`: a cena, o acesso ou a mesa acabou. */
export const dropReasons = ["space", "pressure", "ended"] as const
export type DropReason = (typeof dropReasons)[number]
export const sceneSizes = ["small", "medium", "large"] as const
export type SceneSize = (typeof sceneSizes)[number]
export const sizeOf = (pixels: number): SceneSize => (pixels < 2_000_000 ? "small" : pixels < 8_000_000 ? "medium" : "large")

/** Bytes administrados agora. `estimated`: pixels de imagens, Canvas e vídeo, calculados pelas dimensões e fora do orçamento. */
export type Holdings = { active: number; reserved: number; kept: number; estimated: number }
type Drops = { count: number; bytes: number }
export type SceneCost = { completed: number; peak: number }
export type MemoryReport = Holdings & {
    level: Level
    budget: number
    peak: number
    /** Bytes que sobraram na última saída da mesa, nesta página. `null` antes da primeira. */
    afterExit: number | null
    drops: Record<DropReason, Drops>
    reused: Drops
    cancelled: number
    started: number
    completed: number
    reductions: number
    recoveries: number
    /** Registros perdidos por falha da própria contagem. */
    lost: number
    scenes: Record<SceneSize, Record<MapMode, SceneCost>>
}

const blank = () => ({
    peak: 0,
    drops: Object.fromEntries(dropReasons.map((reason) => [reason, { count: 0, bytes: 0 }])) as Record<DropReason, Drops>,
    reused: { count: 0, bytes: 0 },
    cancelled: 0,
    started: 0,
    completed: 0,
    reductions: 0,
    recoveries: 0,
    lost: 0,
    scenes: Object.fromEntries(sceneSizes.map((size) => [size, Object.fromEntries(mapModes.map((mode) => [mode, { completed: 0, peak: 0 }]))])) as MemoryReport["scenes"],
})
/** Resumo da última mesa encerrada: um número, sem dizer qual era. */
let afterExit: number | null = null

/**
 * Contagem do `engine.memory` (DND-200), só neste aparelho: a cota de séries está cheia (`tests/backend/telemetry/budget.test.ts`).
 * Guarda apenas somas. Uma falha aqui nunca chega ao descarte nem à partida.
 */
export class MemoryUsage {
    private data = blank()
    private scene?: { key: string; size: SceneSize; usable: boolean }
    private readonly feed: Feed<MemoryReport>
    readonly snapshot: () => MemoryReport
    readonly subscribe: (notify: () => void) => () => void

    constructor(
        private readonly now: () => Holdings & { level: Level; budget: number },
        /** Caminho que abriu o mapa da mesa. */
        private readonly mode: () => MapMode = () => "direct",
    ) {
        this.feed = new Feed(() => {
            const { scenes, drops, reused, ...rest } = this.data
            return { ...this.now(), ...rest, scenes: structuredClone(scenes), drops: structuredClone(drops), reused: { ...reused }, afterExit }
        })
        this.snapshot = this.feed.snapshot
        this.subscribe = this.feed.subscribe
    }
    private count(run: () => void) {
        try {
            run()
            this.feed.changed()
        } catch {
            this.data.lost++
        }
    }
    /** A ocupação mudou. */
    held() {
        this.count(() => {
            const { active, reserved, kept } = this.now(),
                total = active + reserved + kept
            this.data.peak = Math.max(this.data.peak, total)
            if (!this.scene?.usable) return
            const cost = this.data.scenes[this.scene.size][this.mode()]
            cost.peak = Math.max(cost.peak, total)
        })
    }
    dropped(reason: DropReason, bytes: number) {
        this.count(() => {
            this.data.drops[reason].count++
            this.data.drops[reason].bytes += bytes
        })
    }
    reused(bytes: number) {
        this.count(() => {
            this.data.reused.count++
            this.data.reused.bytes += bytes
        })
    }
    cancelled() {
        this.count(() => this.data.cancelled++)
    }
    moved(from: Level, to: Level) {
        this.count(() => this.data[to > from ? "reductions" : "recoveries"]++)
    }
    /** A mesa passou a mostrar esta cena ou andar. A primeira é a abertura, e republicar a mesma não é troca. */
    enter(key: string, pixels: number) {
        this.count(() => {
            if (this.scene?.key === key) return
            if (this.scene) this.data.started++
            this.scene = { key, size: sizeOf(pixels), usable: false }
        })
    }
    /** A cena aceita a primeira ação. Reconexão, zoom e refinamento avisam de novo e não contam. */
    usable() {
        this.count(() => {
            if (!this.scene || this.scene.usable) return
            this.scene.usable = true
            this.data.scenes[this.scene.size][this.mode()].completed++
            if (this.data.started > this.data.completed) this.data.completed++
        })
    }
    /** A mesa fechou e os trabalhos pendentes terminaram. */
    left(bytes: number) {
        this.count(() => {
            afterExit = bytes
            this.scene = undefined
        })
    }
    /** Zera a contagem. O que está em uso continua, e uma troca em curso sai dela. */
    readonly clear = () => {
        this.data = blank()
        const { active, reserved, kept } = this.now()
        this.data.peak = active + reserved + kept
        this.feed.changed(true)
    }
}
