import type { JournalMentionDto } from "../journal/types"
import type { Hold } from "../reconcile/constants"
import type { StructureFailure } from "../structure/constants"
import type { CostDto } from "../structure/dto"
import type { CoherenceRunState, CoherenceStage } from "./constants"
import type { PlaceLocation } from "./places"
import type { Finding, Hypothesis, SimulationResult } from "./types"

/** O que as telas de coerência e simulação recebem (DND-143). Só o mestre lê. Módulo puro. */
export type FindingDto = Finding & {
    /** Apareceu desde a verificação anterior. */
    fresh: boolean
    /** Quando o mestre o conferiu pela última vez. Nulo: apareceu depois da última verificação. */
    checkedAt: number | null
    ignored: { reason: string; at: number } | null
    /** Foi ignorado, mas o que o justificava mudou: o motivo de antes, para reler. */
    reopened: string | null
    /** Revisão da decisão; 0 sem decisão. */
    revision: number
    /** Já está nos Ajustes, esperando uma decisão. */
    forwarded: boolean
}
export interface CoherenceRunDto {
    state: CoherenceRunState
    revision: number
    failure: StructureFailure | null
    progress: { stage: CoherenceStage; done: number; total: number } | null
    /** A rodada é sobre a hipótese aberta. */
    simulation: boolean
    finishedAt: number | null
    /** Cenas, NPCs e missões que a IA ainda não leu ou que mudaram. Cada uma é um pedido pago. */
    unread: number
    available: boolean
    cost: CostDto
}
interface Shared {
    campaignId: string
    canEdit: boolean
    /** Destino de cada trecho citado, por `placeKey`. */
    places: Record<string, PlaceLocation>
    targets: Record<string, { title: string; where: string; hold: Hold | null }>
    entries: JournalMentionDto[]
    run: CoherenceRunDto
}
export interface CoherenceDto extends Shared {
    findings: FindingDto[]
    /** A última verificação inteira que o mestre pediu. */
    checked: { at: number } | null
    /** O que ele já viu e não aparece mais. `confirmed`: ele conferiu depois da correção. */
    solved: { key: string; title: string; confirmed: boolean }[]
}
export interface SimulationIdeaDto {
    group: "consequence" | "path"
    title: string
    text: string
    quote: string
}
export interface SimulationOptions {
    beings: { id: string; name: string; status: "alive" | "dead" | "missing" }[]
    items: { id: string; name: string; holderId: string | null }[]
    holders: { id: string; name: string }[]
    scenes: { id: string; title: string; place: string }[]
    forks: { id: string; title: string; to: { id: string; title: string }[] }[]
    bonds: { entryId: string; relation: string; text: string }[]
}
export interface SimulationDto extends Shared {
    options: SimulationOptions
    /** Revisão da hipótese; 0 sem nenhuma. */
    revision: number
    current: {
        hypothesis: Hypothesis
        context: string
        /** Nulo quando a hipótese não vale mais para o que existe hoje. */
        result: SimulationResult | null
        problem: string | null
        ideas: SimulationIdeaDto[] | null
        /** Os impactos mudaram depois da análise. */
        aged: boolean
    } | null
}
