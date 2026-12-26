/** Linha do tempo da campanha (DND-126): o roteiro que o mestre planeja. Nada daqui chega aos jogadores. */

export const PLAN_KINDS = ["chapter", "session", "scene", "event", "milestone"] as const
export type PlanKind = (typeof PLAN_KINDS)[number]

export const PLAN_KIND_LABELS: Record<PlanKind, string> = { chapter: "Capítulo", session: "Sessão", scene: "Cena", event: "Acontecimento", milestone: "Marco" }
export const PLAN_KIND_PLURALS: Record<PlanKind, string> = { chapter: "capítulos", session: "sessões", scene: "cenas", event: "acontecimentos", milestone: "marcos" }

/** Onde cada tipo pode ficar; `null` é a raiz do plano. */
export const PLAN_PARENTS: Record<PlanKind, readonly (PlanKind | null)[]> = {
    chapter: [null],
    session: ["chapter"],
    scene: ["session", "chapter"],
    event: ["scene", "session", "chapter"],
    milestone: ["session", "chapter"],
}
export const childKindsOf = (kind: PlanKind | null) => PLAN_KINDS.filter((child) => PLAN_PARENTS[child].includes(kind))

/** Intenção do mestre. "Aconteceu" e "Agora" nunca são gravados aqui: vêm do diário e de `currentNodeId`. */
export const PLAN_STATUSES = ["suggested", "prepared"] as const
export type PlanStatus = (typeof PLAN_STATUSES)[number]
export const PLAN_STATUS_LABELS: Record<PlanStatus, string> = { suggested: "Sugerido", prepared: "Preparado" }

/** O que um capítulo preparado diz (DND-129), na ordem em que se lê. `together`, `spotlight` e `partial` são da one-shot (DND-169). */
export const PLAN_SECTIONS = ["opening", "together", "goal", "conflict", "spotlight", "situation", "role", "revelation", "success", "partial", "failure", "future"] as const
export type PlanSection = (typeof PLAN_SECTIONS)[number]
export const PLAN_SECTION_LABELS: Record<PlanSection, string> = { opening: "Situação inicial", together: "Por que agir juntos", goal: "Objetivos", conflict: "Conflitos", spotlight: "Chance para cada personagem", situation: "Situações", role: "Quem e o que participa", revelation: "Descobertas", success: "Se der certo", partial: "Se der certo só em parte", failure: "Se der errado", future: "O que vem depois" }

/** Tamanho estimado de uma sessão quando o mestre não disse quanto ela dura: nunca vira horas na tela. */
export const SESSION_SIZES = ["short", "medium", "long"] as const
export type SessionSize = (typeof SESSION_SIZES)[number]
export const SESSION_SIZE_LABELS: Record<SessionSize, string> = { short: "Curta", medium: "Média", long: "Longa" }

/** `play`: o plano como estava quando uma partida o usou (DND-133). `import`: antes da reconstrução do histórico (DND-145). `reconcile`: antes de ajustar a preparação ao que foi jogado (DND-134). Como o original e as com nome, nunca saem sozinhas. */
export const PLAN_VERSION_KINDS = ["original", "manual", "auto", "restore", "play", "import", "reconcile"] as const
export type PlanVersionKind = (typeof PLAN_VERSION_KINDS)[number]
export const PLAN_VERSION_LABELS: Record<PlanVersionKind, string> = { original: "Plano original", manual: "Versão salva", auto: "Cópia automática", restore: "Antes de restaurar", play: "Usado em jogo", import: "Antes da reconstrução", reconcile: "Antes dos ajustes" }

/** Como a aventura termina (DND-169). Só a one-shot separa os desfechos. */
export const ENDING_OUTCOMES = ["victory", "partial", "defeat"] as const
export type EndingOutcome = (typeof ENDING_OUTCOMES)[number]
export const ENDING_OUTCOME_LABELS: Record<EndingOutcome, string> = { victory: "Vitória", partial: "Sucesso parcial", defeat: "Derrota" }

export const PLAN_LIMITS = {
    nodes: 600,
    paths: 1200,
    arcs: 80,
    /** Marcos e oportunidades de um arco (DND-141). */
    steps: 40,
    opportunities: 30,
    title: 160,
    text: 4000,
    label: 120,
    /** História da campanha (DND-128): cada parte e a lista de desfechos possíveis. */
    story: 8000,
    endings: 12,
    level: 20,
    involved: 40,
    groups: 10,
    requires: 30,
    clauses: 20,
    commands: 200,
    facts: 300,
    versionName: 80,
    /** Capítulo preparado (DND-129): blocos (só uma trava contra abuso; uma rodada da IA propõe até 60 e as seguintes somam), texto de cada um e as formas de resolver uma situação ou chegar a uma descoberta. */
    blocks: 150,
    /** Todo o texto dos blocos de um capítulo, que é o limite de verdade: 40 capítulos cheios ainda cabem no documento do plano. */
    brief: 100_000,
    block: 2000,
    ways: 6,
    way: 500,
    /** Situações e marcos previstos numa sessão, e a maior duração que ela aceita. */
    covers: 60,
    minutes: 1440,
    /** Versões que o mestre salvou com nome. */
    manualVersions: 100,
    /** Cópias automáticas guardadas; o original e as versões com nome não contam. */
    autoVersions: 50,
    /** Parado por mais que isto, a próxima edição guarda antes uma cópia. */
    idleMs: 10 * 60_000,
} as const
