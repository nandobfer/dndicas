import type { Suggestion } from "../encounters/difficulty"
import type { Difficulty, Rating } from "../encounters/constants"
import type { PlanLevels } from "../plan/schema"
import type { CampaignKind, CopyFailure, CopyStage, CopyState, CopyTargetKind, CopyVersion, MissingKind, TextArea } from "./constants"
import type { CampaignFormat } from "../format/constants"
import type { CampaignDefaults } from "../format/schema"
import type { PlannedParty } from "../format/view"
import type { ExpectedParty } from "./schema"
import type { PickableType } from "./selection"

/** Aventura ou campanha da pessoa, de onde ou para onde copiar. */
export interface CopySourceDto {
    id: string
    name: string
    kind: CampaignKind
    status: "active" | "archived"
    /** Nulo: uma aventura guardada antes da DND-179 não diz o seu. */
    format: CampaignFormat | null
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
    /** A duração que a próxima mesa herda: na one-shot, a prevista vence a do ritmo do plano; nas outras, o contrário. */
    minutes: number | null
    /** Nulo: uma aventura guardada antes da DND-179 não diz o seu. */
    format: CampaignFormat | null
    defaults: CampaignDefaults
    /** O grupo que o mestre previa: vale no lugar de `defaults`, como na origem. */
    expected: ExpectedParty | null
    /** O que mudou da versão original para a revisada. Nulo: não há as duas. */
    compare: CopyCompareDto | null
    /** Só nas aventuras: de onde ela foi guardada e em que versão. */
    origin: { id: string; name: string; version: CopyVersion | null } | null
}
export interface CopyCompareDto {
    added: string[]
    removed: string[]
    changed: string[]
    entries: string[]
}
/** Texto que o mestre confere antes de jogar de novo (DND-179). */
export interface CopyTextDto {
    key: string
    print: string
    area: TextArea
    /** De que item é. */
    title: string
    field: string
    /** `play`: mudou depois que o jogo começou. `name`: cita um personagem do primeiro grupo. `unknown`: veio de uma cópia antiga, e a origem não diz se mudou. */
    reason: "play" | "name" | "unknown"
    name: string | null
    excerpt: string
    /** O de antes do jogo, quando existe. */
    before: string | null
}
/** Os textos que pararam uma cópia: sem decisão, ou com a de um texto que já mudou. */
export interface PendingTextsDto {
    texts: CopyTextDto[]
    moreTexts: number
}
export interface MissingFileDto {
    /** Identifica o arquivo no aceite do mestre, sem dizer onde ele fica. */
    id: string
    kind: MissingKind
    title: string
}
export interface CopyFilesDto {
    missing: MissingFileDto[]
    /** Nem todos puderam ser conferidos: o armazenamento não respondeu. */
    unknown: boolean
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
    texts: CopyTextDto[]
    /** Os que passaram do limite da lista. */
    moreTexts: number
}
export interface CopyDto {
    id: string
    state: CopyState
    stage: CopyStage
    progress: { done: number; total: number }
    failure: { code: CopyFailure; message: string } | null
    source: { id: string; name: string }
    target: { kind: CopyTargetKind; id: string; name: string; /** O da mesa nova. Nulo: não é uma, ou ainda não se sabe. */ format: CampaignFormat | null }
    counts: Record<string, number>
    lost: number
    /** Arquivos que pararam a cópia, à espera da decisão do mestre. */
    missing: MissingFileDto[]
    /** Arquivos sem os quais ela seguiu. */
    without: MissingFileDto[]
    /** Cenas do plano e encontros que chegaram sem a cena da mesa ou o mapa. */
    unplaced: number
    replay: boolean
    updatedAt: string
}
export interface AdventureInfo {
    levels: PlanLevels | null
    chapters: number
    sessions: number
    /** Campanhas que começaram por ela. */
    created: { id: string; name: string }[]
    /** Veio de uma campanha já jogada ou já deu origem a outra (DND-179). */
    played: boolean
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
