import type { ArchiveRefusal, ConflictDecision, MarkType, MaterialCategory, MaterialChoice, MaterialFailure, MaterialKind, MaterialPriority, PartKind, PartMethod, PartNeed, PartState, VersionState, VersionStep } from "./constants"

/**
 * Referência estável a um ponto de um material (contrato para a P05). Sempre abre a versão citada; se houver outra mais
 * nova, a tela avisa e oferece procurar nela, sem trocar a referência.
 */
export interface MaterialRef {
    materialId: string
    version: number
    /** Página, seção, bloco de planilha, imagem ou trecho de áudio (a partir de 1). */
    part: number
    /** Trecho do texto da parte. */
    start?: number
    end?: number
    /** Instante do áudio, em ms. */
    at?: number
}

export interface VersionCounts {
    total: number
    done: number
    unreadable: number
    failed: number
    /** Partes que ainda esperam a IA. */
    waiting: number
    /** Lidas por IA, entre as `done`. */
    ai: number
    /** Caracteres que passaram do teto de uma página e não foram guardados. */
    cut?: number
}

export interface VersionDto {
    id: string
    version: number
    kind: MaterialKind
    name: string
    size: number
    state: VersionState
    /** O que está sendo feito agora; nula fora da leitura. */
    step: VersionStep | null
    failure: MaterialFailure | null
    origin: "upload" | "text" | "link" | "archive"
    /** Endereço do link, sem parâmetros. */
    address: string | null
    counts: VersionCounts
    /** Leitura por IA que espera o mestre. */
    pending: { pages: number; seconds: number } | null
    /** Gasto real; `usd` nulo quando o provedor não informa. */
    cost: { usd: number | null; calls: number } | null
    /** Itens do compactado que ficaram de fora (os primeiros). */
    skipped: { path: string; reason: ArchiveRefusal }[]
    /** Todos os que ficaram de fora, por motivo. */
    skippedCounts: Partial<Record<ArchiveRefusal, number>>
    createdAt: string
    readAt: string | null
}

export interface MaterialDto {
    id: string
    title: string
    folder: string
    kind: MaterialKind
    category: MaterialCategory
    categoryBy: MaterialChoice
    priority: MaterialPriority
    priorityBy: MaterialChoice
    revision: number
    /** Versão que a tela e a pesquisa usam. */
    current: VersionDto
    /** Versão nova ainda em leitura (ou que falhou); a atual continua valendo. */
    next: VersionDto | null
    versions: number
    similar: { id: string; title: string } | null
    updatedAt: string
}

export interface MaterialsDto {
    campaignId: string
    canEdit: boolean
    items: MaterialDto[]
    conflicts: number
    usage: { bytes: number; limit: number }
    /** Páginas e imagens usam o Leitor de materiais; áudios (`speech`), a Transcrição de sessões. Um pode faltar sem o outro. */
    ai: { available: boolean; reason: string | null; speech: { available: boolean; reason: string | null }; automaticPages: number; automaticMinutes: number }
}

export interface EstimateDto {
    pages: number
    seconds: number
    /** Nulo: sem base para calcular (nunca zero). */
    usd: number | null
}

export interface MarkDto {
    type: MarkType
    title: string
    level: number
    part: number
    start: number | null
    /** Destino de uma referência cruzada. */
    target: number | null
}

export interface PartSummaryDto {
    part: number
    label: string
    state: PartState
    method: PartMethod | null
    need: PartNeed | null
    failure: MaterialFailure | null
    at: number | null
}

export interface MaterialDetailDto extends MaterialDto {
    history: VersionDto[]
    canEdit: boolean
    /** O material foi juntado a outro como versão. */
    movedTo: { materialId: string; version: number } | null
}

export interface VersionDetailDto {
    materialId: string
    title: string
    version: VersionDto
    /** Versão atual do material, para avisar quando a aberta é antiga. */
    currentVersion: number
    parts: PartSummaryDto[]
    marks: MarkDto[]
}

export interface PartDto extends PartSummaryDto {
    materialId: string
    version: number
    kind: PartKind
    text: string
    /** Página mista: posição em que termina o texto do arquivo e começa o que a IA leu na imagem. */
    aiFrom: number | null
    /** Caracteres da página que ficaram de fora. */
    cut: number
    /** Continuação de uma linha dividida: caracteres do começo que repetem o fim da parte anterior. */
    overlap: number
    lines: { start: number; end: number; text: string }[]
    /** Primeira linha do bloco de uma planilha. */
    row: number | null
    visual: { description: string; map: boolean } | null
    marks: MarkDto[]
}

export interface SearchHitDto {
    ref: MaterialRef
    label: string
    before: string
    match: string
    after: string
    ai: boolean
}
export interface SearchGroupDto {
    material: { id: string; title: string; kind: MaterialKind; category: MaterialCategory; priority: MaterialPriority }
    hits: SearchHitDto[]
}
export interface SearchDto {
    groups: SearchGroupDto[]
    more: boolean
}

export interface ConflictSideDto {
    ref: MaterialRef
    title: string
    label: string
    quote: string
    priority: MaterialPriority
}
export interface ConflictDto {
    id: string
    topic: string
    a: ConflictSideDto
    b: ConflictSideDto
    /** Lado que a prioridade sugere. */
    suggestion: "a" | "b" | null
    decision: ConflictDecision | null
    revision: number
}

export interface UploadReservationDto {
    id: string
    url: string
    headers: Record<string, string>
}
export interface UploadResultDto {
    status: "queued" | "duplicate"
    material: { id: string; title: string; version: number }
}
