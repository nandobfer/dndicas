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
/** `completed`: ficou utilizável por este caminho. `peak`: maior ocupação enquanto ele atendia, mesmo que a cena tenha aberto por outro. */
export type SceneCost = { completed: number; peak: number }
/** `drops`: do que era de um mapa desta faixa. As mudanças de qualidade são da cena que estava na mesa. */
export type SceneRelief = { drops: Record<DropReason, Drops>; reductions: number; recoveries: number }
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
    relief: Record<SceneSize, SceneRelief>
}
const noDrops = () => Object.fromEntries(dropReasons.map((reason) => [reason, { count: 0, bytes: 0 }])) as Record<DropReason, Drops>

const blank = () => ({
    peak: 0,
    drops: noDrops(),
    reused: { count: 0, bytes: 0 },
    cancelled: 0,
    started: 0,
    completed: 0,
    reductions: 0,
    recoveries: 0,
    lost: 0,
    scenes: Object.fromEntries(sceneSizes.map((size) => [size, Object.fromEntries(mapModes.map((mode) => [mode, { completed: 0, peak: 0 }]))])) as MemoryReport["scenes"],
    relief: Object.fromEntries(sceneSizes.map((size) => [size, { drops: noDrops(), reductions: 0, recoveries: 0 }])) as MemoryReport["relief"],
})
/** Resumo da última mesa encerrada: um número, sem dizer qual era. */
let afterExit: number | null = null

/**
 * Contagem do `engine.memory` (DND-200), só neste aparelho: a cota de séries está cheia (`tests/backend/telemetry/budget.test.ts`).
 * Guarda apenas somas. Uma falha aqui nunca chega ao descarte nem à partida.
 */
export class MemoryUsage {
    private data = blank()
    private scene?: { key: string; size: SceneSize; /** O mapa desta cena começou a abrir: antes disso, a ocupação é da anterior. */ opened: boolean; usable: boolean }
    private readonly feed: Feed<MemoryReport>
    readonly snapshot: () => MemoryReport
    readonly subscribe: (notify: () => void) => () => void

    constructor(
        private readonly now: () => Holdings & { level: Level; budget: number },
        /** Caminho que abriu o mapa da mesa. */
        private readonly mode: () => MapMode = () => "direct",
    ) {
        this.feed = new Feed(() => {
            const { scenes, relief, drops, reused, ...rest } = this.data
            return { ...this.now(), ...rest, scenes: structuredClone(scenes), relief: structuredClone(relief), drops: structuredClone(drops), reused: { ...reused }, afterExit }
        })
        this.snapshot = this.feed.snapshot
        this.subscribe = this.feed.subscribe
    }
    private count(run: () => void) {
        try {
            run()
        } catch {
            this.data.lost++
        }
        this.feed.changed()
    }
    /** A ocupação mudou. */
    held() {
        this.count(() => {
            const { active, reserved, kept } = this.now(),
                total = active + reserved + kept
            this.data.peak = Math.max(this.data.peak, total)
            if (!this.scene?.opened) return
            const cost = this.data.scenes[this.scene.size][this.mode()]
            cost.peak = Math.max(cost.peak, total)
        })
    }
    dropped(reason: DropReason, bytes: number, size?: SceneSize) {
        this.count(() => {
            for (const drops of [this.data.drops, ...(size ? [this.data.relief[size].drops] : [])]) {
                drops[reason].count++
                drops[reason].bytes += bytes
            }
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
        const change = to > from ? "reductions" : "recoveries"
        this.count(() => {
            this.data[change]++
            if (this.scene) this.data.relief[this.scene.size][change]++
        })
    }
    /** A mesa passou a mostrar esta cena ou andar. A primeira é a abertura, e republicar a mesma não é troca. */
    enter(key: string, pixels: number) {
        this.count(() => {
            if (this.scene?.key === key) return
            if (this.scene) this.data.started++
            this.scene = { key, size: sizeOf(pixels), opened: false, usable: false }
        })
    }
    /** O mapa da cena começou a abrir. */
    opened() {
        if (this.scene) this.scene.opened = true
    }
    /** A cena aceita a primeira ação. Reconexão, zoom e refinamento avisam de novo e não contam. */
    usable() {
        this.count(() => {
            if (!this.scene || this.scene.usable) return
            this.scene.usable = this.scene.opened = true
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
        this.held()
        this.feed.changed(true)
    }
}
