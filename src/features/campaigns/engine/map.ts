import type { EngineCore, EngineKind, MapPlan, MapView, Preference } from "@/features/vtt-engine/contracts"
import { enginePreferences } from "@/features/vtt-engine/preferences"
import { EngineRuntime } from "@/features/vtt-engine/runtime"
import { loadWasmCore } from "@/features/vtt-engine/wasm-loader"
import { openMap, type MapFile, type OpenedMap } from "../maps/progressive-loader"
import { classicCore } from "./classic"
import { mapUsage, type MapMode, type MapOpening, type MapOrigin } from "./map-telemetry"
import { sizeOf } from "./memory-telemetry"
import { RegionStore } from "../maps/region-store"
import { Rank, TableResources, type Track } from "./resources"

/** Em Automático, a partir de quantos pixels compensa abrir por etapas. Abaixo disso o original decodifica rápido e cabe na tela. */
export const LARGE_MAP = 2_000_000

const ignore = () => {}
/** O que cobre o mapa em vídeo é o próprio vídeo: a imagem de reserva não diz nada sobre a abertura. */
const unmeasured: MapOpening = { usable: ignore, refined: ignore, failed: ignore, interrupted: ignore, resumed: ignore, recovered: ignore, buffers: ignore, end: ignore }

type Report = Parameters<typeof openMap>[1]["report"]

/** Abertura de mapas pelo motor escolhido. A escolha é lida ao abrir e vale até fechar; só o planejador pode voltar ao TypeScript no meio. */
export class MapEngine {
    /** Memória de tudo o que abre por aqui: um só orçamento para a mesa e a Preparação sobre ela. */
    readonly resources = new TableResources(undefined, () => this.mode())
    private readonly store = new RegionStore(this.resources)
    /** Caminho que atendeu o último mapa da mesa. */
    private mode: () => MapMode = () => "direct"

    constructor(
        private readonly runtime: EngineRuntime,
        /** Reserva o motor enquanto houver mapa aberto. */
        private readonly lease: () => () => void = () => () => {},
    ) {}

    /** Vídeo segue o fluxo próprio, com a imagem estática inteira por baixo. */
    private progressive({ width, height, video }: MapFile & { video: boolean }, preference: Preference) {
        return !video && preference !== "classic" && (preference === "rust" || width * height >= LARGE_MAP)
    }
    /**
     * `retain` identifica a cena para a volta rápida; sem ele, nada fica guardado ao fechar. `shown` diz se o mapa está na tela: escondido,
     * ele cede memória primeiro. `empty` solta os Canvas de um mapa sem área na tela, como o de uma janela minimizada, e diz se conseguiu:
     * só aí a imagem decodificada também sai, ou a leitura dela é cancelada. Quem abre chama `wake` quando a área volta.
     */
    open(
        file: MapFile & { video: boolean; retain?: string },
        origin: MapOrigin,
        report: Report,
        invalidate: () => void,
        shown: () => boolean = () => true,
        empty: () => boolean = () => false,
    ): OpenedMap & { track: Track } {
        const preference = enginePreferences().map,
            progressive = this.progressive(file, preference),
            release = this.lease()
        const engine = () => this.runtime.kind("map", preference)
        let last: EngineKind | undefined
        const mode = () => (!progressive ? "direct" : (last ?? engine()) === "rust" ? "rust" : "typescript")
        const opening = file.video ? unmeasured : mapUsage.open(origin, mode)
        if (origin === "table") {
            this.mode = mode
            this.resources.usage.opened()
        }
        const { resources } = this,
            scope = resources.scope(origin === "table" ? Rank.seen : Rank.preparation, sizeOf(file.width * file.height)),
            retain = file.retain ? { store: this.store, key: file.retain } : undefined
        const plan = (view: MapView, previous: number | null): MapPlan => {
            const tried: EngineKind[] = []
            const run = (core: EngineCore) => {
                tried.push((last = core.kind))
                return core.map.plan(view, previous)
            }
            const answer = this.runtime.use("map", run, false, preference)
            if (tried.length > 1) opening.recovered()
            return answer
        }
        // O Rust ficou pronto com a câmera parada: sem um quadro novo, a abertura terminaria no planejador anterior.
        const unsubscribe = this.runtime.subscribe(() => last && last !== engine() && invalidate())
        // Com mais ou menos memória, o que se prepara em volta da tela muda.
        const unwatch = resources.budget.subscribe(invalidate)
        const { retry, rest, wake, destroy } = openMap(file, { progressive, plan, engine, opening, report, invalidate, scope, retain })
        scope.relief.add(() => shown() || rest(empty()))
        let closed = false
        return {
            retry,
            rest,
            wake,
            track: scope.track,
            destroy() {
                if (closed) return
                closed = true
                unsubscribe()
                unwatch()
                destroy()
                scope.close()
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
