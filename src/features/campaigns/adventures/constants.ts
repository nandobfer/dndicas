/** Biblioteca de aventuras (DND-146): preparação guardada para começar outras campanhas ou levar trechos a uma que já existe. */

/** Ausente nas campanhas de antes da DND-146, que são todas `campaign`. */
export const CAMPAIGN_KINDS = ["campaign", "adventure"] as const
export type CampaignKind = (typeof CAMPAIGN_KINDS)[number]

/** `original`: como a preparação era antes do jogo. `prepared`: a de agora, sem o que o grupo viveu. */
export const COPY_VERSIONS = ["original", "prepared"] as const
export type CopyVersion = (typeof COPY_VERSIONS)[number]
export const COPY_VERSION_LABELS: Record<CopyVersion, string> = { original: "Versão original", prepared: "Preparação revisada" }

export const COPY_TARGETS = ["adventure", "campaign", "existing"] as const
export type CopyTargetKind = (typeof COPY_TARGETS)[number]

export const COPY_STATES = ["running", "ready", "failed", "canceled"] as const
export type CopyState = (typeof COPY_STATES)[number]

/** Etapas na ordem em que o mestre as vê. */
export const COPY_STAGES = ["read", "files", "heavy", "finish"] as const
export type CopyStage = (typeof COPY_STAGES)[number]
export const COPY_STAGE_LABELS: Record<CopyStage, string> = {
    read: "Separando a preparação",
    files: "Copiando os arquivos",
    heavy: "Copiando a leitura dos materiais",
    finish: "Concluindo",
}

/** Motivos fixos de falha: a mensagem do armazenamento ou do banco nunca aparece. */
export const COPY_FAILURES = {
    access: "A cópia parou porque a campanha de destino foi arquivada ou o acesso a uma delas mudou.",
    storage: "O armazenamento não respondeu. Tente de novo: os arquivos já copiados são aproveitados.",
    missing: "Um arquivo da origem não existe mais. Confira os mapas e as imagens dela e tente de novo.",
    space: "Não há espaço suficiente na campanha de destino. Deixe materiais de fora ou libere espaço.",
    limit: "O que foi escolhido não cabe na campanha de destino. Escolha menos itens.",
    changed: "O plano da campanha de destino mudou várias vezes durante a cópia. Tente de novo.",
    cycle: "O que foi escolhido cria, no plano da campanha de destino, uma exigência que nunca seria cumprida. Traga junto o caminho que ficou de fora ou mude uma delas no plano e tente de novo:",
    internal: "Algo deu errado na cópia. Tente de novo.",
} as const
export type CopyFailure = keyof typeof COPY_FAILURES
/** Repetir sem mudar a escolha não adianta. */
export const FINAL_COPY_FAILURES: readonly CopyFailure[] = ["access", "missing", "space", "limit", "cycle"]

export const COPY_LIMITS = {
    /** O mesmo teto do nome de uma campanha. */
    name: 80,
    /** Itens escolhidos um a um; acima disso, o mestre leva o capítulo inteiro. */
    picks: 1000,
    party: 12,
    /** Cópias da mesma pessoa andando ao mesmo tempo. */
    running: 3,
    /** Encontros por página em "Ajustar para este grupo". */
    encounters: 10,
    /** Documentos que entram numa campanha existente, todos na mesma transação. */
    existingDocs: 4000,
    /** Documentos por gravação. */
    batch: 200,
    attempts: 5,
    /** Posse do trabalhador: vencida, outro retoma. */
    leaseMs: 120_000,
} as const
