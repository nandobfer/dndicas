import { EngineFailure, failureReason, type EngineCore, type FogOutline, type LightRect, type SightField } from "@/features/vtt-engine/contracts"
import { loadServerCore } from "@/features/vtt-engine/server/wasm-loader"
import { loggerFor } from "@/lib/logger"
import { classicFog } from "../../engine/classic-fog"
import { dim, rasterVisibility } from "../../vision/raster"
import type { Perspective } from "../vision-projection"

/** O que a exploração lê de uma perspectiva. Sem `geometry`, só o clássico responde. */
export type Observed = Pick<Perspective, "observers" | "lights" | "base" | "tone"> & Partial<Pick<Perspective, "geometry">>
/** Espera, em ms, antes de tentar carregar de novo o binário que faltou. */
const RELOAD_AFTER = 60_000

const sameBytes = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.prototype.every.call(a, (value, i) => value === b[i])
const sameTiles = (a: Map<string, Uint8Array>, b: Map<string, Uint8Array>) =>
    a.size === b.size && [...a].every(([key, tile]) => sameBytes(tile, b.get(key) ?? []))

/**
 * Contas oficiais da exploração, as que vão para o banco. Uma descoberta errada ficaria no histórico para sempre, então toda resposta do
 * Rust é conferida por inteiro com o clássico, e vale sempre a do clássico. Quem falha ou diverge sai de uso até o processo reiniciar.
 *
 * Cada conta é síncrona e copia o resultado: duas transações ao mesmo tempo dividem o núcleo sem ver os dados uma da outra.
 */
export class OfficialFog {
    private core?: EngineCore
    private loading = false
    private retired = false
    private triedAt = -Infinity

    constructor(private readonly load: () => Promise<EngineCore> = loadServerCore) {}

    /** Ninguém espera por isto: a transação em curso segue no clássico. */
    private wake() {
        if (this.core || this.loading || this.retired || performance.now() - this.triedAt < RELOAD_AFTER) return
        this.loading = true
        this.triedAt = performance.now()
        void this.load()
            .then(
                (core) => {
                    const problem = core.problem("fog") ?? core.problem("sight")
                    if (problem) this.retire(problem)
                    else this.core = core
                },
                (error) => this.warn(failureReason(error)),
            )
            .finally(() => (this.loading = false))
    }
    private retire(reason: string) {
        this.retired = true
        this.core = undefined
        this.warn(reason)
    }
    private warn(reason: string) {
        loggerFor({ module: "campaign-exploration" }).warn({ reason }, "campaign.exploration.classic")
    }
    private confirm<T>(official: T, run: (core: EngineCore) => T, same: (a: T, b: T) => boolean) {
        this.wake()
        if (this.core) {
            try {
                if (!same(run(this.core), official)) throw new EngineFailure("divergence")
            } catch (error) {
                this.retire(failureReason(error))
            }
        }
        return official
    }
    /** Fragmentos de uma perspectiva, com as paredes preparadas uma vez só. */
    perspective(view: Observed) {
        let scene: ReturnType<Perspective["geometry"]> | undefined, field: SightField | undefined
        return {
            tile: (rect: LightRect) => {
                const [, , width, height] = rect,
                    classic = () => classicFog.discover(rasterVisibility(view, rect).mask, width, height)
                if (!view.geometry) return classic()
                return this.confirm(
                    classic(),
                    (core) => {
                        const { segments, watchers, lamps } = (scene ??= view.geometry!())
                        field ??= core.sight.prepare(segments)
                        const { mask, channels } = field.area(watchers, lamps, rect, 1)
                        dim(mask, channels, view.base)
                        return core.fog.discover(mask, width, height)
                    },
                    sameBytes,
                )
            },
            close: () => {
                try {
                    field?.release()
                } catch {
                    // A resposta já foi conferida; o núcleo refaz a cena na próxima.
                }
            },
        }
    }
    shape(outline: FogOutline, width: number, height: number) {
        return this.confirm(classicFog.shape(outline, width, height), (core) => core.fog.shape(outline, width, height), sameTiles)
    }
    merge(tile: Uint8Array, delta: Uint8Array, remove = false) {
        return this.confirm(
            classicFog.merge(tile, delta, remove),
            (core) => core.fog.merge(tile, delta, remove),
            (a, b) => a.changed === b.changed && sameBytes(a.tile, b.tile),
        )
    }
    alpha(tile: Uint8Array, width: number, height: number) {
        return this.confirm(classicFog.alpha(tile, width, height), (core) => core.fog.alpha(tile, width, height), sameBytes)
    }
}
export const officialFog = new OfficialFog()
