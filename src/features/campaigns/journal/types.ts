import type { PlayWhen } from "../play/when"
import type { JournalSource } from "../models/journal"
import type { JournalSearchGroup } from "@/features/campaign-shared/journal/SearchResults"
import type { JournalAlias } from "./aliases"
import type { JournalKnowledgeDto, KnowledgeSessionDto } from "./knowledge"
import type { JournalRelation, RelationType } from "./relations"
import type { JournalDetailField, JournalDetails } from "./details"
import type { JournalCatalogKind, JournalEntryKind, JournalEntryStatus, JournalVisibilityMode } from "./constants"

/** DTOs do diário das campanhas com mestre humano (DND-102). O jogador só recebe o que "Quem vê" libera para ele. */

/** Dados do badge de uma entrada citada, já filtrados para o leitor (DND-125). */
export interface JournalMentionDto {
    id: string
    kind: JournalEntryKind
    title: string
    status: JournalEntryStatus | null
    portraitUrl: string | null
}

/** Opção do `@`: `alias` é o apelido que casou com a busca. */
export interface JournalMentionOption extends JournalMentionDto {
    alias: string | null
}

export type JournalParticipantDto = { count: number } & ({ entry: JournalMentionDto } | { monster: { id: string; name: string } })

export interface JournalDetailsDto extends Pick<JournalDetails, "bond" | "motivation" | "roleplay" | "steps" | "reward" | "scope" | "rarity"> {
    location: JournalMentionDto | null
    holder: JournalMentionDto | null
    /** Só para o mestre. */
    map: { id: string; name: string } | null
    participants: JournalParticipantDto[]
    /** Só para o mestre: os campos que vão para os jogadores. */
    shared?: JournalDetailField[]
}

/** Tooltip de uma entrada: a própria entrada, com o começo do texto, a última aparição e a ficha que o leitor pode abrir. */
export interface JournalPreviewDto {
    entry: JournalEntryDto
    imageUrl: string | null
    lastSeen: { id: string; kind: JournalEntryKind; title: string } | null
    sheet: { kind: "character" | "npc"; id: string; name: string; detail: string; revision: number } | null
}

export interface JournalRelationDto {
    entryId: string
    kind: JournalEntryKind
    title: string
    label: string
    /** Os demais só vão quando fogem do padrão (DND-139). */
    id?: string
    type?: RelationType
    mutual?: true
    doubtful?: true
    ended?: true
    /** Só para o mestre: os jogadores não recebem esta relação. */
    hidden?: true
}

export interface JournalAttachmentDto {
    id: string
    name: string
    mime: string
    url: string
    thumbnailUrl: string | null
}

export interface JournalSubjectDto {
    kind: "character" | "npc"
    id: string
    name: string
}

export type JournalSourceDto = JournalSource & { link: string }

/** Só para o mestre: quem vê e o que falta chegar aos jogadores. */
export interface JournalEntryMasterDto {
    visibility: { mode: JournalVisibilityMode; memberIds: string[] }
    /** Os jogadores ainda leem o texto anterior: salvar resolve. */
    pending: boolean
    /** Já aconteceu na história: independe de quem vê. */
    happened: boolean
    /** Revisão de edição (`If-Match`). O jogador não a recebe: ela muda a cada salvamento. */
    revision: number
    /** Apelidos que os jogadores nunca recebem. */
    secretAliases: string[]
    /** Nomes citados que algum destinatário lê sem ver a entrada: aparecem para ele como texto, sem link. */
    unseen: string[]
    /** Os jogadores estão sem o retrato: a cópia falhou. */
    portraitFailed: boolean
}

export interface JournalEntryDto {
    id: string
    kind: JournalEntryKind
    status: JournalEntryStatus | null
    title: string
    body: string
    tags: string[]
    /** Só os que não são secretos e, para o jogador, as identidades que lhe contaram. */
    aliases: string[]
    relations: JournalRelationDto[]
    attachments: JournalAttachmentDto[]
    /** Entradas citadas no texto, para os badges. */
    mentions: JournalMentionDto[]
    /** Imagens citadas no texto (`#diario-imagem:<id>`). */
    images: JournalAttachmentDto[]
    /** Miniaturas do catálogo citado no texto e nos participantes, por `Tipo:id`; ausente quando não há nenhuma. */
    catalogImages?: Record<string, string>
    details: JournalDetailsDto | null
    /** Ficha vinculada: só para o mestre; o jogador recebe sempre `null`, sem sinal de que ela existe. */
    subject: JournalSubjectDto | null
    /** Retrato da ficha para o mestre; para o jogador, a cópia feita ao salvar. */
    portraitUrl: string | null
    sources: JournalSourceDto[]
    /** Há épocas anteriores que o leitor pode ver (DND-132). */
    moments?: true
    /** O que o leitor sabe sobre ela (DND-142). */
    knowledge?: JournalKnowledgeDto[]
    /** A ordem é só do mestre. */
    timeline: { order?: number; label: string } | null
    publishedAt: string | null
    master?: JournalEntryMasterDto
}

/** Mesmo que `JournalEntryInput`, com os ids crus (editor do mestre). */
export interface JournalEntryDraftDto {
    id: string
    kind: JournalEntryKind
    status: JournalEntryStatus | null
    title: string
    body: string
    tags: string[]
    aliases: JournalAlias[]
    relations: JournalRelation[]
    attachments: string[]
    subject: { kind: "character" | "npc"; id: string } | null
    /** Origem no catálogo (só o mestre); `name` é nulo quando o item saiu do catálogo. */
    catalog: { kind: JournalCatalogKind; id: string; name: string | null } | null
    sources: JournalSource[]
    timeline: { order: number; label: string } | null
    details: JournalDetails | null
    /** Nome do mapa escolhido nos detalhes; nulo quando não há mapa ou ele foi arquivado. */
    mapName: string | null
    /** Entradas citadas no texto, nas relações e nos detalhes, e as imagens do texto, para o editor mostrar os badges. */
    mentions: JournalMentionDto[]
    images: JournalAttachmentDto[]
    /** Miniaturas do catálogo citado no texto e nos participantes, por `Tipo:id`; ausente quando não há nenhuma. */
    catalogImages?: Record<string, string>
    /** Nome dos monstros do catálogo entre os participantes; vazio = saiu do catálogo. */
    monsters: Record<string, string>
    /** Nomes que viraram texto ao salvar: o destino não existe nesta campanha. */
    removedLinks?: string[]
    visibility: { mode: JournalVisibilityMode; memberIds: string[] }
    happened: boolean
    pending: boolean
    unseen: string[]
    portraitFailed: boolean
    revision: number
}

export interface JournalEntryPage {
    items: JournalEntryDto[]
    next: string | null
}

export interface JournalVersionDto {
    version: number
    savedAt: string
    /** Nota das publicações de antes da DND-153. */
    correction: string
    title: string
}

export interface JournalStateDto {
    scene: string
    location: string
    situation: string
    pendingDecision: string
    publishedAt: string | null
    mentions: JournalMentionDto[]
    catalogImages?: Record<string, string>
    /** Só para o mestre: rascunho e se difere do publicado. */
    draft?: { scene: string; location: string; situation: string; pendingDecision: string; dirty: boolean; revision: number }
}

export interface JournalNoteDto {
    id: string
    title: string
    body: string
    mentions: JournalMentionDto[]
    catalogImages?: Record<string, string>
    entry: { id: string; kind: JournalEntryKind; title: string } | null
    sharedWithMaster: boolean
    /** `true` quando é a nota de outro membro compartilhada com o mestre (somente leitura). */
    shared: boolean
    author: string | null
    updatedAt: string
    revision: number
}

export interface JournalMemberOption {
    memberId: string
    name: string
    /** Conta desativada ou sem permissão de jogar: não lê nada, e "Ver como" não o oferece. */
    blocked?: true
}

export interface JournalSummaryDto {
    campaignId: string
    name: string
    color: string
    status: "active" | "archived"
    canEdit: boolean
    myMemberId: string
    counts: Record<JournalEntryKind, number> & { notes: number; images: number }
    /** Há algum texto do final publicado que esta pessoa pode ler (DND-173). */
    recollection?: true
    state: JournalStateDto
    activeQuests: { id: string; title: string }[]
    /** Só para o mestre: os jogadores (destinatários possíveis). */
    members?: JournalMemberOption[]
}

export interface JournalSearchEntryHit {
    id: string
    kind: JournalEntryKind
    title: string
    status: JournalEntryStatus | null
    excerpt: string
    /** Só para o mestre: ninguém mais vê. */
    masterOnly?: boolean
}

export interface JournalSearchNoteHit {
    id: string
    title: string
    excerpt: string
    shared: boolean
}

export interface JournalSearchDto {
    query: string
    entries: JournalSearchGroup<JournalSearchEntryHit>
    notes: JournalSearchGroup<JournalSearchNoteHit>
    state: { excerpt: string } | null
}

/** Uma entrada na linha do tempo (DND-142). */
export interface ChronologyEntityDto extends JournalMentionDto {
    /** `then`: como estava naquela sessão; `today`: não há época guardada, é como está hoje. */
    shown: "then" | "today"
    /** Só para o mestre: por que os jogadores não veem este item na linha do tempo deles. */
    master?: { left: "private" | "future" | null; revision: number }
}
export interface ChronologyEventDto extends ChronologyEntityDto {
    label: string
    excerpt: string
}
export interface ChronologyDiscoveryDto {
    entry: ChronologyEntityDto
    knowledge: JournalKnowledgeDto
}
export interface ChronologyGroupDto {
    events: ChronologyEventDto[]
    discoveries: ChronologyDiscoveryDto[]
    /** Personagens, locais e outras entradas que apareceram ali. */
    entities: ChronologyEntityDto[]
}
export interface ChronologySessionDto extends ChronologyGroupDto {
    session: KnowledgeSessionDto
    title: string
    /** Resumo publicado. */
    summary: string
    /** Análise publicada ou gravação que o leitor pode abrir. */
    link: string | null
}
export interface ChronologyDto {
    /** Da sessão mais recente para a mais antiga. */
    sessions: ChronologySessionDto[]
    /** O que não tem sessão que o leitor veja; vem só na primeira página. */
    others: ChronologyGroupDto | null
    next: string | null
}

export interface JournalGalleryItem {
    id: string
    entryId: string
    entryKind: JournalEntryKind
    entryTitle: string
    name: string
    url: string
    thumbnailUrl: string | null
}

export interface JournalSubjectOption {
    kind: "character" | "npc"
    id: string
    name: string
    /** Registro que já usa esta ficha: cada ficha pertence a um só. */
    entry: { id: string; title: string } | null
}

/** Uma sessão que dá para comparar; `moment` é a época usada (a dela ou a última antes dela). */
export interface JournalMomentsDto {
    sessions: { id: string; startedAt: number; when?: PlayWhen; moment: string | null }[]
    moments: { session: string; startedAt: number; when?: PlayWhen; entry: JournalEntryDto }[]
    /** Só para o mestre: algum jogador ainda vê épocas anteriores. */
    open?: boolean
}
