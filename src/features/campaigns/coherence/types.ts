import type { StoryCalendar } from "../arcs/calendar"
import type { StoryInput } from "../arcs/types"
import type { DivergenceInput } from "../divergence/types"
import type { Difficulty, Rating } from "../encounters/constants"
import type { JournalEntryKind, JournalEntryStatus } from "../journal/constants"
import type { QuestScope } from "../journal/details"
import type { KnowledgeKind, KnowledgeShown, KnowledgeStance, KnowledgeTruth } from "../journal/knowledge"
import type { JournalRelation } from "../journal/relations"
import type { Board, Target } from "../reconcile/types"
import type { CoherenceKind, ImpactGroup, Nature, Severity } from "./constants"

/** Contratos da verificação e da simulação (DND-143). Módulo puro. */

/** Um registro do diário como o mestre o escreveu. */
export interface Entry {
    id: string
    kind: JournalEntryKind
    title: string
    status: JournalEntryStatus | null
    aliases: readonly { name: string; secret: boolean }[]
    relations: readonly JournalRelation[]
    /** Com quem está, nos itens. */
    holder: string | null
    /** Só das missões. */
    steps: readonly { text: string; done: boolean }[]
    motivation: string
    roleplay: string
    bond: string
    body: string
    /** Nenhum jogador lê. */
    masterOnly: boolean
    /** Só das missões. */
    scope: QuestScope | null
    /** Onde fica, no diário. */
    location: string | null
    /** Personagem de jogador a que o registro se refere. */
    characterId: string | null
}
export interface Knowledge {
    id: string
    entryId: string
    kind: KnowledgeKind
    text: string
    shown: KnowledgeShown
    truth: KnowledgeTruth
    /** Apelido ou registro que esta informação revela. */
    reveals: { alias?: string; entryId?: string } | null
    npcs: readonly { entryId: string; stance: KnowledgeStance; note: string }[]
    /** Alguém da mesa já recebeu; `party`, o grupo inteiro. */
    released: boolean
    party: boolean
}
/** Um item do diário que o mestre já entregou, e com quem ficou. */
export interface Delivery {
    blockId: string
    entryId: string
    title: string
    holders: readonly { characterId: string; name: string }[]
}
export interface Journey {
    id: string
    name: string
    stops: readonly { entryId: string; title: string }[]
}
/** Um encontro já medido. */
export interface EncounterRead {
    blockId: string
    /** O mestre abriu o plano do encontro e escolheu a dificuldade. */
    declared: boolean
    target: Difficulty
    /** Nulo: falta gente ou nível para dizer. */
    rating: Rating | null
    /** Há criaturas sem nível de desafio: o valor real é este ou mais. */
    partial: boolean
    gaps: readonly string[]
    started: boolean
}

/** Tudo o que a verificação lê. A simulação troca pedaços de uma cópia disto. */
export interface CoherenceBase {
    board: Board
    targets: ReadonlyMap<string, Target>
    entries: ReadonlyMap<string, Entry>
    knowledge: readonly Knowledge[]
    deliveries: readonly Delivery[]
    journeys: readonly Journey[]
    /** O lugar do atlas que contém cada local. */
    regions: ReadonlyMap<string, string>
    encounters: readonly EncounterRead[]
    story: StoryInput
    calendar: StoryCalendar | null
    divergence: DivergenceInput
    /** O que a IA leu e ainda vale. */
    readings: readonly Reading[]
}

/** Onde o mestre abre o trecho. */
export const PLACE_KINDS = ["target", "entry", "knowledge", "span", "date", "clock", "journey", "encounter", "node"] as const
export type PlaceKind = (typeof PLACE_KINDS)[number]
export interface Place {
    kind: PlaceKind
    id: string
}
export interface Evidence extends Place {
    label: string
    text: string
}
export type Certainty = "sure" | "likely" | "possible"

export interface Finding {
    /** Estável entre verificações: tipo e quem está envolvido. */
    key: string
    kind: CoherenceKind
    nature: Nature
    severity: Severity
    /** A IA nunca passa de `likely`. */
    certainty: Certainty
    by: "rule" | "ai"
    /** Achados com a mesma origem formam um grupo. */
    root: string
    rootTitle: string
    title: string
    text: string
    evidence: Evidence[]
    entryIds: string[]
    suggestion: string
    /** Só a parte da sugestão que muda o plano ou o roteiro, sem dizer o motivo: segue para os Ajustes e aparece na simulação. Ausente: a sugestão já é isso. */
    adjust?: string
    /** O que os Ajustes podem mudar para resolver. Vazio: a correção é no diário, nas entregas, no tempo ou no atlas. */
    targets: string[]
    /** Os Ajustes não têm como resolver: falta uma forma de descobrir, uma exigência do plano ou uma etapa da missão. O mestre corrige no lugar. */
    byHand?: true
    /** Muda quando uma evidência muda. */
    stamp: string
}
export type Draft = Omit<Finding, "stamp" | "certainty" | "by"> & Partial<Pick<Finding, "certainty" | "by">>

/** Uma leitura da IA com as citações já conferidas no texto. */
export type Reading = {
    /** `scene:<id>`, `npc:<id do trecho>` ou `quest:<id do registro>`. */
    unit: string
    why: string
    certainty: Exclude<Certainty, "sure">
} & (
    | { type: "justifies"; entryId: string; targetId: string; quote: string }
    | { type: "secret"; entryId: string; targetId: string; quote: string }
    | { type: "knowledge"; entryId: string; knowledgeId: string; targetId: string; quote: string }
    /** A etapa só dá certo com `needs`: o texto não muda se alguém morre, então a leitura serve também à simulação. */
    | { type: "quest"; entryId: string; needs: string; quote: string }
)

export interface FindingGroup {
    root: string
    title: string
    severity: Severity
    findings: Finding[]
}

export type Hypothesis =
    | { type: "being"; entryId: string; status: "alive" | "dead" | "missing" }
    | { type: "item"; entryId: string; holderId: string | null }
    | { type: "scene"; nodeId: string; outcome: "happened" | "skipped" }
    | { type: "path"; from: string; to: string }
    | { type: "bond"; entryId: string; relation: string }
    | { type: "time"; hours: number }

export interface Impact {
    id: string
    group: ImpactGroup
    title: string
    text: string
    /** Do que muda até aqui, em ordem. */
    chain: string[]
    place: Place | null
    /** O que mais sustenta o impacto, sem a hipótese. */
    basis: Place[]
    suggestion: string
    targets: string[]
    /** Como em `Finding`. */
    byHand?: true
    /** Muda quando o que a tela mostra do impacto muda. */
    stamp: string
}
export interface SimulationResult {
    /** A hipótese em uma frase. */
    title: string
    impacts: Impact[]
    /** Achados de agora que deixariam de existir. */
    solved: string[]
    /** Impactos que não couberam. */
    left: number
}
