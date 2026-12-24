/** Rótulos e limites da análise das sessões gravadas (DND-103). Módulo puro: tela e servidor. */

export const analysisLabels = {
    queued: "Análise na fila",
    running: "Analisando a sessão",
    review: "Pronta para revisão",
    partial: "Pronta com falhas",
    failed: "Falha na análise",
    disabled: "Análise não iniciada",
} as const
export type AnalysisStatus = keyof typeof analysisLabels
export const ACTIVE_ANALYSIS: AnalysisStatus[] = ["queued", "running"]

export const stageLabels = {
    facts: "Dados da mesa",
    digest: "Leitura da transcrição",
    recap: "Resumo",
    points: "Decisões, descobertas e ganchos",
    analysis: "Análise",
    feats: "Feitos",
    highlights: "Destaques para ilustrar",
    wiki: "Propostas para o diário",
    plan: "Comparação com o roteiro",
    state: "Situação atual",
    image: "Ilustração",
} as const
export type StageKind = keyof typeof stageLabels
export const STAGE_ORDER = Object.keys(stageLabels) as StageKind[]
/** `digest:3` → `digest`. */
export const stageKindOf = (key: string) => key.split(":")[0] as StageKind

/** Códigos fixos de falha por etapa (nunca a mensagem do provedor); só o mestre os recebe. */
export const analysisFailures = {
    timeout: "Tempo-limite esgotado",
    provider: "Falha do provedor de IA",
    invalid: "Resposta inválida do modelo",
    unavailable: "Agente indisponível",
    dependency: "Depende de uma etapa que falhou",
    limit: "O provedor recusou por limite de uso ou plano",
    stopped: "Pedido antigo que não chegou ao provedor",
    dispatched: "A geração falhou depois do envio ao provedor",
    reference: "Uma referência não está mais disponível",
    internal: "Falha interna",
} as const
export type AnalysisFailure = keyof typeof analysisFailures

/** O que a fala sustenta. Só `ocorreu` pode virar fato no diário. */
export const natureLabels = {
    ocorreu: "Aconteceu",
    intencao: "Plano ou intenção",
    hipotese: "Hipótese",
    fora: "Fora do jogo",
} as const
export type Nature = keyof typeof natureLabels
export const NATURES = Object.keys(natureLabels) as Nature[]

export const recapSections = {
    summary: "Resumo",
    decision: "Decisões",
    discovery: "Descobertas",
    consequence: "Consequências",
    encounter: "Encontros",
    mystery: "Mistérios",
    hook: "Ganchos",
    quest: "Missões",
    plan: "Planos e intenções",
} as const
export type RecapSection = keyof typeof recapSections

export const analysisSections = {
    character: "Personagens",
    relationship: "Relações",
    participation: "Participação",
    combat: "Combates",
} as const
export type AnalysisSection = keyof typeof analysisSections

/** Destaques sugeridos por sessão; quantos ganham imagem sozinhos vem da configuração do agente. */
export const MAX_HIGHLIGHTS = 6

export const itemStatusLabels = { pending: "Pendente", approved: "Aprovado", rejected: "Rejeitado" } as const
export type ItemStatus = keyof typeof itemStatusLabels

export const alertLabels = {
    evidence: "Sem evidência válida",
    ambiguous: "Mais de um registro possível",
    divergent: "Diverge do diário",
    changed: "O diário mudou depois da proposta",
    unpublished: "Cita alguém que os jogadores ainda não conhecem",
    secret: "Contém um apelido secreto",
    private: "Baseado em anotação privada",
} as const
export type AnalysisAlert = keyof typeof alertLabels
/** Pedem uma decisão: a proposta com um destes só é aprovada sozinha. */
export const BLOCKING_ALERTS: AnalysisAlert[] = ["evidence", "ambiguous", "divergent", "changed", "private"]

export const ANALYSIS_PLAYER_MESSAGE = "A análise desta sessão ainda não foi publicada."
