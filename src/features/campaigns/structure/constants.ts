import type { JournalEntryKind } from "../journal/constants"
import type { PlanKind } from "../plan/constants"

/** Estruturação da campanha a partir dos materiais e da ideia do mestre (DND-128). Tudo é proposta até ele aprovar. */

/** `faithful` só organiza o que está nas fontes; `free` pode inventar à vontade, sempre marcado como sugestão. */
export const STRUCTURE_FREEDOMS = ["faithful", "balanced", "free"] as const
export type StructureFreedom = (typeof STRUCTURE_FREEDOMS)[number]
export const STRUCTURE_FREEDOM_LABELS: Record<StructureFreedom, string> = { faithful: "Fiel", balanced: "Equilibrada", free: "Livre" }

/** De onde veio um trecho: citação conferida num material, algo que o mestre escreveu ou sugestão da IA. */
export const STRUCTURE_ORIGINS = ["material", "master", "ai"] as const
export type StructureOrigin = (typeof STRUCTURE_ORIGINS)[number]
export const STRUCTURE_ORIGIN_LABELS: Record<StructureOrigin, string> = { material: "Do material", master: "Seu", ai: "Sugestão da IA" }

/** Partes da história; `ending` fica à parte porque pode haver várias. */
export const STORY_SECTIONS = ["synopsis", "premise", "context", "tone", "conflict"] as const
export type StorySection = (typeof STORY_SECTIONS)[number]
export const STORY_SECTION_LABELS: Record<StorySection, string> = { synopsis: "Sinopse", premise: "Premissa", context: "Contexto", tone: "Tom", conflict: "Conflito central" }

/** Fichas preliminares: na aprovação viram entradas do diário só do mestre. */
export const SHEET_KINDS = ["npc", "faction", "location", "item", "quest"] as const satisfies readonly JournalEntryKind[]
export type SheetKind = (typeof SHEET_KINDS)[number]
export const ROUTE_KINDS = ["chapter", "milestone"] as const satisfies readonly PlanKind[]
export type RouteKind = (typeof ROUTE_KINDS)[number]

export const STRUCTURE_KINDS = ["story", "ending", "arc", ...ROUTE_KINDS, ...SHEET_KINDS] as const
export type StructureKind = (typeof STRUCTURE_KINDS)[number]
export const STRUCTURE_KIND_LABELS: Record<StructureKind, string> = {
    story: "História",
    ending: "Desfecho",
    arc: "Arco",
    chapter: "Capítulo",
    milestone: "Marco",
    npc: "NPC",
    faction: "Facção",
    location: "Local",
    item: "Item",
    quest: "Missão",
}
export const isSheet = (kind: string): kind is SheetKind => (SHEET_KINDS as readonly string[]).includes(kind)

/** Momentos que uma one-shot precisa ter (DND-169). */
export const MILESTONE_BEATS = ["opening", "decision", "climax", "conclusion"] as const
export type MilestoneBeat = (typeof MILESTONE_BEATS)[number]
export const MILESTONE_BEAT_LABELS: Record<MilestoneBeat, string> = { opening: "Abertura", decision: "Decisão", climax: "Clímax", conclusion: "Conclusão" }
/** Sem eles a aventura não começa ou não termina: nunca ficam para "se der tempo". */
export const isEssentialBeat = (beat: MilestoneBeat | null | undefined) => beat === "opening" || beat === "climax" || beat === "conclusion"

/** O que a fonte tem e a one-shot não usa inteiro: resumido para caber, guardado para outra hora ou, sem a IA dizer nada, não usado. */
export const AI_CUT_KINDS = ["condensed", "reserved"] as const
export const CUT_KINDS = [...AI_CUT_KINDS, "unused"] as const
export type CutKind = (typeof CUT_KINDS)[number]
export const CUT_KIND_LABELS: Record<CutKind, string> = { condensed: "Condensado", reserved: "Reservado", unused: "Não usado" }

export const STRUCTURE_ITEM_STATUSES = ["pending", "approved", "rejected"] as const
export type StructureItemStatus = (typeof STRUCTURE_ITEM_STATUSES)[number]

/** `reference`: a IA citou algo que não existe; `gone`: saiu das fontes, mas o mestre já tinha mexido. */
export const STRUCTURE_ALERTS = ["reference", "gone"] as const
export type StructureAlert = (typeof STRUCTURE_ALERTS)[number]

/** `canceled`: o mestre parou; o que já tinha sido lido fica guardado e não é pago de novo. */
export const STRUCTURE_STATES = ["running", "ready", "failed", "canceled"] as const
export type StructureState = (typeof STRUCTURE_STATES)[number]

/** Etapas na ordem em que o mestre as vê. */
export const STRUCTURE_STAGES = ["read", "survey", "unify", "foundation", "cast", "outline", "milestones", "cover", "check"] as const
export type StructureStage = (typeof STRUCTURE_STAGES)[number]
export const STRUCTURE_STAGE_LABELS: Record<StructureStage, string> = {
    read: "Lendo os materiais",
    survey: "Levantando quem e o que aparece",
    unify: "Juntando nomes repetidos",
    foundation: "Escrevendo a história",
    cast: "Montando o elenco",
    outline: "Organizando os capítulos",
    milestones: "Definindo os marcos",
    cover: "Completando o que faltou",
    check: "Conferindo tudo",
}

/** Motivos fixos de falha: a mensagem do provedor nunca aparece. */
export const STRUCTURE_FAILURES = {
    unavailable: "O Estruturador de campanhas está desligado ou sem conexão. Peça a quem administra o Dndicas para conferir em Integrações › Agentes.",
    provider: "O serviço de IA falhou. Tente de novo: o que já ficou pronto é aproveitado.",
    timeout: "A IA demorou demais. Tente de novo: o que já ficou pronto é aproveitado.",
    length: "A resposta da IA veio cortada, mesmo com o pedido no menor tamanho. Tente de novo ou peça a quem administra o Dndicas para aumentar o limite de resposta do Estruturador de campanhas.",
    size: "Há informação demais para o modelo do Estruturador de campanhas ler de uma vez. Nada foi descartado: peça a quem administra o Dndicas para escolher um modelo com contexto maior.",
    invalid: "A IA respondeu de um jeito que não dá para usar. Tente de novo.",
    interrupted: "A IA recebeu o pedido, mas a resposta se perdeu ou não deu para usar. Ele pode ter sido cobrado, e tentar de novo pode gerar outra cobrança.",
    access: "A estruturação parou porque a campanha foi arquivada ou o acesso mudou.",
    empty: "Os materiais escolhidos não têm texto lido e não há uma ideia escrita. Escolha outro material ou escreva uma ideia.",
    internal: "Algo deu errado. Tente de novo.",
} as const
export type StructureFailure = keyof typeof STRUCTURE_FAILURES

export const STRUCTURE_LIMITS = {
    idea: 12_000,
    houseRules: 8000,
    guidance: 1000,
    materials: 40,
    title: 140,
    /** Texto da fonte, de cada lado da citação, usado na conferência do modo Fiel. */
    evidence: 400,
    /** Um trecho com a sua origem. */
    segment: 3000,
    segments: 40,
    /** Texto de uma ficha: o diário aceita 20 mil, e sobra espaço para os links e a missão. O que passa vai para outra ficha. */
    sheet: 16_000,
    refs: 6,
    quote: 400,
    clauses: 20,
    involved: 40,
    relations: 30,
    aliases: 12,
    steps: 12,
    step: 200,
    reward: 1000,
    chapters: 40,
    endings: 8,
    arcs: 12,
    /** Máximo por pedido: chegando nele, outro pedido traz os que faltam. */
    milestones: 6,
    cast: 150,
    facts: 80,
    contradictions: 20,
    /** Trechos condensados e reservados por pedido: chegando nele, outro pedido traz os que faltam. */
    cuts: 30,
    level: 20,
    /** Itens decididos de uma vez na revisão. */
    batch: 2000,
    /** Texto do diário enviado para identificar quem é citado. */
    identify: 20_000,
} as const
