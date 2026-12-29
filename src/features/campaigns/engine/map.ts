import type { EngineKind, MapPlan, MapView } from "@/features/vtt-engine/contracts"
import { enginePreferences } from "@/features/vtt-engine/preferences"
import { EngineRuntime } from "@/features/vtt-engine/runtime"
import { loadWasmCore } from "@/features/vtt-engine/wasm-loader"
import { openMap, type MapFile, type OpenedMap } from "../maps/progressive-loader"
import { classicCore } from "./classic"
import { mapUsage, type MapOpening, type MapOrigin } from "./map-telemetry"

/** Em Automático, a partir de quantos pixels compensa abrir por etapas. Abaixo disso o original decodifica rápido e cabe na tela. */
export const LARGE_MAP = 2_000_000

const ignore = () => {}
/** O que cobre o mapa em vídeo é o próprio vídeo: a imagem de reserva não diz nada sobre a abertura. */
const unmeasured: MapOpening = { usable: ignore, refined: ignore, failed: ignore, recovered: ignore, buffers: ignore, end: ignore }

type Report = Parameters<typeof openMap>[1]["report"]

/** Abertura de mapas pelo motor escolhido. A escolha é lida ao abrir e vale até fechar; só o planejador pode voltar ao TypeScript no meio. */
export class MapEngine {
    constructor(
        private readonly runtime: EngineRuntime,
        /** Reserva o motor enquanto houver mapa aberto. */
        private readonly lease: () => () => void = () => () => {},
    ) {}

    /** Vídeo segue o fluxo próprio, com a imagem estática inteira por baixo. */
    private progressive({ width, height, video }: MapFile & { video: boolean }) {
        const preference = enginePreferences().map
        return !video && preference !== "classic" && (preference === "rust" || width * height >= LARGE_MAP)
    }
    open(file: MapFile & { video: boolean }, origin: MapOrigin, report: Report, invalidate: () => void): OpenedMap {
        const progressive = this.progressive(file),
            release = this.lease()
        let last: EngineKind | undefined
        const opening = file.video ? unmeasured : mapUsage.open(origin, () => (!progressive ? "direct" : (last ?? this.runtime.kind("map")) === "rust" ? "rust" : "typescript"))
        const plan = (view: MapView, previous: number | null): MapPlan => {
            const tried: EngineKind[] = []
            const answer = this.runtime.use("map", (core) => {
                tried.push(core.kind)
                return core.map.plan(view, previous)
            })
            if (tried.length > 1) opening.recovered()
            last = tried.at(-1)
            return answer
        }
        const { retry, destroy } = openMap(file, { progressive, plan, opening, report, invalidate })
        return {
            retry,
            destroy() {
                destroy()
                release()
            },
        }
    }
}

/** Fora da mesa (Preparação, Atlas): um motor só para mapas, solto quando o último mapa fecha. */
function standalone() {
    const runtime = new EngineRuntime({ classic: classicCore, load: loadWasmCore, preference: (capability) => enginePreferences()[capability] })
    let open = 0
    return new MapEngine(runtime, () => {
        open++
        return () => {
            if (!--open) runtime.dispose()
        }
    })
}
export const standaloneMaps = standalone()
