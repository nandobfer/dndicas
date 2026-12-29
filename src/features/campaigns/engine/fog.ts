import { EngineFailure, type EngineCore } from "@/features/vtt-engine/contracts"
import type { EngineRuntime } from "@/features/vtt-engine/runtime"
import { classicCore } from "./classic"
import { checking, mark } from "./frame-profiler"
import type { FogUsage } from "./fog-telemetry"
import { COMPARE_MS } from "./light"
import type { CheckedUsage } from "./telemetry"

/** Névoa de uma camada de lembranças aberta. */
export interface FogScene {
    /** Lembrança de um bloco, em RGBA. `refining`: o bloco já existia e o mapa original chegou. */
    darken(pixels: Uint8ClampedArray, mask: Uint8ClampedArray, refining: boolean): Uint8ClampedArray
    /** Identifica quem respondeu por último: guarde junto do bloco e confira com `holds`. */
    readonly origin: number
    /** O bloco ainda vale: não veio de um núcleo que falhou depois. */
    holds(origin: number): boolean
    release(): void
}
/** O clássico não falha por divergência: o que ele compôs vale sempre. */
const CLASSIC = -1

/**
 * Aparência do que é lembrado, pelo motor escolhido. Só pinta: quais pontos podem ser lembrados é o servidor que decide. A conta acontece
 * quando um bloco chega ou é refeito, nunca por câmera, vídeo ou repintura.
 */
export class TableFog {
    private comparedAt = -Infinity
    /** Falhas do Rust até aqui. O que ele compôs antes de cada uma deixa de valer, em todas as camadas. */
    private failures = 0

    constructor(
        private readonly runtime: EngineRuntime,
        private readonly usage: FogUsage,
        private readonly checks: CheckedUsage,
    ) {}

    open(): FogScene {
        let origin = CLASSIC
        const used = new Set<EngineCore>()
        const free = (core: EngineCore) => {
            used.delete(core)
            try {
                core.fog.release()
            } catch {
                // O núcleo que falhou é solto inteiro pelo runtime.
            }
        }
        // Depois de uma nova tentativa o núcleo é outro: o anterior não fica preso à camada aberta, nem espera o gesto que ainda o usa.
        const leave = this.runtime.subscribe(() => {
            for (const core of [...used]) if (!this.runtime.current(core)) free(core)
        })
        return {
            get origin() {
                return origin
            },
            holds: (origin) => origin === CLASSIC || origin === this.failures,
            darken: (pixels, mask, refining) =>
                this.runtime.use("fog", (core) => {
                    mark("exploration")
                    const began = performance.now()
                    if (core.kind === "classic") {
                        const out = core.fog.darken(pixels, mask)
                        origin = CLASSIC
                        this.usage.composed("classic", performance.now() - began, refining)
                        return out
                    }
                    try {
                        used.add(core)
                        const out = core.fog.darken(pixels, mask),
                            done = performance.now()
                        if (done - this.comparedAt >= COMPARE_MS) {
                            this.comparedAt = done
                            const agreed = checking(() => {
                                const reference = classicCore.fog.darken(pixels, mask)
                                return out.length === reference.length && out.every((value, i) => value === reference[i])
                            })
                            this.checks.compared(agreed)
                            if (!agreed) throw new EngineFailure("divergence")
                        }
                        origin = this.failures
                        this.usage.composed("rust", done - began, refining)
                        return out
                    } catch (error) {
                        this.failures++
                        this.usage.lost()
                        throw error
                    }
                }),
            release() {
                leave()
                for (const core of [...used]) free(core)
            },
        }
    }
}
