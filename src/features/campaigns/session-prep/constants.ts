import { STRUCTURE_FAILURES, type StructureFailure } from "../structure/constants"

/** Preparação de sessões (DND-130): cada sessão pedida ganha um roteiro que o mestre edita e usa para conduzir. Nada daqui chega aos jogadores. */

/** Textos do roteiro. `sceneId` nulo: da sessão inteira. */
export const TEXT_BLOCKS = ["recap", "resume", "opening", "aloud", "development", "notes", "pace", "alternative", "spotlight", "ending", "hook"] as const
export type TextBlockKind = (typeof TEXT_BLOCKS)[number]
export const PREP_BLOCKS = [...TEXT_BLOCKS, "npc", "clue", "encounter", "reward"] as const
export type PrepBlockKind = (typeof PREP_BLOCKS)[number]
export const PREP_BLOCK_LABELS: Record<PrepBlockKind, string> = {
    recap: "Recapitulação",
    resume: "De onde o grupo parte",
    opening: "Abertura",
    aloud: "Leitura em voz alta",
    development: "Desenvolvimento",
    notes: "Notas privadas",
    pace: "Ritmo",
    alternative: "Alternativa",
    spotlight: "Oportunidade de personagem",
    ending: "Encerramento",
    hook: "Gancho",
    npc: "NPC",
    clue: "Pista ou segredo",
    encounter: "Encontro",
    reward: "Recompensa ou documento",
}
export const isTextBlock = (kind: PrepBlockKind): kind is TextBlockKind => (TEXT_BLOCKS as readonly string[]).includes(kind)

/** Onde cada tipo pode ficar. */
export const SESSION_BLOCKS = ["recap", "resume", "opening", "notes", "spotlight", "ending", "hook"] as const satisfies readonly PrepBlockKind[]
export const SCENE_BLOCKS = ["aloud", "development", "npc", "clue", "encounter", "reward", "pace", "alternative", "spotlight", "notes"] as const satisfies readonly PrepBlockKind[]
export const fitsPlace = (kind: PrepBlockKind, scene: boolean) => ((scene ? SCENE_BLOCKS : SESSION_BLOCKS) as readonly PrepBlockKind[]).includes(kind)
/** O que vem antes das cenas; o resto da sessão fica depois delas. */
export const START_BLOCKS: ReadonlySet<PrepBlockKind> = new Set(["recap", "resume", "opening"])
/** Lidos aos jogadores: nunca recebem segredo. */
export const ALOUD_BLOCKS: ReadonlySet<PrepBlockKind> = new Set(["recap", "aloud"])

export const SCENE_TYPES = ["social", "exploration", "investigation", "combat", "transition"] as const
export type SceneType = (typeof SCENE_TYPES)[number]
export const SCENE_TYPE_LABELS: Record<SceneType, string> = { social: "Social", exploration: "Exploração", investigation: "Investigação", combat: "Combate", transition: "Passagem" }
export const ENCOUNTER_TYPES = ["social", "exploration", "investigation", "combat"] as const satisfies readonly SceneType[]
export type EncounterType = (typeof ENCOUNTER_TYPES)[number]

/** `reference`: a IA citou algo que não existe; `ambiguous`: há mais de um registro com o nome; `single`: só um caminho leva à pista; `scene`: há mais de uma cena com o nome que a IA deu. */
export const PREP_ALERTS = ["reference", "ambiguous", "single", "scene"] as const
export type PrepAlert = (typeof PREP_ALERTS)[number]

/** Etapas na ordem em que o mestre as vê. */
export const PREP_STAGES = ["scope", "outline", "scene", "frame", "check"] as const
export type PrepStage = (typeof PREP_STAGES)[number]
export const PREP_STAGE_LABELS: Record<PrepStage, string> = {
    scope: "Lendo o trecho",
    outline: "Montando as cenas",
    scene: "Escrevendo as cenas",
    frame: "Escrevendo começo e fim",
    check: "Conferindo com as fontes",
}

/** `deepen` acrescenta detalhes, `alternative` escreve outra versão ao lado e `redo` escreve de novo. */
export const PREP_REWRITES = ["redo", "deepen", "alternative"] as const
export type PrepRewrite = (typeof PREP_REWRITES)[number]
export const PREP_REWRITE_LABELS: Record<PrepRewrite, string> = { redo: "Refazer", deepen: "Aprofundar", alternative: "Pedir alternativa" }

export const PREP_VERSION_KINDS = ["auto", "manual", "restore", "play", "reconcile"] as const
export type PrepVersionKind = (typeof PREP_VERSION_KINDS)[number]
export const PREP_VERSION_LABELS: Record<PrepVersionKind, string> = { auto: "Cópia automática", manual: "Versão salva", restore: "Antes de restaurar", play: "Usada na partida", reconcile: "Antes dos ajustes" }

export const PREP_FAILURES: Record<StructureFailure, string> = {
    ...STRUCTURE_FAILURES,
    access: "A preparação parou porque a campanha foi arquivada, a sessão saiu do plano ou já aconteceu, ou o acesso mudou.",
    empty: "Não há nada para preparar nesta sessão. Escreva um resumo dela ou uma orientação.",
}

export const PREP_LIMITS = {
    /** Sessões preparadas de uma vez. */
    batch: 10,
    guidance: 2000,
    title: 160,
    text: 6000,
    field: 1500,
    row: 600,
    scenes: 10,
    /** Pistas por pedido: chegando ao máximo, outro pedido traz as que faltam. */
    clues: 10,
    /** Blocos numa cena, ou da própria sessão. */
    blocks: 30,
    participants: 12,
    count: 99,
    ways: 6,
    checks: 8,
    items: 12,
    /** Formas independentes de chegar a uma pista importante. */
    routes: 2,
    links: 12,
    versionName: 80,
    manualVersions: 30,
    autoVersions: 30,
    idleMs: 10 * 60_000,
} as const
