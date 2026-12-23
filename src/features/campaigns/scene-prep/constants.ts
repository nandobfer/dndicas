/** Preparação do lugar de uma cena do roteiro (DND-136): de onde vem a imagem, o que os jogadores podem ver e a cena da mesa. */

/** Cada parte anda, falha e é refeita sozinha. */
export const PLACE_STEPS = ["origin", "image", "review", "scene"] as const
export type PlaceStep = (typeof PLACE_STEPS)[number]
export const PLACE_STEP_LABELS: Record<PlaceStep, string> = { origin: "Origem", image: "Imagem", review: "Jogadores", scene: "Cena da mesa" }

/** `waiting`: espera uma escolha do mestre; `idle`: ainda não chegou a vez dela. */
export const PLACE_STATES = ["idle", "queued", "waiting", "done", "failed"] as const
export type PlaceState = (typeof PLACE_STATES)[number]
export const PLACE_STATE_LABELS: Record<PlaceState, string> = { idle: "A fazer", queued: "Em andamento", waiting: "Espera você", done: "Pronto", failed: "Falhou" }

/** O que a cena precisa na mesa. */
export const PLACE_KINDS = ["map", "ambience", "both", "none"] as const
export type PlaceKind = (typeof PLACE_KINDS)[number]
export const PLACE_KIND_LABELS: Record<PlaceKind, string> = { map: "Mapa jogável", ambience: "Só ambientação", both: "Mapa e ambientação", none: "Não precisa" }
export const needsMap = (kind: PlaceKind) => kind === "map" || kind === "both"
export const needsImage = (kind: PlaceKind) => kind === "ambience" || kind === "both"

export const CANDIDATE_SOURCES = ["map", "material", "media"] as const
export type CandidateSource = (typeof CANDIDATE_SOURCES)[number]
export const CANDIDATE_SOURCE_LABELS: Record<CandidateSource, string> = { map: "Mapa da campanha", material: "Material", media: "Biblioteca" }

/** Quem pode ver a imagem. Sem valor, ninguém conferiu ainda. */
export const EXPOSURES = ["master", "players"] as const
export type Exposure = (typeof EXPOSURES)[number]
export const EXPOSURE_LABELS: Record<Exposure | "unchecked", string> = { master: "Só mestre", players: "Pode ir aos jogadores", unchecked: "Não conferido" }

export const FINDING_KINDS = ["label", "secret-door", "text", "other"] as const
export type FindingKind = (typeof FINDING_KINDS)[number]
export const FINDING_LABELS: Record<FindingKind, string> = { label: "Rótulo ou número", "secret-door": "Porta ou área secreta", text: "Texto do mestre", other: "Outro segredo" }

export const PLACE_FAILURES = {
    missing: "O arquivo escolhido não está mais disponível. Escolha outra origem.",
    "too-large": "A imagem passa do limite de 8.192 px por lado e 32 megapixels. Recorte uma área menor.",
    unreadable: "Não foi possível abrir esta imagem ou página. Escolha outra origem.",
    storage: "O armazenamento não respondeu. Tente de novo.",
    unavailable: "A conferência por IA está desligada ou sem conexão. Confira a imagem à mão ou peça a quem administra o Dndicas para ver a etapa Detecção e conferência em Integrações › Agentes › Battlemaps.",
    limit: "O teto de custo autorizado foi atingido. Confira a imagem à mão ou autorize outro valor.",
    model: "O modelo da conferência mudou depois da autorização. Autorize de novo.",
    interrupted: "A conferência foi interrompida depois de enviada e pode ter sido cobrada. Peça de novo só se quiser pagar outra chamada.",
    answer: "A IA não devolveu uma conferência válida. Confira a imagem à mão ou peça de novo.",
    access: "O acesso à campanha mudou durante a preparação.",
    internal: "Algo deu errado nesta parte. Tente de novo.",
} as const
export type PlaceFailure = keyof typeof PLACE_FAILURES

export const PLACE_LIMITS = {
    /** Cenas por lote. */
    batch: 20,
    candidates: 8,
    covers: 60,
    findings: 40,
    attempts: 3,
    /** Maior lado da área desenhada de um PDF. */
    render: 4096,
    side: 8192,
    pixels: 32_000_000,
    /** Limites das imagens da biblioteca. */
    ambienceSide: 4096,
    ambienceBytes: 10 * 1024 * 1024,
    maxUsd: 50,
} as const

export const PLACE_ORIGIN = "campaign-scene-prep"
