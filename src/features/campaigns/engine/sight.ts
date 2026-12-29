import { EngineFailure, type Lamp, type LightRect, type Segment, type SightField, type SightTile, type Watcher } from "@/features/vtt-engine/contracts"
import type { EngineRuntime } from "@/features/vtt-engine/runtime"
import { classicCore } from "./classic"
import { coreFields } from "./fields"
import { checking } from "./frame-profiler"
import { COMPARE_MS, sampleOf } from "./light"
import type { SightUsage, SightWatch } from "./sight-telemetry"
import type { CheckedUsage } from "./telemetry"

const CHANNELS = 5
/** Os pontos de `part` dentro do recorte entregue são os da referência, na visão e em cada canal de luz. */
function matches(tile: SightTile, [x, y]: LightRect, step: number, part: LightRect, reference: SightTile) {
    const first = ((part[1] - y) / step) * tile.width + (part[0] - x) / step
    return reference.mask.every((value, i) => {
        const at = first + Math.floor(i / reference.width) * tile.width + (i % reference.width)
        if (value !== tile.mask[at]) return false
        for (let k = 0; k < CHANNELS; k++) if (reference.channels[i * CHANNELS + k] !== tile.channels[at * CHANNELS + k]) return false
        return true
    })
}

/** Visão de uma perspectiva aberta. */
export interface SightScene {
    /** Troca as paredes que tapam a visão e a luz. */
    walls(segments: Segment[]): void
    area(watchers: readonly Watcher[], lamps: readonly Lamp[], rect: LightRect, step: number): SightTile
    /** Muda quando os recortes já entregues deixam de valer. */
    readonly era: number
    readonly watch?: SightWatch
    /** Solta o que dá para refazer; o próximo recorte prepara tudo de novo. */
    rest(): void
    release(): void
}

/** Direto no TypeScript: fora da mesa não há motor a escolher. */
export function classicSight(): SightScene {
    let segments: Segment[] = [],
        field: SightField | undefined
    const drop = () => void (field = undefined)
    return {
        era: 0,
        walls(next) {
            segments = next
            drop()
        },
        area: (...args) => (field ??= classicCore.sight.prepare(segments)).area(...args),
        rest: drop,
        release: drop,
    }
}

/**
 * Visão do jogador, e a de "Ver como", pelo motor escolhido. Como a luz do mestre, a conta é síncrona no quadro que desenha os tokens e
 * não fica presa a um gesto. Só acelera o desenho: quem decide o que cada pessoa pode receber é o servidor.
 */
export class TableSight {
    private comparedAt = -Infinity
    private turn = 0

    constructor(
        private readonly runtime: EngineRuntime,
        private readonly usage: SightUsage,
        private readonly checks: CheckedUsage,
    ) {}

    open(): SightScene {
        let era = 0,
            /** O Rust já entregou algum recorte ainda aproveitado. */
            painted = false
        const { walls, on, drop } = coreFields<SightField>((core, segments) => core.sight.prepare(segments)),
            watch = this.usage.watch()
        return {
            get era() {
                return era
            },
            watch,
            walls,
            area: (watchers, lamps, rect, step) =>
                this.runtime.use("sight", (core) => {
                    // Falha de qualquer tipo, até de outra perspectiva: os recortes anteriores vieram do mesmo motor, e todos são refeitos.
                    if (core.kind === "classic" && painted && this.runtime.snapshot().sight.phase === "failed") {
                        painted = false
                        era++
                    }
                    const began = performance.now(),
                        tile = on(core).area(watchers, lamps, rect, step),
                        done = performance.now()
                    if (core.kind === "rust" && done - this.comparedAt >= COMPARE_MS) {
                        this.comparedAt = done
                        const part = sampleOf(rect, step, this.turn++),
                            classic = (area: LightRect) => checking(() => matches(tile, rect, step, area, on(classicCore).area(watchers, lamps, area, step))),
                            // Como na luz do mestre: só o recorte inteiro prova a divergência.
                            agreed = classic(part) || classic(rect)
                        this.checks.compared(agreed)
                        watch.checked(performance.now() - done)
                        if (!agreed) throw new EngineFailure("divergence")
                    }
                    if (core.kind === "rust") painted = true
                    watch.area(core.kind, done - began)
                    return tile
                }),
            rest: drop,
            release() {
                watch.stop()
                drop()
            },
        }
    }
}
