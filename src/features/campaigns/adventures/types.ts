import type { Suggestion } from "../encounters/difficulty"
import type { Difficulty, Rating } from "../encounters/constants"
import type { PlanLevels } from "../plan/schema"
import type { CampaignKind, CopyFailure, CopyStage, CopyState, CopyTargetKind, CopyVersion } from "./constants"
import type { PlannedParty } from "../format/view"
import type { ExpectedParty } from "./schema"
import type { PickableType } from "./selection"

/** Aventura ou campanha da pessoa, de onde ou para onde copiar. */
export interface CopySourceDto {
    id: string
    name: string
    kind: CampaignKind
    status: "active" | "archived"
}
export interface CopyItemDto {
    id: string
    type: PickableType
    title: string
    /** Tipo do item do plano, do registro ou do material. */
    kind: string | null
    parentId: string | null
    order: number
    levels: PlanLevels | null
    bytes: number
    change: "none" | "play" | "lost"
    /** Nasceu do que o grupo viveu: vem desmarcado. */
    born: boolean
    players: boolean
}
export interface CopyContentDto {
    source: CopySourceDto
    version: CopyVersion
    /** Por que a versão original não pode ser usada. Nulo: pode. */
    originalMissing: string | null
    items: CopyItemDto[]
    /** Nível do primeiro capítulo que diz o seu. */
    level: number | null
    /** Duração por sessão que a origem usa. */
    minutes: number | null
}
export interface CopyRefDto {
    id: string
    type: PickableType
    title: string
    kind: string | null
}
export interface CopyPreviewDto {
    counts: Record<string, number>
    bytes: number
    /** Quanto o destino ainda aceita de materiais, antes desta cópia. */
    free: number
    needed: CopyRefDto[]
    /** Escolhidos que não vão: usam um mapa que ficou de fora. */
    dropped: CopyRefDto[]
    /** Cenas do plano e encontros que vão sem a cena da mesa ou o mapa que tinham. */
    unplaced: CopyRefDto[]
    recommended: CopyRefDto[]
    asText: CopyRefDto[]
    /** O destino já tem: não entra de novo. */
    reused: CopyRefDto[]
    /** O destino só tinha o lugar deles: agora recebem o que falta. */
    filled: CopyRefDto[]
    /** Nome igual ao de outro registro do destino, sem ser o mesmo. */
    sameNames: CopyRefDto[]
    /** Texto que mudou com o jogo. `usesCurrent`: vai o de agora. */
    changed: (CopyRefDto & { lost: boolean; usesCurrent: boolean })[]
    /** Citam personagens de jogadores: vale conferir depois. */
    players: CopyRefDto[]
    /** Tokens que ficam de fora porque a posição de antes do jogo se perdeu. */
    lost: number
    levels: { id: string; title: string; from: PlanLevels; to: PlanLevels }[]
    issue: string | null
}
export interface CopyDto {
    id: string
    state: CopyState
    stage: CopyStage
    progress: { done: number; total: number }
    failure: { code: CopyFailure; message: string } | null
    source: { id: string; name: string }
    target: { kind: CopyTargetKind; id: string; name: string }
    counts: Record<string, number>
    lost: number
    updatedAt: string
}
export interface AdventureInfo {
    levels: PlanLevels | null
    chapters: number
    sessions: number
    /** Campanhas que começaram por ela. */
    created: { id: string; name: string }[]
}
export interface PartyEncounterDto {
    sessionId: string
    blockId: string
    title: string
    session: string
    revision: number
    target: Difficulty
    /** A dificuldade para a qual a sugestão aponta. */
    goal: Difficulty
    enemies: number
    xp: number
    rating: Rating | null
    /** O que falta para calcular. */
    gap: string | null
    suggestion: Suggestion | null
}
export interface PartyDto {
    expected: ExpectedParty | null
    /** Jogadores e nível previstos na campanha (DND-167): valem enquanto `expected` for nulo, com a dificuldade de cada encontro. */
    planned: PlannedParty | null
    /** Já há fichas de jogadores: elas valem no lugar do grupo previsto. */
    heroes: { name: string; level: number | null }[]
    items: PartyEncounterDto[]
    total: number
}
