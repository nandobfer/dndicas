/** Caminhos de duração de uma sessão (DND-175): o mesmo roteiro mais curto ou mais longo. Nada daqui chega aos jogadores. */

export const ROUTE_KEYS = ["essential", "planned", "extended"] as const
export type RouteKey = (typeof ROUTE_KEYS)[number]
/** O Planejado é o próprio roteiro: não tem diferenças a gravar. */
export const EDITABLE_ROUTES = ["essential", "extended"] as const satisfies readonly RouteKey[]
export type EditableRoute = (typeof EDITABLE_ROUTES)[number]
export const isEditableRoute = (key: RouteKey): key is EditableRoute => key !== "planned"

export const ROUTE_LABELS: Record<RouteKey, string> = { essential: "Essencial", planned: "Planejado", extended: "Estendido" }
export const ROUTE_HINTS: Record<RouteKey, string> = {
    essential: "O mínimo para a história fazer sentido numa noite curta.",
    planned: "O roteiro como você o escreveu.",
    extended: "O mesmo roteiro com espaço para mais cenas.",
}

export const SCENE_MODES = ["keep", "condense", "expand", "skip"] as const
export type SceneMode = (typeof SCENE_MODES)[number]
/** `new`: cena que só existe no Estendido. */
export type RouteMode = SceneMode | "new"
export const ROUTE_MODE_LABELS: Record<RouteMode, string> = { keep: "Mantida", condense: "Condensada", expand: "Ampliada", skip: "Pulada", new: "Nova" }

export const ROUTE_ISSUES = ["empty", "clue", "depends", "required", "single", "elsewhere", "duration", "transition", "resource", "time", "changed"] as const
export type RouteIssueKind = (typeof ROUTE_ISSUES)[number]

export const CLUE_LOCKED = "Esta pista está bloqueada no roteiro e não muda de cena. Mantenha a cena em que ela é descoberta ou desbloqueie a pista."

export const ROUTE_LIMITS = {
    text: 1500,
    title: 160,
    summary: 1000,
    /** Cenas novas do Estendido. */
    extras: 6,
    involved: 12,
    minutes: 1440,
    /** Sugestões da IA para levar uma pista. */
    options: 4,
} as const

/** Parte da duração planejada em cada caminho, ajustável pelo mestre. */
const SHARES: Record<EditableRoute, number> = { essential: 0.5, extended: 1.25 }
const STEP = 15
/** De quanto tempo cada caminho parte. Sem duração prevista, o mestre diz. */
export const routeTarget = (key: EditableRoute, planned: number | null) => (planned === null ? null : Math.min(ROUTE_LIMITS.minutes, Math.max(STEP, Math.round((planned * SHARES[key]) / STEP) * STEP)))

export const ROUTE_FAILURES = {
    unavailable: "A IA de estruturação não está disponível agora. Você pode montar os caminhos à mão.",
    provider: "A IA não respondeu. Tente de novo.",
    timeout: "A IA demorou demais para responder. Tente de novo.",
    invalid: "A resposta da IA não pôde ser usada. Tente de novo.",
    size: "O roteiro é grande demais para um pedido só. Monte este caminho à mão ou divida a sessão.",
    interrupted: "O pedido foi interrompido. Peça de novo.",
    access: "O pedido parou porque a campanha, a sessão ou o seu acesso mudou.",
    failed: "Não foi possível concluir. Tente de novo.",
} as const
export type RouteFailure = keyof typeof ROUTE_FAILURES
