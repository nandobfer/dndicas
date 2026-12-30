import { capabilities, type Capability } from "@/features/vtt-engine/contracts"
import { activities, stages, type Stage } from "./frame-context"
import { memorySources, type MemorySource } from "./frame-memory"
import { sceneSizes } from "./memory-telemetry"

/** O que pode sair da mesa para o Opex: só estes nomes, com estas dimensões e faixas. Conta também para a leitura no Diagnóstico. */
export const stageLabels: Record<Stage, string> = {
    plan: "Planejamento",
    map: "Mapa",
    grid: "Grade",
    light: "Iluminação e sombras",
    sight: "Visão",
    fog: "Névoa",
    drawings: "Desenhos e ferramentas",
    tokens: "Tokens",
    compose: "Composição final",
    checks: "Conferência com o clássico",
    other: "Outros custos observados",
}
const capabilityLabels: Record<Capability, string> = {
    grid: "Motor da grade",
    measurement: "Motor da régua",
    collision: "Motor da colisão",
    map: "Motor das regiões do mapa",
    movement: "Motor da movimentação",
    light: "Motor da iluminação",
    sight: "Motor da visão",
    fog: "Motor da névoa",
    compose: "Motor da composição",
}

/**
 * Motor que respondeu. `side`: só estes formam o par da comparação. `mixed`: os dois trabalharam. `recovery`: o Rust falhou e o clássico refez
 * a conta. `idle`: Rust escolhido, em um quadro refeito sem planejar. `none`: a etapa não usou motor.
 */
export const engineSides = [
    { id: "classic", label: "Clássico", side: true },
    { id: "rust", label: "Rust", side: true },
    { id: "mixed", label: "Misto", side: false },
    { id: "recovery", label: "Recuperação pelo Clássico", side: false },
    { id: "none", label: "Sem motor", side: false },
    { id: "idle", label: "Sem planejamento", side: false },
] as const
const engines = ["classic", "rust", "mixed", "recovery", "none", "idle"] as const satisfies readonly (typeof engineSides)[number]["id"][]
export const platforms = ["browser", "pwa", "desktop"] as const
export type Platform = (typeof platforms)[number]
export const dimensions = {
    engine: { label: "Motor", comparable: true, values: engines },
    gesture: { label: "Atividade", comparable: false, values: activities },
    complexity: { label: "Complexidade da cena", comparable: false, values: sceneSizes },
    quality: { label: "Qualidade", comparable: false, values: ["low", "medium", "high"] },
    platform: { label: "Plataforma", comparable: false, values: platforms },
} as const satisfies Record<string, { label: string; comparable: boolean; values: readonly string[] }>
export type Dimension = keyof typeof dimensions

const MIB = 1024 * 1024
/** Faixas fixas: séries com outros limites não se somam. 16,67, 33,33 e 100 ms são os cortes de fluidez do Diagnóstico. */
export const limits = {
    ms: [0.25, 0.5, 1, 2, 4, 6, 8, 10, 12, 16.67, 20, 25, 33.33, 50, 75, 100, 150, 250, 500, 1000],
    bytes: [1, 4, 16, 32, 64, 128, 192, 256, 384, 512, 768, 1024, 2048, 4096].map((size) => size * MIB),
} as const satisfies Record<string, readonly number[]>

export type Metric = { by: readonly Dimension[] } & ({ kind: "distribution"; unit: keyof typeof limits } | { kind: "total"; unit: "count" | "ms" | "bytes" } | { kind: "ratio"; unit: "ratio" })
const scene = ["gesture", "complexity", "quality", "platform"] as const,
    time = (...by: Dimension[]): Metric => ({ kind: "distribution", unit: "ms", by }),
    total = (unit: "count" | "ms" | "bytes", ...by: Dimension[]): Metric => ({ kind: "total", unit, by }),
    ratio = (...by: Dimension[]): Metric => ({ kind: "ratio", unit: "ratio", by })

export const FRAME = "campaigns.table.frame"
export const GROUND = "campaigns.table.ground"
export const NATIVE = "campaigns.table.native-plan"
export const MEMORY = "campaigns.table.memory"
export const COLLECTION = "campaigns.table.collection"
export const stageOperation = (stage: Stage) => `${FRAME}.${stage}`
export const engineOperation = (capability: Capability) => `campaigns.table.engine.${capability}`

export type Operation = { label: string; parent: string | null; metrics: Readonly<Record<string, Metric>> }
export const operations: ReadonlyMap<string, Operation> = new Map<string, Operation>([
    [
        FRAME,
        {
            label: "Quadro da mesa",
            parent: null,
            metrics: {
                draw: time(...scene),
                /** Sem a conferência: é o que se compara entre os motores. */
                work: time("engine", ...scene),
                wait: time(...scene),
                interval: time(...scene),
                pauses: total("count", ...scene),
                full_frames: ratio(...scene),
                reused_area: ratio(...scene),
            },
        },
    ],
    ...stages.map((stage): [string, Operation] => [
        stageOperation(stage),
        {
            label: stageLabels[stage],
            parent: FRAME,
            metrics: {
                duration: time("engine", ...scene),
                // A travessia não separa o gesto, para caber no limite de séries.
                wasm_calls: total("count", "complexity", "platform"),
                wasm_input: total("ms", "complexity", "platform"),
                wasm_run: total("ms", "complexity", "platform"),
                wasm_output: total("ms", "complexity", "platform"),
                wasm_sent: total("bytes", "complexity", "platform"),
                wasm_received: total("bytes", "complexity", "platform"),
            },
        },
    ]),
    [GROUND, { label: "Fundo em vídeo", parent: null, metrics: { draw: time("platform") } }],
    ...capabilities.map((capability): [string, Operation] => [
        engineOperation(capability),
        {
            label: capabilityLabels[capability],
            parent: null,
            metrics: {
                /** Só o que roda fora do quadro. */
                duration: time("engine", "platform"),
                failures: total("count", "platform"),
                fallbacks: total("count", "platform"),
                compared: total("count", "platform"),
                diverged: total("count", "platform"),
            },
        },
    ]),
    [
        NATIVE,
        {
            label: "Plano antecipado do aplicativo",
            parent: null,
            metrics: {
                compute: time("platform"),
                round_trip: time("platform"),
                ...Object.fromEntries((["used", "late", "compared", "different", "failed"] as const).map((outcome) => [outcome, total("count", "platform")])),
            },
        },
    ],
    [MEMORY, { label: "Memória da mesa", parent: null, metrics: Object.fromEntries(memorySources.map((source: MemorySource) => [source, { kind: "distribution", unit: "bytes", by: ["platform"] } satisfies Metric])) }],
    [COLLECTION, { label: "Medição da mesa", parent: null, metrics: { overhead: time("platform"), dropped_frames: total("count", "platform"), lost: total("count", "platform") } }],
])
