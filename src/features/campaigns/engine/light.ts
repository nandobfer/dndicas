import { EngineFailure, type EngineCore, type Lamp, type LightField, type LightRect, type LightTile, type LightTone, type Segment } from "@/features/vtt-engine/contracts"
import type { EngineRuntime } from "@/features/vtt-engine/runtime"
import { classicCore } from "./classic"
import type { LightWatch, LightUsage } from "./light-telemetry"
import type { CheckedUsage } from "./telemetry"

/** Intervalo mínimo entre dois recortes do Rust conferidos com o clássico, em ms. */
export const COMPARE_MS = 1000
/** Pontos por lado do trecho conferido. O recorte inteiro no clássico passaria do tempo do quadro. */
const SAMPLE = 64
/** Trecho do recorte a conferir: um diferente a cada vez, até passar por todos. */
function sampleOf([x, y, width, height]: LightRect, step: number, turn: number): LightRect {
    const side = SAMPLE * step,
        columns = Math.ceil(width / side),
        cell = turn % (columns * Math.ceil(height / side)),
        left = (cell % columns) * side,
        top = Math.floor(cell / columns) * side
    return [x + left, y + top, Math.min(side, width - left), Math.min(side, height - top)]
}
/** Os pontos de `part` dentro do recorte entregue são os da referência. */
function matches(tile: LightTile, [x, y]: LightRect, step: number, part: LightRect, reference: LightTile) {
    const left = (part[0] - x) / step,
        top = (part[1] - y) / step,
        line = reference.width * 4
    return reference.data.every((value, i) => value === tile.data[((top + Math.floor(i / line)) * tile.width + left) * 4 + (i % line)])
}

/** Luz de um mapa aberto pelo mestre. */
export interface LightScene {
    /** Troca as paredes que fazem sombra. */
    walls(segments: Segment[]): void
    tile(lamps: readonly Lamp[], tone: LightTone, rect: LightRect, step: number): LightTile
    /** Muda quando os recortes já entregues deixam de valer. */
    readonly era: number
    readonly watch?: LightWatch
    /** Nenhuma luz acesa: solta a memória da conta. A próxima luz a refaz. */
    rest(): void
    release(): void
}

/** Direto no TypeScript: na Preparação fora da mesa não há motor a escolher. */
export function classicLight(): LightScene {
    let field = classicCore.light.prepare([])
    return {
        era: 0,
        walls: (segments) => void (field = classicCore.light.prepare(segments)),
        tile: (...args) => field.master(...args),
        rest() {},
        release() {},
    }
}

/**
 * Luz do mestre pelo motor escolhido. A conta é síncrona, dentro do quadro que desenha os tokens: um worker entregaria a luz atrasada.
 * O Rust é pedido no primeiro recorte com luz, e até ele chegar vale o clássico.
 */
export class TableLight {
    private comparedAt = -Infinity
    private turn = 0

    constructor(
        private readonly runtime: EngineRuntime,
        private readonly usage: LightUsage,
        private readonly checks: CheckedUsage,
    ) {}

    open(): LightScene {
        let segments: Segment[] = [],
            era = 0
        const fields = new Map<EngineCore, { field: LightField; segments: Segment[] }>()
        const on = (core: EngineCore) => {
            let own = fields.get(core)
            // Paredes novas entram no lugar das anteriores, com os mesmos buffers de trabalho. Até lá, as anteriores ficam aqui para serem soltas.
            if (own?.segments !== segments) {
                // Depois de uma nova tentativa o núcleo é outro: o anterior não fica preso aqui.
                if (core !== classicCore)
                    for (const [old, { field }] of fields)
                        if (old !== classicCore && old !== core) {
                            fields.delete(old)
                            try {
                                field.release()
                            } catch {
                                // O núcleo anterior já parou.
                            }
                        }
                fields.set(core, (own = { field: core.light.prepare(segments), segments }))
            }
            return own.field
        }
        /** Solta paredes e recortes guardados no núcleo. */
        const drop = () => {
            try {
                fields.forEach(({ field }) => field.release())
            } catch {
                // Um núcleo que falhou não impede apagar a luz nem trocar de mapa.
            }
            fields.clear()
        }
        const watch = this.usage.watch()
        return {
            get era() {
                return era
            },
            watch,
            walls: (next) => void (segments = next),
            tile: (lamps, tone, rect, step) =>
                this.runtime.use("light", (core) => {
                    const began = performance.now(),
                        tile = on(core).master(lamps, tone, rect, step),
                        done = performance.now()
                    if (core.kind === "rust" && done - this.comparedAt >= COMPARE_MS) {
                        this.comparedAt = done
                        const part = sampleOf(rect, step, this.turn++),
                            classic = (area: LightRect) => matches(tile, rect, step, area, on(classicCore).master(lamps, tone, area, step)),
                            // A outra origem do trecho pode mudar o último arredondamento: só o recorte inteiro prova a divergência.
                            agreed = classic(part) || classic(rect)
                        this.checks.compared(agreed)
                        if (!agreed) {
                            // Os recortes anteriores vieram do mesmo motor: todos são refeitos no clássico.
                            era++
                            throw new EngineFailure("divergence")
                        }
                    }
                    watch.region(core.kind, done - began, tile.lamps, tile.walls)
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
