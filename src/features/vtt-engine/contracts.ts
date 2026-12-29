/** Contrato entre a mesa e os motores. Puro: sem React, sem navegador e sem regra de Campanhas. */
export const capabilities = ["grid", "measurement", "map"] as const
/** `grid`: mundo ↔ grade, célula e encaixe. `measurement`: trechos e total de uma trajetória. `map`: regiões e níveis de um mapa grande. */
export type Capability = (typeof capabilities)[number]
/** As que ficam presas do começo ao fim de um gesto. O mapa segue a câmera, e não o gesto. */
export const gestureCapabilities = ["grid", "measurement"] as const satisfies readonly Capability[]

/** Forma da interface com o binário. Sobe junto com `ABI` em `engine/crates/meridiano-wasm/src/lib.rs`. */
export const ENGINE_ABI = 1
/** Versão que a aplicação espera de cada capacidade. A posição em `capabilities` é o código dela no binário. */
export const capabilityVersions: Record<Capability, number> = { grid: 1, measurement: 1, map: 1 }

export type EngineKind = "classic" | "rust"
export const preferences = ["auto", "classic", "rust"] as const
export type Preference = (typeof preferences)[number]

export type Point = { x: number; y: number }
export type GridParams = Point & { size: number; rotation: number }
export type ScaleParams = GridParams & { enabled: boolean; distance: number; diagonal: "simple" | "alternating" | "euclidean" }
export type SnapMode = "center" | "edges"
export type Reach = { segment: number; total: number }

export interface GridEngine {
    toWorld(grid: GridParams, p: Point): Point
    toGrid(grid: GridParams, p: Point): Point
    cell(grid: GridParams, p: Point): Point
    /** `zoom` só muda a tolerância do cruzamento, que é medida na tela. */
    snap(grid: GridParams, p: Point, mode: SnapMode, zoom: number): Point
}
/** Trajetória em curso: mover a ponta recalcula só o último trecho. */
export interface Trail {
    push(p: Point): Reach
    pop(): void
    reach(tip: Point): Reach
}
export interface MeasurementEngine {
    path(scale: ScaleParams, points: readonly Point[]): { segments: number[]; total: number }
    trail(scale: ScaleParams): Trail
}

/** Lado de um bloco, em pixels guardados, e teto de regiões por plano. Os mesmos de `meridiano-core/src/map.rs`. */
export const MAP_BLOCK = 512
export const MAX_MAP_REGIONS = 256
/** Mapa em pixels orientados, câmera em pixels de CSS e densidade do Canvas. A densidade só escolhe o nível: não move coordenada. */
export type MapView = { width: number; height: number; x: number; y: number; zoom: number; viewWidth: number; viewHeight: number; density: number }
/** Recorte em pixels do mapa. */
export type MapRegion = { col: number; row: number; x: number; y: number; width: number; height: number }
/** As `visible` primeiras regiões estão na tela, do centro para fora; as demais são a volta delas. */
export type MapPlan = { level: number; visible: number; regions: MapRegion[] }
export interface MapPlanner {
    /** `previous`: nível em uso, para não alternar na fronteira entre dois. Lança `EngineFailure` com entrada inválida. */
    plan(view: MapView, previous: number | null): MapPlan
}

export type FailureReason = "unsupported" | "network" | "timeout" | "artifact" | "version" | "capability" | "execution" | "result"
export class EngineFailure extends Error {
    constructor(
        readonly reason: FailureReason,
        options?: ErrorOptions,
    ) {
        super(`Motor indisponível: ${reason}`, options)
        this.name = "EngineFailure"
    }
}
export const failureReason = (error: unknown): FailureReason => (error instanceof EngineFailure ? error.reason : "execution")

export interface EngineCore {
    readonly kind: EngineKind
    /** Versão do núcleo. O clássico acompanha a aplicação e não tem uma própria. */
    readonly version: string | null
    readonly grid: GridEngine
    readonly measurement: MeasurementEngine
    readonly map: MapPlanner
    /** Por que a capacidade não pode ser usada neste núcleo, ou `null` se pode. */
    problem(capability: Capability): FailureReason | null
    /** Bytes de memória linear reservados, ou `null` se não se aplica. */
    memory(): number | null
}
