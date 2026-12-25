import mongoose from "mongoose"
import type { TranscriptionSegment } from "@/lib/ai/transcribe"
import type { ArchiveRefusal, ConflictDecision, MaterialCategory, MaterialChoice, MaterialFailure, MaterialKind, MaterialPriority, PartKind, PartMethod, PartNeed, PartState, VersionState, VersionStep } from "../materials/constants"
import type { Heading, OutlineItem } from "../materials/structure"
import type { PlannedChunk } from "../recordings/transcript-chunking"
import type { MarkDto, VersionCounts, VersionDto } from "../materials/types"
import type { Metered } from "../preparation-telemetry-catalog"

/**
 * Biblioteca de materiais do mestre (DND-127). O material é a identidade permanente; cada arquivo recebido é uma versão; a
 * parte (página, seção, planilha, imagem ou trecho de áudio) é a unidade de leitura e de retomada.
 */
export type MaterialDoc = {
    _id: string
    campaignId: string
    createdBy: string
    title: string
    folder: string
    category: MaterialCategory
    categoryBy: MaterialChoice
    priority: MaterialPriority
    priorityBy: MaterialChoice
    /** Versão que a tela e a pesquisa usam. */
    current: number
    latest: number
    revision: number
    /** Outro material com muito texto em comum. O mestre junta ou dispensa. */
    similar?: string
    dismissed?: string[]
    /** Juntado a outro como versão: a referência antiga continua abrindo. */
    movedTo?: { materialId: string; version: number }
    createdAt: number
    updatedAt: number
}

/** `receive`: buscar o link ou abrir o compactado; `open`: leitura local; `ai`: partes que pedem IA; `finish`: estrutura e avisos. */
export type VersionPhase = VersionStep
export type VersionDoc = {
    _id: string
    instance: string
    campaignId: string
    createdBy: string
    /** Ausentes até a confirmação do envio. */
    material?: string
    version?: number
    replace?: string
    folder: string
    batch: string
    kind: MaterialKind
    mime: string
    name: string
    size: number
    hash?: string
    key: string
    origin: VersionDto["origin"]
    /** Só até a cópia do conteúdo ficar pronta: pode ter parâmetros privados. */
    url?: string
    address?: string
    /** `<versão do ZIP>:<entrada>`: a retomada não duplica. */
    source?: string
    state: VersionState
    phase: VersionPhase
    failure?: MaterialFailure
    /** O mestre pediu ou o lote coube no limite automático. */
    ai?: boolean
    /** Quanto deste lote começou sozinho, para o limite valer para o lote inteiro. */
    auto?: { pages: number; seconds: number }
    total: number
    counts: VersionCounts
    /** O que ainda espera a IA. */
    pending: { pages: number; seconds: number }
    outline?: OutlineItem[]
    skipped: VersionDto["skipped"]
    /** Recusas do ZIP por motivo: conta também as que não couberam em `skipped`. */
    skippedCounts?: Partial<Record<ArchiveRefusal, number>>
    /** Amostra das frases, para reconhecer outra versão do mesmo texto. */
    sketch?: number[]
    /** Classificação e comparação já feitas (cada uma é paga uma vez só). */
    classified?: boolean
    compared?: "done" | "failed"
    promoted?: boolean
    attempts: number
    next: number
    claim?: string
    until?: number
    /** Sai quando a leitura termina ou para à espera do mestre: o que ele pedir depois é outra medição. */
    metered?: Metered
    createdAt: number
    updatedAt: number
    readAt?: number
}

export type PartDoc = {
    /** `<versão>:<número>`. */
    _id: string
    campaignId: string
    version: string
    n: number
    kind: PartKind
    label: string
    printed?: string
    text: string
    /** Texto da pesquisa, com o mesmo comprimento de `text`. */
    fold: string
    /** Nomes próprios, para comparar materiais. */
    names: string[]
    headings: Heading[]
    tables: { title: string; start: number | null }[]
    row?: number
    lines?: { start: number; end: number; text: string }[]
    /** Trecho do áudio, em ms. */
    range?: PlannedChunk
    /** O provedor marcou o horário de cada fala: usado para tirar a repetição nas bordas cortadas à força. */
    timed?: boolean
    /** Resposta da transcrição, com horários relativos ao trecho: em outra versão, o mesmo trecho pode começar em outro instante. */
    heard?: { text: string; segments: TranscriptionSegment[] | null }
    visual?: { description: string; map: boolean }
    state: PartState
    need?: PartNeed
    method?: PartMethod
    /** Página mista: até aqui o texto é o do arquivo; daqui em diante, o que a IA leu na imagem. */
    aiFrom?: number
    /** Caracteres que passaram do teto da parte e ficaram de fora. */
    cut?: number
    /** Continuação de uma linha de planilha dividida: tantos caracteres do começo repetem o fim da parte anterior. */
    overlap?: number
    /** Aba e número da linha dividida: iguais em todos os pedaços dela, e só neles. */
    line?: string
    /** Conteúdo que gerou o resultado: igual em outra versão, o resultado é copiado sem nova chamada. */
    inputHash?: string
    failure?: MaterialFailure
    attempts: number
    next: number
    updatedAt: number
}

export type MarkDoc = MarkDto & { _id: string; campaignId: string; version: string; order: number }

export type ConflictSide = { material: string; version: string; part: number; start: number; end: number; quote: string }
export type ConflictDoc = {
    /** Hash dos dois materiais e das citações: a mesma divergência não entra duas vezes. */
    _id: string
    campaignId: string
    topic: string
    a: ConflictSide
    b: ConflictSide
    decision?: ConflictDecision
    revision: number
    createdAt: number
    updatedAt: number
}

const collection = <T extends { _id: string }>(name: string) => mongoose.connection.collection<T>(name)
export const materials = () => collection<MaterialDoc>("campaign_materials"),
    versions = () => collection<VersionDoc>("campaign_material_versions"),
    parts = () => collection<PartDoc>("campaign_material_parts"),
    marks = () => collection<MarkDoc>("campaign_material_marks"),
    conflicts = () => collection<ConflictDoc>("campaign_material_conflicts")

export async function materialIndexes() {
    await Promise.all([
        materials().createIndex({ campaignId: 1, updatedAt: -1 }),
        versions().createIndex({ material: 1, version: 1 }, { unique: true, partialFilterExpression: { material: { $exists: true } } }),
        // A mesma cópia do arquivo não entra duas vezes na campanha, nem em envios simultâneos.
        versions().createIndex({ campaignId: 1, hash: 1 }, { unique: true, partialFilterExpression: { hash: { $exists: true } } }),
        versions().createIndex({ source: 1 }, { unique: true, partialFilterExpression: { source: { $exists: true } } }),
        versions().createIndex({ instance: 1, state: 1, phase: 1, next: 1 }),
        versions().createIndex({ campaignId: 1, batch: 1 }),
        parts().createIndex({ version: 1, n: 1 }, { unique: true }),
        parts().createIndex({ version: 1, state: 1, need: 1, method: 1 }),
        parts().createIndex({ campaignId: 1, names: 1 }),
        parts().createIndex({ version: 1, inputHash: 1 }, { partialFilterExpression: { inputHash: { $exists: true } } }),
        marks().createIndex({ version: 1, order: 1 }),
        conflicts().createIndex({ campaignId: 1, "a.version": 1 }),
        conflicts().createIndex({ campaignId: 1, "b.version": 1 }),
    ])
}
