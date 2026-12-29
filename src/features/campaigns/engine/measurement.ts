import type { Capability, EngineCore, EngineKind, Point, Trail } from "@/features/vtt-engine/contracts"
import { Diagnostics } from "@/features/vtt-engine/diagnostics"
import { enginePreferences } from "@/features/vtt-engine/preferences"
import { EngineRuntime } from "@/features/vtt-engine/runtime"
import { sameScale } from "@/features/vtt-engine/wasm-adapter"
import { loadWasmCore } from "@/features/vtt-engine/wasm-loader"
import type { Grid } from "../maps/schema"
import { measurePath, type MeasureMode, type PathMeasure } from "../tools/measurements"
import { snapPoint } from "../tools/snapping"
import { classicCore } from "./classic"
import { EngineUsage } from "./telemetry"

const finite = (p: Point) => Number.isFinite(p.x) && Number.isFinite(p.y)
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y
/** O núcleo aceita isto de uma vez. É também o teto de um desenho guardado. */
const MAX_POINTS = 1024
type Ruler = { core: EngineCore; grid: Grid; trail: Trail; fixed: Point[]; lengths: number[] }

/**
 * Grade e régua da mesa pelo motor escolhido. Uma instância por mesa aberta: atravessa troca de cena e de andar, porque grade e escala
 * acompanham cada conta. O que o motor não resolve (Livre, sem grade, valor inválido) segue direto pela função clássica, sem contar.
 */
export class TableEngine {
    readonly usage = new EngineUsage()
    readonly runtime: EngineRuntime
    readonly diagnostics: Diagnostics
    private ruler?: Ruler
    private measuring = false
    /** Motor que respondeu por cada capacidade neste gesto. O encaixe vale só para o último movimento: Shift o liga e desliga. */
    private work: Partial<Record<Capability, EngineKind>> = {}
    /** Guardado pela lista de pontos, que nunca muda depois de criada: some junto com ela. */
    private readonly known = new WeakMap<Point[], { grid: Grid; result: ReturnType<PathMeasure> }>()

    constructor(load: () => Promise<EngineCore> = loadWasmCore) {
        this.runtime = new EngineRuntime({
            classic: classicCore,
            load,
            preference: (capability) => enginePreferences()[capability],
            onOperation: (capability, kind, ms) => this.diagnostics.operation(capability, kind, ms),
            onCore: () => this.diagnostics.remeasure(),
            onFailure: this.usage.failure,
        })
        this.diagnostics = new Diagnostics(
            () => {
                const { grid, measurement } = this.work
                return grid && measurement && grid !== measurement ? "mixed" : (measurement ?? grid ?? "none")
            },
            () => this.runtime.memory(),
        )
    }
    /** Entrada na mesa. Devolve a saída. Nada é baixado aqui: o Rust só vem com a primeira medição ou pelo Diagnóstico. */
    enter() {
        const leave = this.diagnostics.enter()
        return () => {
            this.end(false)
            leave()
            this.runtime.dispose()
        }
    }
    readonly begin = (mode: MeasureMode) => {
        this.end(false)
        this.measuring = true
        this.work = {}
        this.runtime.begin()
        if (mode === "ruler" || mode === "path") this.usage.begin(this.runtime.kind("measurement"))
    }
    readonly end = (done: boolean) => {
        this.usage.end(done, this.work.measurement ?? this.runtime.kind("measurement"))
        this.measuring = false
        this.ruler = undefined
        this.runtime.end()
        this.diagnostics.rest()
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
        this.diagnostics.moved()
        this.work.grid = undefined
        return this.fit(args, false, (kind) => (this.work.grid = kind))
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
                this.work.measurement = core.kind
                return this.follow(core, grid, points)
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
        this.diagnostics.clear()
    }
}
