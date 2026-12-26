import type { CampaignFormat } from "../format/constants"
import type { JournalEntryKind } from "../journal/constants"
import type { JournalEntryDto } from "../journal/types"
import type { CostDto } from "../structure/dto"
import type { StructureFailure } from "../structure/constants"
import type { ConclusionItemStatus, ConclusionRunState, ConclusionSection, ConclusionStage, StoryChoice, StoryStatus } from "./constants"
import type { ConclusionAudience, ConclusionSubject } from "./schema"

/** De onde um texto do final tirou o que diz, com a citação conferida. */
export interface ConclusionSource {
    kind: "entry" | "play" | "analysis"
    id: string
    label: string
    quote: string
}
export interface ConclusionSourceDto extends ConclusionSource {
    /** Quem já lê esta origem no Diário; `null`: é anotação de sessão, que só o mestre tem. */
    readers: { mode: "master" | "party" | "members"; memberIds: string[] } | null
}

/** A decisão sobre a história, só para o mestre. */
export interface StoryDto {
    campaignId: string
    status: StoryStatus
    choice: StoryChoice | null
    decidedAt: number | null
    revision: number
    format: CampaignFormat
    canEdit: boolean
    /** Há uma gravação em andamento: nenhuma escolha mexe nela. */
    recording: boolean
}

export interface ConclusionItemDto {
    id: string
    section: ConclusionSection
    subject: (ConclusionSubject & { name: string; /** O jogador do personagem. */ memberId: string | null }) | null
    origin: "master" | "ai"
    /** O mestre mudou o que a IA escreveu. */
    edited: boolean
    status: ConclusionItemStatus | "withdrawn"
    title: string
    body: string
    sources: ConclusionSourceDto[]
    revision: number
    /** A entrada do Diário, a única cópia do que foi publicado. */
    entry: { id: string; /** O tipo de agora, que decide a aba: o mestre pode tê-lo mudado no Diário. */ kind: JournalEntryKind; visibility: { mode: "master" | "party" | "members"; memberIds: string[] } } | null
}
export interface ConclusionRunDto {
    state: ConclusionRunState
    round: number
    failure: StructureFailure | null
    progress: { stage: ConclusionStage; done: number; total: number } | null
    finishedAt: number | null
    /** Fatos antigos que não couberam no pedido. */
    left: number
    available: boolean
    cost: CostDto
}
export interface ConclusionDto {
    story: StoryDto
    run: ConclusionRunDto
    items: ConclusionItemDto[]
    characters: { id: string; name: string; memberId: string | null }[]
    npcs: { id: string; name: string }[]
    players: { id: string; name: string }[]
    /** A última sessão ainda não teve a revisão publicada. */
    unreviewed: { analysisId: string; title: string } | null
}

/** Lida por cada pessoa com o próprio filtro: só traz o que ela pode ler, e nunca diz que há mais. */
export interface RecollectionDto {
    items: { section: ConclusionSection; mine: boolean; entry: JournalEntryDto }[]
}
export type { ConclusionAudience }
