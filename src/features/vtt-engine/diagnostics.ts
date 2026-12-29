import { capabilities, type Capability, type EngineKind } from "./contracts"

/** Valores guardados por série. A mediana e o p95 olham só estes; a contagem, o total e o pior olham todos. */
export const SAMPLE_SIZE = 600
/** Sem movimento por este tempo, a observação para. Curto, para a mão que vai devagar não passar por quadro lento. */
export const IDLE_MS = 50
/** Intervalo entre quadros, em movimento, a partir do qual a pausa é perceptível. */
export const PAUSE_MS = 100
export const FRAME_60 = 1000 / 60
export const FRAME_30 = 1000 / 30
const REFRESH_MS = 500
/** Atraso do temporizador que só uma página travada explica. */
const LATE_MS = 50
const WAITS = 10

export type Stats = { count: number; total: number; median: number; p95: number; worst: number }
export class Sample {
    private readonly values: number[] = []
    private count = 0
    private total = 0
    private worst = 0
    add(value: number) {
        this.values[this.count % SAMPLE_SIZE] = value
        this.count++
        this.total += value
        this.worst = Math.max(this.worst, value)
    }
    /** `null` sem nenhuma amostra: zero é um valor medido. */
    stats(): Stats | null {
        if (!this.count) return null
        const sorted = [...this.values].sort((a, b) => a - b),
            at = (share: number) => sorted[Math.ceil(share * sorted.length) - 1]
        return { count: this.count, total: this.total, median: at(0.5), p95: at(0.95), worst: this.worst }
    }
}
/** `mixed`: cada recurso respondeu por um motor. `none`: o quadro não precisou de nenhum. */
export const mixes = ["classic", "rust", "mixed", "none"] as const
export type Mix = (typeof mixes)[number]
class Frames {
    readonly intervals = new Sample()
    readonly draws = new Sample()
    over60 = 0
    over30 = 0
    pauses = 0
}
export type FrameReport = {
    /** Quadros por segundo de movimento. `null` até haver dois quadros seguidos. */
    fps: number | null
    intervals: Stats | null
    draws: Stats | null
    over60: number
    over30: number
    pauses: number
    longestPause: number | null
}
export type Memory = { heap: number | null; heapLimit: number | null; wasm: number | null; heapPeak: number | null; wasmPeak: number | null }
export type Report = {
    moving: boolean
    frames: Record<Mix, FrameReport>
    operations: Record<Capability, Record<EngineKind, Stats | null>>
    /** Colisão por quantidade de paredes, com a montagem do índice à parte. */
    passages: PassageReport
    /** Teste da animação dos arrastes alheios, sempre no clássico. Não entra em `operations`. */
    crossings: PassageCosts
    /** Do movimento do ponteiro ao quadro que mostra o token no lugar novo. */
    responses: Record<EngineKind, Stats | null>
    /** Movimentos substituídos por outro antes de aparecer: ficam fora de `responses`. */
    superseded: number
    memory: Memory
}

/** Faixas pela quantidade de trechos de parede do andar. */
export const bands = ["none", "small", "medium", "large", "huge"] as const
export type Band = (typeof bands)[number]
export const bandOf = (segments: number): Band =>
    segments === 0 ? "none" : segments <= 50 ? "small" : segments <= 250 ? "medium" : segments <= 1000 ? "large" : "huge"
export type PassageCosts = { bands: Record<Band, Stats | null>; indexing: Stats | null }
export type PassageReport = Record<EngineKind, PassageCosts>
class Passages {
    readonly bands = Object.fromEntries(bands.map((band) => [band, new Sample()])) as Record<Band, Sample>
    readonly indexing = new Sample()
    add(segments: number, ms: number, indexing: number | null) {
        this.bands[bandOf(segments)].add(ms)
        if (indexing !== null) this.indexing.add(indexing)
    }
    report(): PassageCosts {
        return { bands: Object.fromEntries(bands.map((band) => [band, this.bands[band].stats()])) as PassageCosts["bands"], indexing: this.indexing.stats() }
    }
}

/** Leitura para uma janela: refeita quando algo muda, no máximo duas vezes por segundo com ela aberta. Fechada, só é invalidada. */
export class Feed<T> {
    private report?: T
    private refresh?: ReturnType<typeof setTimeout>
    private readonly listeners = new Set<() => void>()
    constructor(private readonly read: () => T) {}
    readonly snapshot = () => (this.report ??= this.read())
    readonly subscribe = (notify: () => void) => {
        this.listeners.add(notify)
        return () => {
            this.listeners.delete(notify)
            if (this.listeners.size || this.refresh === undefined) return
            clearTimeout(this.refresh)
            this.refresh = undefined
            // Sem a atualização cancelada, a leitura guardada ficaria velha ao reabrir.
            this.report = undefined
        }
    }
    changed(now = false) {
        if (now) {
            clearTimeout(this.refresh)
            this.refresh = undefined
            this.report = undefined
            this.listeners.forEach((notify) => notify())
        } else if (!this.listeners.size) this.report = undefined
        else this.refresh ??= setTimeout(() => this.changed(true), REFRESH_MS)
    }
}

type Heap = { usedJSHeapSize?: number; jsHeapSizeLimit?: number }
const known = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null)
const peak = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.max(a, b))

/**
 * Amostras de desempenho deste aparelho. Só observa enquanto a régua anda: cada movimento vale o primeiro quadro completo do Canvas
 * que o mostra, e o intervalo vai de um desses quadros ao outro. Parada, oculta ou só com o fundo em vídeo, nada é contado e nenhum temporizador fica ligado.
 */
export class Diagnostics {
    private frames!: Record<Mix, Frames>
    private operations!: Record<Capability, Record<EngineKind, Sample>>
    private passages!: Record<EngineKind, Passages>
    private crossings!: Passages
    private responses!: Record<EngineKind, Sample>
    private superseded = 0
    /** Movimento de token ainda sem quadro. */
    private steering?: { kind: EngineKind; at: number }
    private peaks = { heap: null as number | null, wasm: null as number | null }
    private moving = false
    private movedAt = 0
    private frameAt?: number
    /** Um movimento pediu um quadro que ainda não saiu. */
    private owed = false
    private waits = 0
    private idle?: ReturnType<typeof setTimeout>
    private readonly feed = new Feed(() => this.read())
    readonly snapshot = this.feed.snapshot
    readonly subscribe = this.feed.subscribe

    constructor(
        /** Motores do movimento que este quadro mostra pela primeira vez. `null`: o redesenho veio de outra coisa. */
        private readonly mix: () => Mix | null,
        private readonly wasmMemory: () => number | null,
    ) {
        this.blank()
    }
    private blank() {
        this.frames = { classic: new Frames(), rust: new Frames(), mixed: new Frames(), none: new Frames() }
        this.operations = Object.fromEntries(capabilities.map((c) => [c, { classic: new Sample(), rust: new Sample() }])) as typeof this.operations
        this.passages = { classic: new Passages(), rust: new Passages() }
        this.crossings = new Passages()
        this.responses = { classic: new Sample(), rust: new Sample() }
        this.superseded = 0
        this.steering = undefined
        this.peaks = { heap: null, wasm: null }
    }
    private changed(now?: boolean) {
        this.feed.changed(now)
    }
    /** Liga a escuta da página. Devolve a saída, que encerra o que estiver aberto. */
    enter() {
        const hide = () => {
            if (!document.hidden) return
            this.rest()
            this.steering = undefined
        }
        document.addEventListener("visibilitychange", hide)
        return () => {
            document.removeEventListener("visibilitychange", hide)
            this.rest()
        }
    }
    /** A régua mudou: a ponta andou, ou um vértice entrou ou saiu. */
    readonly moved = () => {
        if (document.hidden) return
        this.movedAt = performance.now()
        this.owed = true
        this.waits = 0
        if (this.moving) return
        this.moving = true
        this.frameAt = undefined
        this.arm(IDLE_MS)
        this.changed()
    }
    private arm(ms: number) {
        const due = performance.now() + ms
        this.idle = setTimeout(() => {
            const now = performance.now(),
                left = this.movedAt + IDLE_MS - now
            if (left > 0) return this.arm(left)
            // Atrasou, ou o quadro pedido não saiu: a página está travada, e não parada. O próximo quadro mede a pausa.
            if ((now - due > LATE_MS || this.owed) && this.waits++ < WAITS) return this.arm(IDLE_MS)
            this.rest()
        }, ms)
    }
    /** Movimento encerrado. */
    readonly rest = () => {
        clearTimeout(this.idle)
        if (!this.moving) return
        this.moving = false
        this.frameAt = undefined
        this.changed()
    }
    /** Um quadro completo do Canvas saiu e levou `ms` para ser desenhado. */
    readonly frame = (ms: number) => {
        const mix = this.mix()
        if (!this.moving || !mix) return
        const now = performance.now(),
            frames = this.frames[mix]
        frames.draws.add(ms)
        if (this.frameAt !== undefined) {
            const interval = now - this.frameAt
            frames.intervals.add(interval)
            if (interval > FRAME_60) frames.over60++
            if (interval > FRAME_30) frames.over30++
            if (interval > PAUSE_MS) frames.pauses++
        }
        this.frameAt = now
        this.owed = false
        this.changed()
    }
    readonly operation = (capability: Capability, kind: EngineKind, ms: number) => {
        this.operations[capability][kind].add(ms)
        this.changed()
    }
    /** Uma consulta de colisão. `indexing`: tempo de montar o índice, quando ela precisou dele. */
    readonly passage = (kind: EngineKind, segments: number, ms: number, indexing: number | null) => {
        this.operations.collision[kind].add(ms)
        this.passages[kind].add(segments, ms, indexing)
        this.changed()
    }
    /** Um teste da animação entre dois quadros recebidos. */
    readonly crossing = (segments: number, ms: number, indexing: number | null) => {
        this.crossings.add(segments, ms, indexing)
        this.changed()
    }
    /** O token arrastado mudou de lugar em `at`, por conta deste motor. */
    readonly steered = (kind: EngineKind, at: number) => {
        if (document.hidden) return
        if (this.steering) this.superseded++
        this.steering = { kind, at }
    }
    /** O Canvas do arraste terminou um quadro: ele já mostra o último movimento. */
    readonly shown = () => {
        const { steering } = this
        if (!steering) return
        this.steering = undefined
        this.responses[steering.kind].add(performance.now() - steering.at)
        this.changed()
    }
    /** O arraste acabou. O que não chegou à tela não é medido. */
    readonly steady = () => void (this.steering = undefined)
    /** O núcleo entrou ou saiu: a memória reservada mudou sem que nada tenha sido medido. */
    readonly remeasure = () => this.changed(true)
    readonly clear = () => {
        this.blank()
        this.frameAt = undefined
        this.changed(true)
    }
    private read(): Report {
        const memory = (performance as Performance & { memory?: Heap }).memory,
            heap = known(memory?.usedJSHeapSize),
            wasm = this.wasmMemory()
        this.peaks = { heap: peak(this.peaks.heap, heap), wasm: peak(this.peaks.wasm, wasm) }
        return {
            moving: this.moving,
            frames: Object.fromEntries(
                mixes.map((mix) => {
                    const { intervals, draws, over60, over30, pauses } = this.frames[mix],
                        stats = intervals.stats()
                    return [
                        mix,
                        {
                            fps: stats && stats.total > 0 ? (stats.count * 1000) / stats.total : null,
                            intervals: stats,
                            draws: draws.stats(),
                            over60,
                            over30,
                            pauses,
                            longestPause: pauses ? stats!.worst : null,
                        },
                    ]
                }),
            ) as Report["frames"],
            operations: Object.fromEntries(
                capabilities.map((c) => [c, { classic: this.operations[c].classic.stats(), rust: this.operations[c].rust.stats() }]),
            ) as Report["operations"],
            passages: { classic: this.passages.classic.report(), rust: this.passages.rust.report() },
            crossings: this.crossings.report(),
            responses: { classic: this.responses.classic.stats(), rust: this.responses.rust.stats() },
            superseded: this.superseded,
            memory: { heap, heapLimit: known(memory?.jsHeapSizeLimit), wasm, heapPeak: this.peaks.heap, wasmPeak: this.peaks.wasm },
        }
    }
}
