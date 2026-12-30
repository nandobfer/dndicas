import type { BridgeCost, NativeCost, NativeOutcome } from "@/features/vtt-engine/bridge"
import type { Capability, EngineKind } from "@/features/vtt-engine/contracts"
import { Feed, FRAME_30, FRAME_60, PAUSE_MS, Sample, type Stats } from "@/features/vtt-engine/diagnostics"
import { engineOf, stages, type Activity, type Served, type Stage, type StageEngine } from "./frame-context"
import type { FrameRecord, GroundRecord, ProfileObserver } from "./frame-profiler"
import type { SceneSize } from "./memory-telemetry"
import type { QualityLevel } from "../table/quality"

/** Contextos guardados. O usado há mais tempo sai, e os quadros dele entram na conta dos descartados. */
export const MAX_GROUPS = 16
/** Quadros a partir dos quais a mediana e o p95 dizem algo. */
export const ENOUGH = 30

const noBridge = (): BridgeCost => ({ calls: 0, input: 0, call: 0, output: 0, sent: 0, received: 0 })
/** Tempo de cada etapa, separado pelo motor que trabalhou nela. */
class Costs {
    private readonly all = new Map<string, { stage: Stage; engine: StageEngine; sample: Sample; bridge: BridgeCost }>()
    add({ spent, bridge, kinds }: GroundRecord) {
        for (const [stage, ms] of spent) {
            const engine = engineOf(stage, kinds),
                key = `${stage}:${engine}`
            let cost = this.all.get(key)
            if (!cost) this.all.set(key, (cost = { stage, engine, sample: new Sample(), bridge: noBridge() }))
            cost.sample.add(ms)
            const crossed = bridge.get(stage)
            if (crossed) for (const name of Object.keys(crossed) as (keyof BridgeCost)[]) cost.bridge[name] += crossed[name]
        }
    }
    /** `share`: parte do desenho de todos estes quadros, que somou `total`. */
    report(total: number) {
        return [...this.all.values()]
            .map(({ stage, engine, sample, bridge }) => {
                const stats = sample.stats()!
                return { stage, engine, stats, share: total > 0 ? stats.total / total : null, bridge: bridge.calls ? { ...bridge } : null }
            })
            .sort((a, b) => stages.indexOf(a.stage) - stages.indexOf(b.stage))
    }
}
class Group {
    readonly draws = new Sample()
    readonly waits = new Sample()
    readonly intervals = new Sample()
    readonly costs = new Costs()
    /** Quadro inteiro sem a conferência, por quem o compôs. `idle`: Rust escolhido, sem nada para planejar. */
    readonly composers = { classic: new Sample(), rust: new Sample(), mixed: new Sample(), recovery: new Sample(), idle: new Sample() }
    private readonly since = performance.now()
    private until = this.since
    frames = 0
    over60 = 0
    over30 = 0
    pauses = 0
    full = 0
    regions = 0
    area = 0
    reused = 0
    constructor(readonly activity: Activity, readonly complexity: SceneSize, readonly quality: QualityLevel, readonly scene: number) {}
    add(record: FrameRecord) {
        const { draw, waited, interval, spent, kinds, surfaces } = record
        this.frames++
        this.until = performance.now()
        this.draws.add(draw)
        this.waits.add(waited)
        this.composers[kinds.compose ?? "idle"].add(draw - (spent.get("checks") ?? 0))
        if (interval !== null) {
            this.intervals.add(interval)
            if (interval > FRAME_60) this.over60++
            if (interval > FRAME_30) this.over30++
            if (interval > PAUSE_MS) this.pauses++
        }
        this.costs.add(record)
        if (surfaces.every(({ full }) => full)) this.full++
        for (const { full, regions, area, reused } of surfaces) {
            if (!full) this.regions += regions
            this.area += area
            this.reused += reused
        }
    }
    report(id: string) {
        const intervals = this.intervals.stats(),
            draws = this.draws.stats()!,
            { activity, complexity, quality, scene, frames, over60, over30, pauses, full, regions, area, reused } = this
        return {
            id, activity, complexity, quality, scene, frames, over60, over30, pauses, full, regions,
            /** Do primeiro ao último quadro, com os repousos. */
            period: this.until - this.since,
            partial: frames - full,
            reused: area ? reused / area : null,
            draws,
            waits: this.waits.stats()!,
            intervals,
            fps: intervals && intervals.total > 0 ? (intervals.count * 1000) / intervals.total : null,
            composers: { classic: this.composers.classic.stats(), rust: this.composers.rust.stats(), mixed: this.composers.mixed.stats(), recovery: this.composers.recovery.stats(), idle: this.composers.idle.stats() },
            costs: this.costs.report(draws.total),
        }
    }
}
export type GroupReport = ReturnType<Group["report"]>
export type FramesReport = {
    /** Do contexto usado por último ao mais antigo. */
    groups: GroupReport[]
    /** Quadros só do fundo em vídeo. Não contam como movimento. */
    ground: { draws: Stats; costs: GroupReport["costs"] } | null
    outside: { capability: Capability; kind: Served; stats: Stats }[]
    native: { outcomes: Record<NativeOutcome, number>; compute: Stats | null; total: Stats | null }
    dropped: number
    overhead: Stats | null
}

/** Distribuições dos quadros da mesa por contexto, só neste aparelho. Guarda números e categorias, nunca o que estava na cena. */
export class FrameSamples implements ProfileObserver {
    private data = this.blank()
    private readonly feed = new Feed((): FramesReport => {
        const { groups, ground, outside, native, dropped, overhead } = this.data,
            draws = ground.draws.stats()
        return {
            ground: draws && { draws, costs: ground.costs.report(draws.total) },
            groups: [...groups].reverse().map(([id, group]) => group.report(id)),
            outside: [...outside.values()].map(({ capability, kind, sample }) => ({ capability, kind, stats: sample.stats()! })),
            native: { outcomes: { ...native.outcomes }, compute: native.compute.stats(), total: native.total.stats() },
            dropped,
            overhead: overhead.stats(),
        }
    })
    readonly snapshot = this.feed.snapshot
    readonly subscribe = this.feed.subscribe

    private blank() {
        return {
            groups: new Map<string, Group>(),
            ground: { draws: new Sample(), costs: new Costs() },
            outside: new Map<string, { capability: Capability; kind: Served; sample: Sample }>(),
            native: { outcomes: { used: 0, late: 0, compared: 0, different: 0, failed: 0 }, compute: new Sample(), total: new Sample() },
            dropped: 0,
            overhead: new Sample(),
        }
    }
    frame(record: FrameRecord) {
        const { groups } = this.data,
            { activity, complexity, quality, scene } = record,
            id = `${activity}:${complexity}:${quality}:${scene}`,
            group = groups.get(id) ?? new Group(activity, complexity, quality, scene)
        // Volta ao fim da fila: o primeiro é sempre o usado há mais tempo.
        groups.delete(id)
        groups.set(id, group)
        group.add(record)
        if (groups.size > MAX_GROUPS) {
            const [oldest, { frames }] = groups.entries().next().value!
            groups.delete(oldest)
            this.data.dropped += frames
        }
        this.feed.changed()
    }
    ground(record: GroundRecord) {
        const { ground } = this.data
        ground.draws.add(record.draw)
        ground.costs.add(record)
        this.feed.changed()
    }
    outside(capability: Capability, kind: Served, ms: number) {
        const { outside } = this.data,
            key = `${capability}:${kind}`
        let own = outside.get(key)
        if (!own) outside.set(key, (own = { capability, kind, sample: new Sample() }))
        own.sample.add(ms)
        this.feed.changed()
    }
    /** Um plano pedido ao aplicativo agora. Se a amostra for zerada antes do desfecho, ele não conta. */
    readonly planning = () => {
        const { data } = this
        return (cost: NativeCost) => {
            if (data === this.data) this.native(cost)
        }
    }
    private native({ outcome, compute, total }: NativeCost) {
        const { native } = this.data
        native.outcomes[outcome]++
        if (compute !== undefined) native.compute.add(compute)
        if (total !== undefined) native.total.add(total)
        this.feed.changed()
    }
    dropped() {
        this.data.dropped++
        this.feed.changed()
    }
    overhead(ms: number) {
        this.data.overhead.add(ms)
    }
    readonly clear = () => {
        this.data = this.blank()
        this.feed.changed(true)
    }
}

/** A etapa que mais pesou no desenho, quando há quadros bastantes para dizer. A conferência não é trabalho da mesa. */
export function heaviest({ frames, costs }: GroupReport) {
    if (frames < ENOUGH) return
    const totals = new Map<Stage, number>()
    for (const { stage, share } of costs) if (share && stage !== "checks") totals.set(stage, (totals.get(stage) ?? 0) + share)
    return [...totals].map(([stage, share]) => ({ stage, share })).sort((a, b) => b.share - a.share)[0]
}
export type StageComparison = { stage: Stage; classic: Stats | null; rust: Stats | null; /** Há quadros bastantes dos dois. */ enough: boolean }
/** As etapas em que os dois motores trabalharam no mesmo contexto: mesma cena, gesto, complexidade e qualidade. */
export function compareStages({ costs }: GroupReport): StageComparison[] {
    const of = (stage: Stage, engine: EngineKind) => costs.find((cost) => cost.stage === stage && cost.engine === engine)?.stats ?? null
    return stages.flatMap((stage) => {
        const classic = of(stage, "classic"),
            rust = of(stage, "rust")
        return classic && rust ? [{ stage, classic, rust, enough: Math.min(classic.count, rust.count) >= ENOUGH }] : []
    })
}
