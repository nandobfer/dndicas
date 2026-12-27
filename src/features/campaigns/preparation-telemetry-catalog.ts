import type { TelemetryOperationDef } from "@nandobfer/integracoes/telemetria"
import { ROUTE_ISSUES, ROUTE_KEYS } from "./session-routes/constants"
import type { CampaignResult } from "./telemetry-catalog"

/**
 * Operações medidas na Preparação (DND-147). Nomes estáveis: o Opex os associa às entregas de origem. Nada digitado, nenhum id,
 * nenhum título e nenhum caminho entram aqui. Início, fim e denominador de cada sinal: `aicontext/modules/preparation-telemetry.md`.
 */

/** Áreas da tela com tempo próprio até o conteúdo utilizável. */
export const PREPARATION_VIEWS = ["timeline", "network", "atlas", "calendar"] as const
export type PreparationView = (typeof PREPARATION_VIEWS)[number]
/** Faixas de elementos na tela. O número exato nunca sai do navegador. */
export const PREPARATION_SIZES = ["small", "medium", "large"] as const
export type PreparationSize = (typeof PREPARATION_SIZES)[number]
export const preparationSize = (elements: number): PreparationSize => (elements <= 50 ? "small" : elements <= 200 ? "medium" : "large")

const VIEW_LABELS: Record<PreparationView, string> = { timeline: "linha do tempo", network: "rede", atlas: "atlas", calendar: "calendário" }
const SIZE_LABELS: Record<PreparationSize, string> = { small: "até 50 elementos", medium: "de 51 a 200 elementos", large: "mais de 200 elementos" }
type OpenName = `preparation.${PreparationView}.open`
type InteractName = `preparation.${PreparationView}.interact_${PreparationSize}`

/** Espera percebida no navegador. A abertura pode falhar; a volta e a interação só existem quando terminam. */
export const PREPARATION_BROWSER_OPERATIONS: readonly (TelemetryOperationDef & { name: OpenName | InteractName | "preparation.scene.return" | "preparation.route.compare" })[] = [
    ...PREPARATION_VIEWS.map((view) => ({ name: `preparation.${view}.open` as const, feature: "preparation", side: "browser" as const, label: `Abrir a preparação: ${VIEW_LABELS[view]}`, outcomes: ["ok", "error"] as const })),
    { name: "preparation.scene.return", feature: "preparation", side: "browser", label: "Voltar à cena que estava aberta", outcomes: ["ok"] },
    /** Do clique até a comparação utilizável, uma vez por abertura (DND-175). */
    { name: "preparation.route.compare", feature: "preparation", side: "browser", label: "Comparar os caminhos de uma sessão", outcomes: ["ok", "error"] },
    ...PREPARATION_VIEWS.flatMap((view) =>
        PREPARATION_SIZES.map((size) => ({ name: `preparation.${view}.interact_${size}` as const, feature: "preparation", side: "browser" as const, label: `Interação mais lenta: ${VIEW_LABELS[view]}, ${SIZE_LABELS[size]}`, outcomes: ["ok"] as const })),
    ),
]

const run = ["ok", "refused", "error", "cancelled"] as const
/** Parte do trabalho se perdeu por falha técnica, e o resto vale. */
const parts = ["ok", "partial", "refused", "error", "cancelled"] as const
/** Trabalho que ninguém pode parar no meio. */
const unstoppable = ["ok", "refused", "error"] as const
/** Comando que só o mestre alcança: a falta de acesso é rara e conta como `refused`. */
const master = ["ok", "refused", "conflict", "error"] as const

/** Trabalho em segundo plano: do worker que assume até o estado final. A espera na fila é medida à parte. */
export const PREPARATION_RUNS = {
    "material.import": parts,
    "structure.run": run,
    /** Refazer um item só. Não é uma rodada nova. */
    "structure.redo": run,
    "chapter.run": run,
    "chapter.redo": run,
    "session.run": run,
    "session.redo": run,
    "cast.run": parts,
    /** Personagens preparados (DND-170): um por lote, e um por personagem. */
    "pregen.compose": run,
    "pregen.generate": parts,
    "placement.run": parts,
    "scene.prepare": run,
    "battlemap.run": unstoppable,
    "atlas.build": run,
    /** Sugestão de sinopse e estilo para o lobby (DND-171). */
    "presentation.suggest": run,
    "arcs.run": unstoppable,
    "coherence.run": run,
    "simulation.run": run,
    "divergence.run": unstoppable,
    "reconcile.run": unstoppable,
    "history.run": run,
    /** Sugestões da IA para o final da história (DND-173). */
    "story.propose": run,
    "adventure.run": run,
    "ready.run": parts,
    /** "Preparar one-shot" (DND-174): pede as outras e espera o mestre entre elas. */
    "oneshot.prepare": parts,
    /** As saídas de um encontro (DND-177). */
    "encounter.run": run,
    /** Um caminho de duração, ou as saídas de uma pista dele (DND-175). */
    "route.run": run,
} as const satisfies Record<string, readonly CampaignResult[]>
export type PreparationRun = keyof typeof PREPARATION_RUNS

export const PREPARATION_COMMANDS = {
    "material.open": unstoppable,
    "structure.approve": master,
    "chapter.apply": master,
    "cast.approve": master,
    "pregen.approve": master,
    "divergence.review": master,
    "reconcile.decide": master,
    /** Só parte do que podia ser aplicado naqueles lugares. O pedido recusado também conta aqui: ele não chega a dizer se era tudo. */
    "reconcile.apply_part": master,
    "reconcile.apply_all": ["ok"],
    "reconcile.undo": master,
    "plan.restore": master,
    "history.apply": master,
    "history.withdraw": master,
    "adventure.save": master,
    "adventure.start": master,
    /** "Jogar novamente com outro grupo" (DND-179): da confirmação até a campanha pronta, uma vez por operação. `partial`: concluiu com perda. */
    "adventure.replay": parts,
    /** Comparar o previsto com o tempo de mesa (DND-180), uma vez por abertura. `partial`: há cena jogada sem medição. */
    "adventure.timing": ["ok", "partial", "refused", "error"],
    "improvise.incorporate": master,
    /** A apresentação da aventura chegou ao convite e ao lobby. */
    "presentation.publish": master,
    /** O mestre escolheu o caminho de uma sessão. Escolher de novo o mesmo não conta. */
    "route.choose": master,
} as const satisfies Record<string, readonly CampaignResult[]>

/** Resultados publicados por operação: cada par é uma série. */
export const PREPARATION_SERVER_OPERATIONS = { ...PREPARATION_RUNS, ...PREPARATION_COMMANDS }
export type PreparationOperation = keyof typeof PREPARATION_SERVER_OPERATIONS

/** Faixas, em segundos, da execução e da espera na fila: uma rodada de IA pode levar horas. */
export const PREPARATION_BUCKETS = [0.25, 1, 5, 15, 60, 300, 900, 3_600, 14_400] as const
/** Do primeiro pedido de ajustes até zerar o que ele pediu (decisão D3 do dono, 25/12/2026): de 1 minuto a 30 dias. */
export const RECONCILE_CYCLE_BUCKETS = [60, 600, 3_600, 21_600, 86_400, 259_200, 604_800, 2_592_000] as const

/** Do clique em "Preparar one-shot" até a Conferência utilizável (DND-174): inclui a espera do mestre, então vai de 1 minuto a 30 dias. */
export const ONE_SHOT_BUCKETS = RECONCILE_CYCLE_BUCKETS

/** O pedido veio sozinho, junto com outros, ou o próprio servidor começou o trabalho depois de uma mudança. */
export const PREPARATION_SCOPES = ["one", "batch", "auto"] as const
export type PreparationScope = (typeof PREPARATION_SCOPES)[number]
/** Como cada trabalho pode ser pedido. Cada trabalho conta um, e um lote de cinco conta cinco: é a mesma unidade dos desfechos. */
export const PREPARATION_REQUESTS = {
    /** `batch`: arquivo de dentro de um ZIP. */
    "material.import": ["one", "batch"],
    "structure.run": ["one"],
    "structure.redo": ["one"],
    "chapter.run": ["one", "batch"],
    "chapter.redo": ["one"],
    "session.run": ["one", "batch"],
    "session.redo": ["one"],
    "cast.run": ["one", "batch"],
    "pregen.compose": ["one"],
    "pregen.generate": ["one", "batch"],
    "placement.run": ["one", "batch", "auto"],
    "scene.prepare": ["one", "batch"],
    "battlemap.run": ["one"],
    "atlas.build": ["one", "auto"],
    "arcs.run": ["one", "auto"],
    "coherence.run": ["one"],
    "simulation.run": ["one"],
    "divergence.run": ["one", "auto"],
    "reconcile.run": ["one", "batch"],
    "history.run": ["one"],
    "story.propose": ["one"],
    "adventure.run": ["one"],
    "ready.run": ["one"],
    "oneshot.prepare": ["one"],
    "presentation.suggest": ["one"],
    "encounter.run": ["one"],
    "route.run": ["one"],
} as const satisfies Record<PreparationRun, readonly PreparationScope[]>
/**
 * Por que um trabalho voltou a andar. `interrupted`: o servidor caiu, e outro assumiu. `automatic`: a tentativa falhou e outra foi marcada,
 * sem desfecho. `master`: o mestre mandou continuar o que tinha falhado ou parado, e o trabalho terá outro desfecho.
 */
export const PREPARATION_RESUMES = ["interrupted", "automatic", "master"] as const
export type PreparationResume = (typeof PREPARATION_RESUMES)[number]

export const PREPARATION_FAILURES = ["provider", "timeout", "limit", "invalid", "access", "internal"] as const
export type PreparationFailure = (typeof PREPARATION_FAILURES)[number]
/** Código interno de falha → categoria publicada. `refused`: o pedido não podia ser atendido, e repetir igual não adianta. */
const CODES: Record<string, { category: PreparationFailure; refused?: true }> = {
    provider: { category: "provider" },
    rejected: { category: "provider" },
    "link-unavailable": { category: "provider" },
    timeout: { category: "timeout" },
    "provider-limit": { category: "limit" },
    limit: { category: "limit" },
    length: { category: "limit" },
    oversize: { category: "limit" },
    size: { category: "limit", refused: true },
    "too-large": { category: "limit", refused: true },
    "too-long": { category: "limit", refused: true },
    estimate: { category: "limit", refused: true },
    space: { category: "limit", refused: true },
    invalid: { category: "invalid" },
    contract: { category: "invalid" },
    unreadable: { category: "invalid" },
    answer: { category: "invalid" },
    corrupted: { category: "invalid", refused: true },
    password: { category: "invalid", refused: true },
    unsupported: { category: "invalid", refused: true },
    empty: { category: "invalid", refused: true },
    /** O arquivo chegou com outro tamanho. */
    incomplete: { category: "invalid", refused: true },
    duplicate: { category: "invalid", refused: true },
    "link-blocked": { category: "invalid", refused: true },
    source: { category: "invalid", refused: true },
    missing: { category: "invalid", refused: true },
    /** Espera o mestre conferir textos. */
    review: { category: "invalid", refused: true },
    model: { category: "invalid", refused: true },
    /** O que o pedido usava mudou enquanto ele rodava. */
    changed: { category: "invalid", refused: true },
    cycle: { category: "invalid", refused: true },
    access: { category: "access", refused: true },
    unavailable: { category: "access" },
    /** O servidor caiu depois do envio. */
    interrupted: { category: "internal" },
}
export const preparationFailure = (code: string | null | undefined): { category: PreparationFailure; refused?: true } => CODES[code ?? ""] ?? { category: "internal" }

/**
 * O que cada área conta além do resultado. `created` e `reused`: recursos que a rodada criou ou aproveitou. `deduplicated`: repetição
 * evitada. `preserved`: item travado ou protegido que ficou como estava. `new`: divergência que a análise anterior não tinha.
 * `kept`: o que continuou como estava ao desfazer ou restaurar. `taken` e `left`: da versão escolhida ao jogar novamente, o que foi e o que ficou.
 * `resolved`, `skipped` e `remaining`: numa rodada de "Preparar tudo", o que ela resolveu, o que não conseguiu e o que a sessão ainda pede.
 * `measured` e `unmeasured`: cenas jogadas, com e sem duração comparável, numa abertura da comparação de durações.
 */
export const PREPARATION_ITEMS = {
    materials: ["created", "reused", "deduplicated"],
    structure: ["created", "reused"],
    chapters: ["created", "reused"],
    sessions: ["created", "reused"],
    cast: ["created", "reused"],
    pregens: ["created"],
    scenes: ["created", "reused"],
    divergence: ["new"],
    reconcile: ["preserved", "kept"],
    history: ["created", "kept"],
    conclusion: ["created"],
    adventure: ["created"],
    replay: ["taken", "left"],
    timing: ["measured", "unmeasured"],
    ready: ["resolved", "skipped", "remaining"],
} as const
export type PreparationArea = keyof typeof PREPARATION_ITEMS
export type PreparationItem<A extends PreparationArea = PreparationArea> = (typeof PREPARATION_ITEMS)[A][number]

/** O que o mestre fez com uma sugestão. Só a decisão explícita conta: a que ficou parada não vira descarte. */
export const PREPARATION_DECISIONS = ["accepted", "adjusted", "discarded"] as const
export type PreparationDecision = (typeof PREPARATION_DECISIONS)[number]
export const PREPARATION_SUGGESTIONS = ["structure", "chapters", "sessions", "cast", "pregens", "divergence", "reconcile", "history", "conclusion", "timing"] as const satisfies readonly PreparationArea[]
export type SuggestionArea = (typeof PREPARATION_SUGGESTIONS)[number]

/** Depois de rever a duração de uma cena (DND-180), a vez seguinte ficou mais perto da estimativa nova, na mesma distância ou mais longe do que da antiga. */
export const PREPARATION_TIMING_OUTCOMES = ["closer", "same", "farther"] as const
export type TimingOutcome = (typeof PREPARATION_TIMING_OUTCOMES)[number]

/** Como a one-shot coube no tempo previsto ao fim de cada rodada (DND-169). As situações são as de `format/budget.ts`. */
export const PREPARATION_FIT_AREAS = ["structure", "chapters"] as const satisfies readonly PreparationArea[]
export type FitArea = (typeof PREPARATION_FIT_AREAS)[number]

/** Caminhos de duração (DND-175): qual foi escolhido, e o que cada proposta gravada da IA deixou em aberto. */
export const PREPARATION_ROUTES = ROUTE_KEYS
export const PREPARATION_ROUTE_ISSUES = ROUTE_ISSUES

/** Como terminou a extração do conteúdo e a classificação pela IA, por tipo de material. A desistência não tem tipo: fica só em `material.import`. */
export const MATERIAL_STAGES = { extraction: ["ok", "partial", "refused", "error"], classification: ["ok", "error"] } as const satisfies Record<string, readonly CampaignResult[]>

const MB = 1024 * 1024
export const MATERIAL_SIZES = ["1mb", "10mb", "50mb", "200mb"] as const
/** Faixa fixa que contém o arquivo. O tamanho exato não é publicado. */
export const materialSize = (bytes: number): (typeof MATERIAL_SIZES)[number] => (bytes <= MB ? "1mb" : bytes <= 10 * MB ? "10mb" : bytes <= 50 * MB ? "50mb" : "200mb")

export const PREPARATION_AI_AREAS = ["materials", "structure", "chapters", "sessions", "cast", "pregens", "placement", "divergence", "arcs", "coherence", "reconcile", "atlas", "history", "conclusion", "scenes", "battlemaps", "presentation", "encounters", "routes"] as const
/** Origem gravada em `ai_consumption_logs` → área publicada. `campaign-image` já é contada em Campanhas e não entra aqui. */
export const PREPARATION_AI_ORIGINS: Partial<Record<string, (typeof PREPARATION_AI_AREAS)[number]>> = {
    "campaign-material-reading": "materials",
    "campaign-material-transcription": "materials",
    "campaign-material-review": "materials",
    "campaign-structure": "structure",
    "campaign-entity-linking": "structure",
    "campaign-chapters": "chapters",
    "campaign-sessions": "sessions",
    "campaign-cast": "cast",
    "campaign-pregens": "pregens",
    "campaign-pregen-image": "pregens",
    "campaign-cast-placement": "placement",
    "campaign-divergences": "divergence",
    "campaign-arcs": "arcs",
    "campaign-coherence": "coherence",
    "campaign-reconcile": "reconcile",
    "campaign-atlas": "atlas",
    "campaign-history": "history",
    "campaign-conclusion": "conclusion",
    "campaign-scene-prep": "scenes",
    "campaign-scene-description": "scenes",
    "campaign-presentation": "presentation",
    "campaign-encounters": "encounters",
    "campaign-routes": "routes",
    "campaign-battlemap-plan": "battlemaps",
    "campaign-battlemap-repair": "battlemaps",
    "campaign-battlemap-image": "battlemaps",
    "campaign-battlemap-detection": "battlemaps",
    "campaign-battlemap-review": "battlemaps",
    "campaign-battlemap-walls": "battlemaps",
}

/** Quando a rodada começou a ser executada, gravado no próprio documento para a retomada não zerar a conta. */
export interface Metered {
    round: number | string
    at: number
}
