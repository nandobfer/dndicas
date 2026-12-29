import { EngineFailure, type ComposePlan, type EngineCore, type EngineKind } from "@/features/vtt-engine/contracts"
import type { EngineRuntime } from "@/features/vtt-engine/runtime"
import type { ComposeScene } from "../maps/composition"
import { classicCore } from "./classic"
import type { ComposeUsage } from "./compose-telemetry"
import { checking as check, type FrameProfiler } from "./frame-profiler"
import { COMPARE_MS } from "./light"
import type { CheckedUsage } from "./telemetry"

/** Um quadro concluído e válido. `ms`: o desenho. `waited`: do pedido ao fim, sem a conferência. `askedAt`: a hora do pedido. `moved`: a câmera andou. `full`: nada veio do quadro anterior. */
export type ComposedFrame = { kind: EngineKind; ms: number; waited: number; askedAt: number; moved: boolean; full: boolean }
/** Quem acompanha a fluidez da mesa. Uma falha dele nunca chega ao desenho. */
export type ComposeObserver = { scene(): void; frame(frame: ComposedFrame): void }

const agree = (a: ComposePlan, b: ComposePlan) =>
    a.full === b.full && a.dx === b.dx && a.dy === b.dy && a.rects.length === b.rects.length && a.rects.every((rect, i) => rect.every((n, j) => n === b.rects[i][j]))

/**
 * O que se aproveita do quadro anterior, pelo motor escolhido. No clássico a mesa é desenhada inteira, como sempre foi: é a referência
 * visual e o caminho de recuperação. O Rust só faz a conta das regiões; quem pinta é o Canvas.
 */
export class TableCompose {
    private comparedAt = -Infinity

    constructor(
        private readonly runtime: EngineRuntime,
        private readonly usage: ComposeUsage,
        private readonly checks: CheckedUsage,
        private readonly observer?: ComposeObserver,
        private readonly profiler?: FrameProfiler,
    ) {}
    private observe(run: (observer: ComposeObserver) => void) {
        try {
            if (this.observer) run(this.observer)
        } catch {
            // A mesa segue sem este sinal.
        }
    }

    readonly open = (): ComposeScene => {
        const leave = this.usage.enter()
        /** Tempo gasto na conferência com o clássico neste quadro. Não é custo da composição. */
        let checking = 0,
            moving = false
        this.observe((observer) => observer.scene())
        const holds = (planner: object) => this.runtime.kind("compose") === "rust" && this.runtime.current(planner as EngineCore)
        return {
            frame: this.profiler?.canvas(),
            ground: () => this.profiler?.ground(),
            begin: (moved) => {
                checking = 0
                moving = moved
                const core = this.runtime.use("compose", (core) => core, !moved)
                if (core.kind === "rust") return core
                // No clássico, desenhar tudo é o próprio trabalho dele.
                this.profiler?.ran("compose", "classic")
            },
            holds,
            plan: (before, now, dirty) =>
                this.runtime.use(
                    "compose",
                    (core) => {
                        this.profiler?.ran("compose", core.kind)
                        if (core.kind === "classic") return null
                        const plan = core.compose.plan(before, now, dirty),
                            at = performance.now()
                        if (at - this.comparedAt >= COMPARE_MS) {
                            this.comparedAt = at
                            const agreed = check(() => agree(plan, classicCore.compose.plan(before, now, dirty)))
                            checking += performance.now() - at
                            this.checks.compared(agreed)
                            if (!agreed) throw new EngineFailure("divergence")
                        }
                        return plan
                    },
                    true,
                ),
            done: (total, asked, surfaces, askedAt) => {
                const kind = this.runtime.kind("compose"),
                    ms = total - checking,
                    waited = asked - checking
                if (!this.usage.composed(kind, ms, waited, surfaces)) return
                this.observe((observer) => observer.frame({ kind, ms, waited, askedAt, moved: moving, full: surfaces.every(({ full }) => full) }))
            },
            interrupt: () => this.usage.interrupt(),
            close: leave,
        }
    }
}
