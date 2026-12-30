/** Contrato entre a mesa e os motores. Puro: sem React, sem navegador e sem regra de Campanhas. */
export const capabilities = ["grid", "measurement", "collision", "map", "movement", "light", "sight", "fog", "compose"] as const
/** `grid`: mundo ↔ grade, célula e encaixe. `measurement`: trechos e total de uma trajetória. `collision`: passagem de tokens entre paredes. `map`: regiões e níveis de um mapa grande. `movement`: posições de quem é arrastado, aqui ou por outra pessoa. `light`: luz e sombra das fontes sobre o mapa do mestre. `sight`: o que os observadores de um jogador alcançam, com a luz que chega ali. `fog`: máscaras do que já foi explorado e a aparência do que é lembrado. `compose`: o que se aproveita do quadro anterior ao desenhar a mesa. */
export type Capability = (typeof capabilities)[number]
/** As que ficam presas do começo ao fim de um gesto. O mapa segue a câmera, e a luz e a visão também mudam com portas, ambiente e movimentos alheios. */
export const gestureCapabilities = ["grid", "measurement", "collision", "movement"] as const satisfies readonly Capability[]

/** Forma da interface com o binário. Sobe junto com `ABI` em `engine/crates/meridiano-wasm/src/lib.rs`. */
export const ENGINE_ABI = 1
/** Versão que a aplicação espera de cada capacidade. A posição em `capabilities` é o código dela no binário. */
export const capabilityVersions: Record<Capability, number> = { grid: 1, measurement: 1, collision: 1, map: 1, movement: 1, light: 1, sight: 1, fog: 1, compose: 1 }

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

/** Quem enxerga, em pixels do mapa. Imutável como `Lamp`. `dark`: até onde vê sem luz, dentro do mesmo alcance e do mesmo cone. */
export type Watcher = Pick<Lamp, "origin" | "radius" | "direction" | "angle"> & { dark: number }
/** O que um ponto é para os observadores, antes de saber se há luz nele. */
export const HIDDEN = 0,
    SEEN = 1,
    DARK = 2
/** `mask`: um número por ponto. `channels`: a mistura das luzes, como em `LightField.channels`, zerada no que está oculto. `sources`: observadores e luzes que alcançam o recorte. */
export type SightTile = { mask: Uint8Array<ArrayBuffer>; channels: Float32Array<ArrayBuffer>; width: number; height: number; sources: number; walls: number }
/** Visão sobre um conjunto de paredes: a união dos observadores, sem saber de quem são nem quem pode ver o quê. */
export interface SightField {
    area(watchers: readonly Watcher[], lamps: readonly Lamp[], rect: LightRect, step: number): SightTile
    release(): void
}
export interface SightEngine {
    prepare(segments: Segment[]): SightField
}

/** Lado de um fragmento da exploração, em pixels do mapa, e os bytes dele: um bit por pixel, com o passo inteiro também na borda. */
export const FOG_SIDE = 256
export const FOG_BYTES = (FOG_SIDE * FOG_SIDE) / 8
/** Área pintada pelo mestre. Com `radius` zero, o interior de um polígono; senão, o traço de um pincel redondo. */
export type FogOutline = { points: readonly Point[]; radius: number }
/** Conta sobre máscaras. Não guarda nada entre uma operação e outra, não altera as entradas e não sabe de quem é a exploração. */
export interface FogEngine {
    /** Fragmento com os pontos vistos de um recorte: um número por ponto, zero é oculto. */
    discover(seen: Uint8Array, width: number, height: number): Uint8Array
    /** Soma `delta` ao fragmento, ou o tira dele. `changed`: algum ponto mudou. */
    merge(tile: Uint8Array, delta: Uint8Array, remove: boolean): { tile: Uint8Array; changed: boolean }
    /** Fragmentos atingidos num mapa deste tamanho, por `x:y` do canto deles. */
    shape(outline: FogOutline, width: number, height: number): Map<string, Uint8Array>
    /** RGBA com os pontos do fragmento no alfa. */
    alpha(tile: Uint8Array, width: number, height: number): Uint8ClampedArray
    /** Lembrança em RGBA: o mapa escurecido onde o alfa de `mask` é opaco, e transparente no resto. */
    darken(pixels: Uint8ClampedArray, mask: Uint8ClampedArray): Uint8ClampedArray
    /** Solta o espaço de trabalho. A próxima operação o pede de novo. */
    release(): void
}

/** Uma superfície da mesa: pixels do Canvas, câmera em pixels de CSS e pixels do Canvas por pixel de CSS. */
export type ComposeView = Point & { width: number; height: number; zoom: number; density: number }
/** `[x, y, largura, altura]` em pixels do Canvas. */
export type ComposeRect = readonly [number, number, number, number]
/** Regiões alteradas por plano, e o máximo de retângulos que sai dele. Os mesmos de `meridiano-core/src/compose.rs`. */
export const MAX_COMPOSE_DIRTY = 128
export const MAX_COMPOSE_RECTS = 64
/**
 * O quadro anterior anda `dx`, `dy` e só `rects` são refeitos: eles não se sobrepõem e cobrem tudo o que não pode ser aproveitado. Com
 * `full`, nada é aproveitado e há um só retângulo, o Canvas inteiro.
 */
export type ComposePlan = { full: boolean; dx: number; dy: number; rects: ComposeRect[] }
export interface ComposeEngine {
    /** `before`: vista do último quadro concluído, se houver. `dirty`: o que mudou, já na posição atual. Lança com entrada inválida. */
    plan(before: ComposeView | null, now: ComposeView, dirty: readonly ComposeRect[]): ComposePlan
}

/** Um token em cena. `key` é um número só deste aparelho; `group` zero é sem grupo; `size` em células. */
export type Mover = { key: number; group: number; position: Point; size: { width: number; height: number } }
/** De onde um token parte no gesto, com o tamanho que ele mostra. Pode ainda não estar confirmado, e nunca altera a cena. */
export type Origin = Omit<Mover, "group">
/**
 * Só o que mudou no quadro oficial. `revision` é a dele, e `lot` ordena os lotes da mesma revisão: a perspectiva muda sem revisão nova.
 * `replace` troca a cena inteira.
 */
export type MoverBatch = { revision: number; lot: number; replace: boolean; upserts: readonly Mover[]; removed: readonly number[] }
export type Glide = { from: Point; to: Point }
/** Cena em memória. Só guarda posições: não sabe quem pode mover, nem o que cada pessoa vê. */
export interface MovementSpace {
    /** Aplica o lote inteiro ou lança. `false`: repetido ou mais antigo, e nada mudou. Encerra o que `grab` pegou. */
    apply(batch: MoverBatch): boolean
    /**
     * Pega os condutores, cada um na origem dele no gesto, e os demais membros dos grupos: os de `pending` partem de lá, e os outros, da
     * posição confirmada. Devolve as chaves de quem anda junto.
     */
    grab(leaders: readonly Origin[], pending?: readonly Origin[]): number[]
    /** Posições de quem foi pego, na ordem de `grab`, com o mesmo deslocamento desde a origem. */
    carry(delta: Point): Point[]
    /** Onde o primeiro condutor encaixa se for solto em `p`. */
    land(grid: GridParams, p: Point): Point
    /** Quadro recebido em `at` de um arraste alheio. */
    follow(track: number, at: number, glides: readonly Glide[]): void
    unfollow(track: number): void
    /** Todos os arrastes alheios no mesmo instante, pela ordem crescente das faixas. `span`: tempo para alcançar o destino. */
    sample(now: number, span: number): Point[]
    clear(): void
}
export interface MovementEngine {
    /** Uma cena vazia. O núcleo guarda uma por vez: abrir outra solta a anterior. */
    open(): MovementSpace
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
    readonly movement: MovementEngine
    readonly light: LightEngine
    readonly sight: SightEngine
    readonly fog: FogEngine
    readonly compose: ComposeEngine
    /** Por que a capacidade não pode ser usada neste núcleo, ou `null` se pode. */
    problem(capability: Capability): FailureReason | null
    /** Bytes de memória linear reservados, ou `null` se não se aplica. */
    memory(): number | null
}
