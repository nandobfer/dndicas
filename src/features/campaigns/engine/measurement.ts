import { hasCapability, recentDesktopReport } from "@/features/desktop/runtime"
import type { Capability, EngineCore, EngineKind, Point, Trail } from "@/features/vtt-engine/contracts"
import { Diagnostics } from "@/features/vtt-engine/diagnostics"
import { enginePreferences } from "@/features/vtt-engine/preferences"
import { EngineRuntime } from "@/features/vtt-engine/runtime"
import { sameScale } from "@/features/vtt-engine/wasm-adapter"
import { loadWasmCore } from "@/features/vtt-engine/wasm-loader"
import type { Grid } from "../maps/schema"
import { measurePath, type MeasureMode, type PathMeasure } from "../tools/measurements"
import type { Visual } from "../tools/schema"
import { snapPoint } from "../tools/snapping"
import { classicCore } from "./classic"
import { TableCollision } from "./collision"
import { TableCompose } from "./compose"
import { ComposeUsage } from "./compose-telemetry"
import { DiceEffects } from "./dice-effects"
import { DiceUsage } from "./dice-telemetry"
import { DiagnosticCollection } from "./diagnostic-transport"
import { TableFog } from "./fog"
import { FogUsage } from "./fog-telemetry"
import { TableLight } from "./light"
import { FrameMemory, MEMORY_EVERY, type DesktopReading } from "./frame-memory"
import { FrameProfiler, mark } from "./frame-profiler"
import { FrameSamples } from "./frame-samples"
import { LightUsage } from "./light-telemetry"
import { MapEngine } from "./map"
import { mapUsage } from "./map-telemetry"
import { TableMovement } from "./movement"
import { TableSight } from "./sight"
import { SightUsage } from "./sight-telemetry"
import type { TableResources } from "./resources"
import { CheckedUsage, EngineUsage, MovementUsage } from "./telemetry"

/** A consulta é a mesma do Diagnóstico do aplicativo: o pico vem do processo inteiro, e aqui vale o do uso da mesa. */
const desktopMemory: DesktopReading = (since) =>
    hasCapability("desktop.diagnostics") ? recentDesktopReport(MEMORY_EVERY, since).then((report) => report && { app: report.mainMemory?.current, webview: report.webviewMemory?.current }) : null
/** Capacidades que o gesto de medir prende. A colisão e a movimentação têm o próprio gesto. */
const measuring = ["grid", "measurement"] as const
const finite = (p: Point) => Number.isFinite(p.x) && Number.isFinite(p.y)
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y
const sameAll = (a: Point[], b: Point[]) => a.length === b.length && a.every((p, i) => same(p, b[i]))
/** O núcleo aceita isto de uma vez. É também o teto de um desenho guardado. */
const MAX_POINTS = 1024
type Ruler = { core: EngineCore; grid: Grid; trail: Trail; fixed: Point[]; lengths: number[] }
/** Medida final de um gesto: a escala e os pontos em que ele parou. */
export type Final = { grid: Grid; points: Point[] }
/** Uma mudança da régua, pelo ponteiro ou por um vértice posto ou tirado, com o motor que respondeu por cada capacidade. Vale um quadro só. */
type Step = Partial<Record<Capability, EngineKind>> & { painted?: boolean }

/**
 * Grade, régua e colisão da mesa pelo motor escolhido. Uma instância por mesa aberta: atravessa troca de cena e de andar, porque grade e escala
 * acompanham cada conta. O que o motor não resolve (Livre, sem grade, valor inválido) segue direto pela função clássica, sem contar.
 */
export class TableEngine {
    /** Envio dos agregados ao Opex, onde houver destino. Parado até a mesa ligá-lo. */
    readonly collection = new DiagnosticCollection()
    private readonly checked = (capability: Capability, agreed: boolean) => {
        this.collection.window.checked(capability, "compared")
        if (!agreed) this.collection.window.checked(capability, "diverged")
    }
    readonly usage = new EngineUsage()
    readonly collisionUsage = new CheckedUsage("collision", this.checked)
    readonly lightChecks = new CheckedUsage("light", this.checked)
    readonly lightUsage = new LightUsage()
    /** Luz do mestre, na mesa e na Preparação aberta sobre ela. */
    readonly light: TableLight
    readonly sightChecks = new CheckedUsage("sight", this.checked)
    readonly sightUsage = new SightUsage()
    /** Visão do jogador e de "Ver como". */
    readonly sight: TableSight
    readonly fogChecks = new CheckedUsage("fog", this.checked)
    readonly fogUsage = new FogUsage()
    /** Lembranças do jogador, de "Ver como" e da prévia do mestre. */
    readonly fog: TableFog
    readonly composeChecks = new CheckedUsage("compose", this.checked)
    readonly composeUsage = new ComposeUsage()
    /** Custo de cada etapa dos quadros da mesa, com ou sem o Diagnóstico aberto. */
    readonly samples = new FrameSamples()
    readonly profiler = new FrameProfiler({
        frame: (record) => {
            this.samples.frame(record)
            this.collection.window.frame(record)
            this.memory.sample()
        },
        outside: (...args) => {
            this.samples.outside(...args)
            this.collection.window.outside(...args)
        },
        ground: (record) => {
            this.samples.ground(record)
            this.collection.window.ground(record)
            this.memory.sample()
        },
        dropped: () => {
            this.samples.dropped()
            this.collection.window.dropped()
        },
        overhead: (ms) => {
            this.samples.overhead(ms)
            this.collection.window.overhead(ms)
        },
    })
    readonly memory: FrameMemory
    /** Composição da mesa publicada. A Preparação desenha sempre inteiro. */
    readonly compose: TableCompose
    readonly diceUsage = new DiceUsage()
    /** Efeito dos dados, pela fluidez da composição. */
    readonly dice = new DiceEffects(this.diceUsage)
    readonly movementUsage = new MovementUsage(this.checked)
    readonly collision: TableCollision
    readonly movement: TableMovement
    readonly runtime: EngineRuntime
    /** Mapas da mesa e da Preparação aberta sobre ela, no mesmo núcleo. */
    readonly maps: MapEngine
    /** Memória da mesa, dividida com os mapas da Preparação. */
    readonly resources: TableResources
    readonly diagnostics: Diagnostics
    private ruler?: Ruler
    private measuring = false
    private step?: Step
    /** Onde o ponteiro estava no último movimento, antes do encaixe. */
    private pointer?: Point
    /** Última prévia entregue. */
    private shown?: { points: Point[]; pointer?: Point; step: Step }
    /** Mudança que cada prévia mostra. */
    private readonly steps = new WeakMap<Visual, Step>()
    /** Mudança que o quadro em curso pinta pela primeira vez. */
    private painting?: Step
    /** Última medida deste gesto calculada por um motor. */
    private answer?: Final & { kind: EngineKind }
    /** Guardado pela lista de pontos, que nunca muda depois de criada: some junto com ela. */
    private readonly known = new WeakMap<Point[], { grid: Grid; result: ReturnType<PathMeasure> }>()

    constructor(load: () => Promise<EngineCore> = loadWasmCore) {
        this.runtime = new EngineRuntime({
            classic: classicCore,
            load,
            preference: (capability) => enginePreferences()[capability],
            // A colisão e a movimentação se registram sozinhas: a conferência com o clássico não entra no custo. A luz, a visão, a névoa e a composição também.
            onOperation: (capability, kind, ms, recovered) => {
                // A composição diz sozinha quando planeja: começar um quadro só escolhe o motor.
                if (capability !== "compose") this.profiler.operated(capability, recovered ? "recovery" : kind, ms)
                if (!["collision", "movement", "light", "sight", "fog", "compose"].includes(capability)) this.diagnostics.operation(capability, kind, ms)
            },
            onCore: () => this.diagnostics.remeasure(),
            onFailure: (failure) => {
                if (failure.fallback) for (const capability of failure.capabilities) this.profiler.ran(capability, "recovery")
                for (const capability of failure.capabilities) {
                    this.collection.window.checked(capability, "failures")
                    if (failure.fallback) this.collection.window.checked(capability, "fallbacks")
                }
                this.usage.failure(failure)
                this.collisionUsage.failure(failure)
                this.movementUsage.failure(failure)
                this.lightChecks.failure(failure)
                this.sightChecks.failure(failure)
                this.fogChecks.failure(failure)
                this.composeChecks.failure(failure)
            },
        })
        this.collision = new TableCollision(this.runtime, () => this.diagnostics, this.collisionUsage)
        this.light = new TableLight(this.runtime, this.lightUsage, this.lightChecks)
        this.sight = new TableSight(this.runtime, this.sightUsage, this.sightChecks)
        this.fog = new TableFog(this.runtime, this.fogUsage, this.fogChecks)
        this.compose = new TableCompose(this.runtime, this.composeUsage, this.composeChecks, this.dice, this.profiler)
        this.maps = new MapEngine(this.runtime, undefined, () => {
            const local = this.samples.planning()
            return (cost) => {
                local(cost)
                this.collection.window.native(cost)
            }
        })
        this.resources = this.maps.resources
        this.memory = new FrameMemory(() => this.runtime.memory(), this.resources.usage.snapshot, desktopMemory, (source, bytes) => this.collection.window.held(source, bytes))
        this.movement = new TableMovement(this.runtime, () => this.diagnostics, this.movementUsage)
        this.diagnostics = new Diagnostics(
            () => {
                const step = this.painting
                this.painting = undefined
                if (!step) return null
                const { grid, measurement } = step
                return grid && measurement && grid !== measurement ? "mixed" : (measurement ?? grid ?? "none")
            },
            () => this.runtime.memory(),
        )
    }
    /** Entrada na mesa. Devolve a saída. Nada é baixado aqui: o Rust só vem com a primeira medição, um mapa grande, o primeiro arraste de token, a primeira luz acesa do mestre, a primeira visão de jogador, a primeira lembrança, o primeiro movimento da câmera ou o Diagnóstico. */
    enter() {
        // Fixa a escolha desta janela: outra aberta depois não a troca.
        enginePreferences()
        const leave = this.diagnostics.enter(),
            unprofile = this.profiler.enter()
        this.resources.enter()
        return () => {
            this.end()
            this.collision.release()
            this.movement.release()
            this.dice.reset()
            this.resources.leave()
            leave()
            unprofile()
            this.runtime.dispose()
        }
    }
    readonly begin = (mode: MeasureMode) => {
        this.end()
        this.measuring = true
        this.runtime.begin(measuring)
        if (mode === "ruler" || mode === "path") this.usage.begin(this.runtime.kind("measurement"))
    }
    /** Com `final`, o gesto terminou com uma medida. Sem, foi cancelado. */
    readonly end = (final?: Final) => {
        if (this.usage.counting) this.usage.end(final && this.answered(final))
        this.measuring = false
        this.ruler = this.step = this.painting = this.answer = this.pointer = this.shown = undefined
        this.runtime.end(measuring)
        this.diagnostics.rest()
    }
    /** Motor que respondeu pelos pontos finais. Soltar antes do quadro deixa a ponta sem conta: ela é feita aqui. */
    private answered({ grid, points }: Final) {
        const last = this.answer
        if (last && sameScale(last.grid, grid) && sameAll(last.points, points)) return last.kind
        this.answer = undefined
        this.measure(grid, points.slice(), false)
        return (this.answer as typeof last)?.kind
    }
    /**
     * A ferramenta entregou uma prévia: ela mostra a última mudança. Se essa já foi pintada, a prévia veio de um vértice posto ou tirado
     * sem mover a ponta, e vale uma mudança própria, sem o encaixe da anterior. Com os mesmos pontos e o ponteiro parado, nada mudou: a
     * pinça e o dedo que solta só republicam a prévia.
     */
    readonly preview = (visual: Visual) => {
        if (!this.measuring || visual.kind !== "measure") return
        const { pointer, shown } = this,
            still = shown && shown.pointer === pointer && sameAll(shown.points, visual.points)
        this.step = still ? shown.step : this.step && !this.step.painted ? this.step : {}
        if (!still) {
            this.diagnostics.moved()
            mark("drawing")
        }
        this.shown = { points: visual.points.slice(), pointer, step: this.step }
        this.steps.set(visual, this.step)
    }
    /** O Canvas vai pintar esta prévia. Repintar a mesma, ou outra da mesma mudança, não vale outro quadro. */
    readonly paint = (visual?: Visual) => {
        const step = visual && this.steps.get(visual)
        this.painting = step?.painted ? undefined : step
        if (step) step.painted = true
    }
    private fit([grid, p, mode, zoom, free = false]: Parameters<typeof snapPoint>, passive?: boolean, used?: (kind: EngineKind) => void) {
        if (!grid.enabled || free || mode === "free" || !finite(p) || !(zoom > 0)) return snapPoint(grid, p, mode, zoom, free)
        return this.runtime.use(
            "grid",
            (core) => {
                used?.(core.kind)
                return core.grid.snap(grid, p, mode, zoom)
            },
            passive,
        )
    }
    readonly snap: typeof snapPoint = (...args) => this.fit(args)
    /** Marcador sob o ponteiro, sem gesto: usa o motor que estiver pronto, sem mandar carregar. */
    readonly hover: typeof snapPoint = (...args) => this.fit(args, true)
    /** Encaixe pedido pelo próprio gesto: a régua andou. */
    readonly aim: typeof snapPoint = (...args) => {
        if (!this.measuring) return this.snap(...args)
        const step: Step = (this.step = {})
        if (!this.pointer || !same(this.pointer, args[1])) this.pointer = { ...args[1] }
        return this.fit(args, false, (kind) => (step.grid = kind))
    }
    /** Medição de quem está neste aparelho, refeita a cada movimento. */
    readonly live: PathMeasure = (grid, points) => this.measure(grid, points, false)
    /** Medição recebida ou mantida como desenho: usa o motor que estiver pronto, sem mandar carregar. */
    readonly shared: PathMeasure = (grid, points) => this.measure(grid, points, true)

    private measure(grid: Grid, points: Point[], shared: boolean) {
        if (points.length < 2 || points.length > MAX_POINTS || !points.every(finite)) return measurePath(grid, points)
        const known = this.known.get(points)
        if (known?.grid === grid) return known.result
        const { segments, total } = this.runtime.use(
            "measurement",
            (core) => {
                if (shared || !this.measuring) return core.measurement.path(grid, points)
                const reached = this.follow(core, grid, points)
                this.answer = { grid, points, kind: core.kind }
                if (this.painting) this.painting.measurement = core.kind
                return reached
            },
            shared,
        )
        const result = { segments: segments.map((length, i) => ({ a: points[i], b: points[i + 1], length })), total }
        this.known.set(points, { grid, result })
        return result
    }
    /** Só refaz o que mudou desde a última conta: fixa os vértices novos, tira os removidos e mede até a ponta. */
    private follow(core: EngineCore, grid: Grid, points: Point[]) {
        const last = points.length - 1
        let ruler = this.ruler
        // Se a conta falhar no meio, a próxima começa do zero.
        this.ruler = undefined
        if (!ruler || ruler.core !== core || !sameScale(ruler.grid, grid)) ruler = { core, grid, trail: core.measurement.trail(grid), fixed: [], lengths: [] }
        const { trail, fixed, lengths } = ruler
        let kept = 0
        while (kept < fixed.length && kept < last && same(fixed[kept], points[kept])) kept++
        while (fixed.length > kept) {
            trail.pop()
            fixed.pop()
            lengths.pop()
        }
        for (const p of points.slice(kept, last)) {
            const { segment } = trail.push(p)
            fixed.push({ x: p.x, y: p.y })
            lengths.push(segment)
        }
        const { segment, total } = trail.reach(points[last])
        this.ruler = ruler
        // O primeiro vértice é a origem e não tem trecho.
        return { segments: [...lengths.slice(1), segment], total }
    }
    readonly clear = () => {
        this.usage.clear()
        this.collisionUsage.clear()
        this.lightChecks.clear()
        this.lightUsage.clear()
        this.sightChecks.clear()
        this.sightUsage.clear()
        this.fogChecks.clear()
        this.fogUsage.clear()
        this.composeChecks.clear()
        this.composeUsage.clear()
        this.samples.clear()
        this.profiler.restart()
        this.memory.clear()
        this.diceUsage.clear()
        mapUsage.clear()
        this.movementUsage.clear()
        this.resources.usage.clear()
        this.diagnostics.clear()
    }
}
