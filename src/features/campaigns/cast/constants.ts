import { STRUCTURE_FAILURES, type StructureFailure } from "../structure/constants"

/** Elenco da sessão (DND-135): quem o roteiro cita vira ficha, retrato e token. */

export const CAST_LIMITS = {
    /** Fichas independentes de um grupo. Acima disso, o mestre divide o grupo. */
    count: 30,
    /** Participantes numa ação em lote. */
    batch: 60,
    /** Fichas levadas à cena de uma vez, igual ao limite de um comando de tokens. */
    place: 100,
    guidance: 1000,
    name: 100,
    options: 6,
    warnings: 8,
    idleMs: 10 * 60_000,
} as const

/** De onde vem a ficha. `linked`: a que o registro já tem, usada como está. */
export const SHEET_KINDS = ["linked", "catalog", "variant", "ai"] as const
export type SheetKind = (typeof SHEET_KINDS)[number]
export const SHEET_KIND_LABELS: Record<SheetKind, string> = { linked: "Ficha que já existe", catalog: "Catálogo", variant: "Variante", ai: "Ficha própria" }

/** `idle`: o mestre ainda não pediu; `queued`: na fila; `ready`: todas as vagas têm ficha. */
export const PART_STATES = ["idle", "queued", "running", "ready", "failed"] as const
export type PartState = (typeof PART_STATES)[number]

export const IMAGE_KINDS = ["none", "current", "library", "attachment", "catalog", "generate"] as const
export type ImageKind = (typeof IMAGE_KINDS)[number]
export const IMAGE_KIND_LABELS: Record<ImageKind, string> = {
    none: "Sem imagem",
    current: "Retrato atual da ficha",
    library: "Biblioteca da campanha",
    attachment: "Anexo do registro",
    catalog: "Imagem do catálogo",
    generate: "Gerar uma nova",
}

/** O que preparar além das fichas. */
export const PREPARE_IMAGES = ["none", "existing", "generate"] as const
export type PrepareImages = (typeof PREPARE_IMAGES)[number]
export const PREPARE_IMAGES_LABELS: Record<PrepareImages, string> = { none: "Só as fichas", existing: "Com as imagens que já existem", generate: "Gerar as que faltam" }

export const CAST_ORIGINS = ["material", "catalog", "master", "ai"] as const
export type CastOrigin = (typeof CAST_ORIGINS)[number]
export const CAST_ORIGIN_LABELS: Record<CastOrigin, string> = { material: "Livro", catalog: "Catálogo", master: "Mestre", ai: "Sugestão" }

export type SheetFailure = StructureFailure | "source" | "missing" | "invalid"
export const SHEET_FAILURES: Record<SheetFailure, string> = {
    ...STRUCTURE_FAILURES,
    access: "Parou porque a campanha foi arquivada ou o acesso mudou.",
    empty: "O roteiro não diz nada sobre este participante. Escreva uma orientação e tente de novo.",
    source: "A criatura escolhida saiu do catálogo. Escolha outra origem para a ficha.",
    missing: "A ficha ligada ao registro foi removida. Escolha outra origem para a ficha.",
    invalid: "A IA devolveu uma ficha incompleta. Tente de novo.",
}

/** `unknown`, `provider`, `oversize` e `storage`: o pedido chegou a sair e pode ter sido cobrado; só o mestre pede de novo. */
export type ImageFailure = "unavailable" | "source" | "rejected" | "limit" | "provider" | "oversize" | "storage" | "stopped" | "unknown"
export const IMAGE_FAILURES: Record<ImageFailure, string> = {
    unavailable: "A geração de imagens não está disponível agora. A ficha continua pronta.",
    source: "A imagem escolhida não existe mais. Escolha outra.",
    rejected: "O provedor recusou o pedido. Mude a descrição ou escolha uma imagem pronta.",
    limit: "O provedor de imagens recusou o pedido por limite de uso ou plano. A ficha continua pronta. Tente de novo mais tarde ou avise o administrador.",
    provider: "O provedor de imagens falhou ou não respondeu a tempo, e o pedido pode ter sido cobrado. A ficha continua pronta. Tente de novo só se quiser gerar outra.",
    oversize: "O retrato gerado passou do limite de 5 MB do aplicativo e foi descartado, e pode ter sido cobrado. A ficha continua pronta. Tente de novo só se quiser gerar outro.",
    storage: "O retrato foi enviado ao provedor, mas não pôde ser guardado, e pode ter sido cobrado. A ficha continua pronta. Tente de novo só se quiser gerar outro.",
    stopped: "Este retrato estava à espera e não foi pedido ao provedor. A ficha continua pronta. Tente de novo quando quiser.",
    unknown: "A geração foi interrompida depois do envio e pode ter sido cobrada. Tente de novo só se quiser gerar outra.",
}
