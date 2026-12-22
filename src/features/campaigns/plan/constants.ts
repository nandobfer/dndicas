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

/** Intenção do mestre. "Aconteceu" e "Agora" nunca são gravados aqui: vêm do diário publicado e de `currentNodeId`. */
export const PLAN_STATUSES = ["suggested", "prepared"] as const
export type PlanStatus = (typeof PLAN_STATUSES)[number]
export const PLAN_STATUS_LABELS: Record<PlanStatus, string> = { suggested: "Sugerido", prepared: "Preparado" }

export const PLAN_VERSION_KINDS = ["original", "manual", "auto", "restore"] as const
export type PlanVersionKind = (typeof PLAN_VERSION_KINDS)[number]
export const PLAN_VERSION_LABELS: Record<PlanVersionKind, string> = { original: "Plano original", manual: "Versão salva", auto: "Cópia automática", restore: "Antes de restaurar" }

export const PLAN_LIMITS = {
    nodes: 600,
    paths: 1200,
    arcs: 40,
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
    /** Versões que o mestre salvou com nome. */
    manualVersions: 100,
    /** Cópias automáticas guardadas; o original e as versões com nome não contam. */
    autoVersions: 50,
    /** Parado por mais que isto, a próxima edição guarda antes uma cópia. */
    idleMs: 10 * 60_000,
} as const
