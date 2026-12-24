import type { PlayWhen } from "../play/when"
import type { JournalCatalogKind, JournalEntryKind } from "../journal/constants"
import type { JournalEntryDto, JournalRelationDto, JournalStateDto } from "../journal/types"
import type { NextAction } from "./next-action"
import type { WorldKind } from "./constants"

/** DTOs da preparação (DND-124). Só o mestre recebe qualquer um deles. */

export interface WorldSheetDto {
    kind: "character" | "npc"
    id: string
    name: string
    /** Revisão da ficha (`If-Match`) para levar o nome do registro até ela. */
    revision: number
    /** Cópia do NPC na mesa; nulo nos personagens. */
    instanceNumber: number | null
}

/** Um registro com as três camadas: de onde veio (`catalog`), o indivíduo da campanha (`entry`) e a ficha jogável (`sheet`). */
export interface WorldRecordDto {
    entry: JournalEntryDto
    imageUrl: string | null
    catalog: { kind: JournalCatalogKind; id: string; name: string | null } | null
    sheet: WorldSheetDto | null
    /** Tinha ficha, e ela saiu da mesa. */
    sheetRemoved: boolean
    /** Relações com registros que não existem mais. */
    removedRelations: { entryId: string; label: string }[]
    /** Outros registros que apontam para a mesma ficha (anteriores à regra de um por ficha). */
    duplicates: { id: string; title: string }[]
}

export interface WorldRecordDetailDto extends WorldRecordDto {
    /** Quem aponta para este registro. */
    incoming: JournalRelationDto[]
}

export interface WorldPage {
    items: WorldRecordDto[]
    next: string | null
    counts: Record<WorldKind, number>
}

export interface WorldMatchDto {
    id: string
    kind: JournalEntryKind
    title: string
    excerpt: string
    revision: number
    /** Pode receber uma ficha: é personagem ou NPC e ainda não tem uma. */
    linkable: boolean
}

/** Fichas da mesa sem registro. Só as cópias da mesma origem vêm juntas; homônimos ficam em grupos separados. */
export interface WorldUnlinkedDto {
    kind: "character" | "npc"
    name: string
    /** De onde o NPC veio; nulo nos personagens. */
    origin: "monster" | "userNpc" | "custom" | null
    /** Nome atual do monstro ou NPC de origem; nulo se foi excluído ou se a ficha não veio de um. */
    originName: string | null
    /** Dono do personagem; nulo nos NPCs. */
    memberId: string | null
    /** Classe e nível do personagem ou ND do NPC, para distinguir homônimos. */
    detail: string
    sheets: { id: string; revision: number; instanceNumber: number | null; portraitUrl: string | null; createdAt: string | null }[]
    matches: WorldMatchDto[]
}

export type OverviewBlock = "state" | "session" | "chapter" | "table" | "world" | "plan"

export interface PreparationOverviewDto {
    campaignId: string
    status: "active" | "archived"
    /** Blocos que não carregaram; os demais continuam válidos. */
    failed: OverviewBlock[]
    state: JournalStateDto | null
    /** A última sessão jogada. `id` é o da análise; `recording`, a última gravação dela. */
    session: { id: string; recording: string | null; title: string; startedAt: number; when?: PlayWhen; endedAt: number | null; review: boolean } | null
    chapter: { id: string; title: string; excerpt: string; masterOnly: boolean } | null
    scene: { id: string; name: string } | null
    /** Próxima sessão do plano (DND-126); nula sem plano ou quando todas já aconteceram. */
    nextSession: { id: string; title: string; summary: string; chapter: string; prepared: boolean } | null
    counts: Record<WorldKind, number> | null
    recent: { id: string; kind: JournalEntryKind; title: string }[]
    /** Nulo na campanha arquivada ou quando um bloco necessário não carregou. */
    next: NextAction | null
}
