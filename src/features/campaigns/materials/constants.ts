/** Biblioteca de materiais do mestre (DND-127): livros, mapas, notas, áudios e links lidos para a preparação. Só o mestre vê. */
export const MATERIAL_CATEGORIES = ["adventure", "supplement", "universe", "rules", "background", "visual", "notes", "history"] as const
export type MaterialCategory = (typeof MATERIAL_CATEGORIES)[number]
export const MATERIAL_CATEGORY_LABELS: Record<MaterialCategory, string> = {
    adventure: "Aventura",
    supplement: "Suplemento",
    universe: "Universo",
    rules: "Regras",
    background: "Antecedentes",
    visual: "Referências visuais",
    notes: "Notas",
    history: "Histórico",
}

export const MATERIAL_PRIORITIES = ["high", "normal", "low"] as const
export type MaterialPriority = (typeof MATERIAL_PRIORITIES)[number]
export const MATERIAL_PRIORITY_LABELS: Record<MaterialPriority, string> = { high: "Alta", normal: "Normal", low: "Baixa" }

/** Quem escolheu a categoria ou a prioridade: a escolha do mestre nunca é trocada pela leitura. */
export type MaterialChoice = "suggested" | "master"

export const MATERIAL_KINDS = ["pdf", "docx", "text", "sheet", "image", "audio", "web", "archive"] as const
export type MaterialKind = (typeof MATERIAL_KINDS)[number]
export const MATERIAL_KIND_LABELS: Record<MaterialKind, string> = { pdf: "PDF", docx: "Documento", text: "Texto", sheet: "Planilha", image: "Imagem", audio: "Áudio", web: "Página web", archive: "Compactado" }

/**
 * Situação de uma versão. `waiting`: o que dava para ler sem IA está pronto e o resto espera o mestre (limite automático) ou
 * a IA voltar. `removing`: excluída, à espera da limpeza do arquivo.
 */
export const VERSION_STATES = ["uploading", "queued", "reading", "waiting", "ready", "partial", "failed", "removing"] as const
export type VersionState = (typeof VERSION_STATES)[number]
export const ACTIVE_VERSIONS: VersionState[] = ["queued", "reading"]
export const VERSION_STATE_LABELS: Record<VersionState, string> = {
    uploading: "Enviando",
    queued: "Na fila",
    reading: "Lendo",
    waiting: "Aguardando leitura por IA",
    ready: "Lido",
    partial: "Lido em parte",
    failed: "Não foi lido",
    removing: "Excluindo",
}

/** Etapa de uma versão em leitura: receber (link ou compactado), abrir o arquivo, ler com IA e revisar. */
export type VersionStep = "receive" | "open" | "ai" | "finish"
export const VERSION_STEP_LABELS: Record<VersionStep, string> = { receive: "Recebendo o conteúdo", open: "Lendo o arquivo", ai: "Lendo com IA", finish: "Revisando" }

export type PartKind = "page" | "section" | "sheet" | "image" | "audio"
/** `unreadable`: a leitura terminou, mas a página não dá para ler. */
export type PartState = "pending" | "done" | "failed" | "unreadable"
/** Como o texto da parte foi obtido. */
export type PartMethod = "native" | "ocr" | "transcription"
/** O que a parte ainda pede à IA. `vision`: o texto nativo fica, e a IA só descreve a figura. */
export type PartNeed = "ocr" | "vision" | "transcription"
export const PART_METHOD_LABELS: Record<PartMethod, string> = { native: "Texto do arquivo", ocr: "Lido por IA", transcription: "Transcrito por IA" }

export const MARK_TYPES = ["chapter", "section", "table", "sheet", "map", "image", "reference"] as const
export type MarkType = (typeof MARK_TYPES)[number]
export const MARK_TYPE_LABELS: Record<MarkType, string> = { chapter: "Capítulo", section: "Seção", table: "Tabela", sheet: "Ficha", map: "Mapa", image: "Imagem", reference: "Referência cruzada" }

const MB = 1024 * 1024
export const MATERIAL_LIMITS = {
    fileBytes: 200 * MB,
    linkBytes: 50 * MB,
    linkTimeoutMs: 60000,
    /** Arquivos por lote ou dentro de um ZIP. */
    batchFiles: 500,
    archiveBytes: 1024 * MB,
    archiveRatio: 100,
    pdfPages: 1500,
    audioMs: 6 * 3600000,
    imagePixels: 100_000_000,
    campaignBytes: 5 * 1024 * MB,
    materials: 2000,
    versions: 50,
    title: 160,
    folder: 300,
    name: 255,
    url: 2048,
    textChars: 1_000_000,
    /** Texto guardado por parte: uma página de livro tem uns 5 mil caracteres. */
    partChars: 60_000,
    parts: 6000,
    marks: 5000,
    queryMin: 2,
    queryMax: 100,
    hits: 200,
    /** Endereço de envio: 200 MB numa conexão lenta. */
    uploadSeconds: 3600,
    /** Reserva sem confirmação é descartada. */
    abandonedMs: 24 * 3600000,
} as const

/** Motivos fixos de falha (nunca a mensagem do leitor nem do provedor). */
export const FAILURE_LABELS = {
    corrupted: "O arquivo está corrompido ou incompleto. Abra-o no seu computador, salve de novo e envie outra vez.",
    password: "O arquivo tem senha. Salve uma cópia sem senha e envie de novo.",
    unsupported: "Este formato não é lido aqui.",
    "too-large": "O arquivo passa do limite de tamanho.",
    "too-long": "O material passa do limite de páginas ou de duração. Divida-o e envie as partes.",
    empty: "Não há conteúdo para ler neste arquivo.",
    timeout: "A leitura demorou demais. Tente de novo.",
    reader: "Não foi possível abrir o arquivo agora. Tente de novo.",
    storage: "O armazenamento não respondeu. Tente de novo.",
    provider: "O serviço de IA falhou. Tente de novo.",
    invalid: "A IA respondeu de um jeito que não dá para usar. Tente de novo.",
    unavailable: "A leitura por IA está desligada ou sem conexão. Peça a quem administra o Dndicas para conferir em Integrações › Agentes.",
    access: "A leitura parou porque a campanha foi arquivada ou o acesso mudou.",
    duplicate: "Este conteúdo já está nos materiais.",
    "link-blocked": "Este endereço não pode ser aberto. Use um link público que comece com http ou https.",
    "link-unavailable": "O site não respondeu ou recusou o acesso. Confira o link ou baixe o arquivo e envie por aqui.",
    internal: "Algo deu errado na leitura. Tente de novo.",
} as const
export type MaterialFailure = keyof typeof FAILURE_LABELS
/** Repetir sem mudar o arquivo não adianta. */
export const FINAL_FAILURES: readonly MaterialFailure[] = ["corrupted", "password", "unsupported", "too-large", "too-long", "empty", "duplicate", "link-blocked"]

/** Motivos de recusa de uma entrada do ZIP. */
export const ARCHIVE_REFUSALS = {
    path: "Caminho não permitido",
    link: "Atalho (link simbólico)",
    password: "Protegido por senha",
    nested: "Compactado dentro de compactado",
    unsupported: "Formato não lido",
    empty: "Arquivo vazio",
    "too-large": "Maior que o limite",
    ratio: "Expansão suspeita",
    corrupted: "Corrompido",
    duplicate: "Já estava nos materiais",
    full: "Sem espaço na campanha",
    unread: "Não examinado: a expansão suspeita parou a leitura",
} as const
export type ArchiveRefusal = keyof typeof ARCHIVE_REFUSALS

export type ConflictDecision = "a" | "b" | "none"
