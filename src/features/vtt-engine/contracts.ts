/** Contrato entre a mesa e os motores. Puro: sem React, sem navegador e sem regra de Campanhas. */
export const capabilities = ["grid", "measurement", "collision", "map", "light"] as const
/** `grid`: mundo ↔ grade, célula e encaixe. `measurement`: trechos e total de uma trajetória. `collision`: passagem de tokens entre paredes. `map`: regiões e níveis de um mapa grande. `light`: luz e sombra das fontes sobre o mapa. */
export type Capability = (typeof capabilities)[number]
/** As que ficam presas do começo ao fim de um gesto. O mapa segue a câmera, e a luz também muda com portas, ambiente e movimentos alheios. */
export const gestureCapabilities = ["grid", "measurement", "collision"] as const satisfies readonly Capability[]

/** Forma da interface com o binário. Sobe junto com `ABI` em `engine/crates/meridiano-wasm/src/lib.rs`. */
export const ENGINE_ABI = 1
/** Versão que a aplicação espera de cada capacidade. A posição em `capabilities` é o código dela no binário. */
export const capabilityVersions: Record<Capability, number> = { grid: 1, measurement: 1, collision: 1, map: 1, light: 1 }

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

export type Segment = { a: Point; b: Point }
/** Um token: elipse (`circle`) ou retângulo, com o tamanho em células. */
export type Body = { position: Point; rotation: number; circle: boolean; size: { width: number; height: number } }
/** Paredes de um andar, já indexadas. Não diz de que tipo são nem quais são portas. */
export interface Obstacles {
    /** Deixa o índice pronto e informa se precisou montá-lo. As consultas fazem isso sozinhas; à parte, dá para medir o custo. */
    settle(): boolean
    /** Quantos deslocamentos seguidos o grupo inteiro consegue fazer. `start`: deslocamento já conferido de onde o primeiro parte. */
    prefix(bodies: readonly Body[], path: readonly Point[], cell: number, start: Point): number
    /** A reta entre os dois pontos encosta numa parede. */
    crosses(a: Point, b: Point): boolean
    release(): void
}
export interface CollisionEngine {
    prepare(segments: Segment[]): Obstacles
}

/** Uma fonte acesa, em pixels do mapa. Trate como imutável: a preparação de cada uma é guardada pelo objeto. */
export type Lamp = {
    origin: Point
    /** Até onde ela alcança, e até onde é plena. */
    radius: number
    bright: number
    power: number
    /** Canais de 0 a 1. */
    color: readonly number[]
    /** Direção e abertura em graus. 360 é em volta toda. */
    direction: number
    angle: number
}
/** Claridade do mapa fora das luzes, com valores de 0 a 1. `base`: peso do ambiente na mistura. `floor`: mínimo de cada canal. */
export type LightTone = { base: number; level: number; floor: number; color: readonly number[] }
/** Recorte em pixels inteiros do mapa: `[x, y, largura, altura]`. */
export type LightRect = [number, number, number, number]
/** Fatores RGBA que multiplicam o mapa, um ponto a cada `step` pixels. `lamps` e `walls`: fontes que alcançam o recorte e paredes ao alcance delas. */
export type LightTile = { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number; lamps: number; walls: number }
/** Luz sobre um conjunto de paredes. A sombra é resolvida em cada fonte antes da soma. */
export interface LightField {
    /** Recorte para quem conduz a mesa, com o piso de legibilidade. */
    master(lamps: readonly Lamp[], tone: LightTone, rect: LightRect, step: number): LightTile
    /** Mistura das fontes, sem ambiente nem piso: cores ponderadas (3), soma dos pesos e maior potência de cada ponto. */
    channels(lamps: readonly Lamp[], rect: LightRect, step: number): Float32Array
    release(): void
}
export interface LightEngine {
    prepare(segments: Segment[]): LightField
}

/** `divergence`: respondeu diferente do clássico na conferência por amostra. */
export type FailureReason = "unsupported" | "network" | "timeout" | "artifact" | "version" | "capability" | "execution" | "result" | "divergence"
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
    readonly collision: CollisionEngine
    readonly map: MapPlanner
    readonly light: LightEngine
    /** Por que a capacidade não pode ser usada neste núcleo, ou `null` se pode. */
    problem(capability: Capability): FailureReason | null
    /** Bytes de memória linear reservados, ou `null` se não se aplica. */
    memory(): number | null
}
