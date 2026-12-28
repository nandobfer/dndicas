/** Diário das campanhas com mestre humano (DND-102): tipos de entrada, situações, abas e limites. */

export const JOURNAL_ENTRY_KINDS = ["chapter", "event", "character", "npc", "location", "faction", "quest", "item", "relation", "reference", "clue", "secret", "encounter", "document"] as const
export type JournalEntryKind = (typeof JOURNAL_ENTRY_KINDS)[number]

export const JOURNAL_ENTRY_KIND_LABELS: Record<JournalEntryKind, string> = {
    chapter: "Capítulo",
    event: "Acontecimento",
    character: "Personagem",
    npc: "NPC",
    location: "Local",
    faction: "Facção",
    quest: "Missão",
    item: "Item",
    relation: "Relação",
    reference: "Referência",
    clue: "Pista",
    secret: "Segredo",
    encounter: "Encontro",
    document: "Documento",
}

/** O que só o mestre prepara: a análise das sessões não propõe nem usa como destino. */
export const JOURNAL_MASTER_KINDS = ["encounter", "document"] as const satisfies readonly JournalEntryKind[]
export type JournalMasterKind = (typeof JOURNAL_MASTER_KINDS)[number]
export const isMasterKind = (kind: JournalEntryKind): kind is JournalMasterKind => (JOURNAL_MASTER_KINDS as readonly string[]).includes(kind)
/** Tipos que a análise das sessões propõe. */
export const JOURNAL_PROPOSAL_KINDS = JOURNAL_ENTRY_KINDS.filter((kind): kind is Exclude<JournalEntryKind, JournalMasterKind> => !isMasterKind(kind))

/** Situação: missões e personagens/NPCs; os demais tipos não usam. */
export const JOURNAL_QUEST_STATUSES = ["active", "done", "failed", "abandoned"] as const
/** Quem pode saber ou acreditar em algo na história. */
export const JOURNAL_BEING_KINDS = ["npc", "character"] as const satisfies readonly JournalEntryKind[]
export const JOURNAL_BEING_STATUSES = ["alive", "dead", "missing", "unknown"] as const
export type JournalQuestStatus = (typeof JOURNAL_QUEST_STATUSES)[number]
export type JournalBeingStatus = (typeof JOURNAL_BEING_STATUSES)[number]
export type JournalEntryStatus = JournalQuestStatus | JournalBeingStatus

export const JOURNAL_STATUS_LABELS: Record<JournalEntryStatus, string> = {
    active: "Ativa",
    done: "Concluída",
    failed: "Falhou",
    abandoned: "Abandonada",
    alive: "Vivo",
    dead: "Morto",
    missing: "Desaparecido",
    unknown: "Desconhecido",
}

export function statusesOf(kind: JournalEntryKind): readonly JournalEntryStatus[] {
    if (kind === "quest") return JOURNAL_QUEST_STATUSES
    if (kind === "character" || kind === "npc") return JOURNAL_BEING_STATUSES
    return []
}

/** Origem no catálogo de regras (só o mestre a conhece): qual catálogo serve a cada tipo de registro. */
export const JOURNAL_CATALOG_KINDS = ["monster", "item"] as const
export type JournalCatalogKind = (typeof JOURNAL_CATALOG_KINDS)[number]
export function catalogKindOf(kind: JournalEntryKind): JournalCatalogKind | null {
    if (kind === "npc" || kind === "character") return "monster"
    return kind === "item" ? "item" : null
}

/** Visibilidade da entrada: o grupo todo, destinatários escolhidos ou só o mestre. */
export const JOURNAL_VISIBILITY_MODES = ["party", "members", "master"] as const
export type JournalVisibilityMode = (typeof JOURNAL_VISIBILITY_MODES)[number]
export const JOURNAL_VISIBILITY_LABELS: Record<JournalVisibilityMode, string> = { party: "Grupo", members: "Destinatários", master: "Só mestre" }

/** O que conta a história: nasce "Já aconteceu" quando vem do que foi jogado, e é onde a marca aparece no editor. */
export const isStoryFact = (kind: JournalEntryKind, timeline: unknown) => kind === "chapter" || kind === "event" || Boolean(timeline)

/** Abas do diário (`?aba=`), na ordem da tela; a primeira é a padrão (sem `?aba=`). */
export const CAMPAIGN_JOURNAL_TABS = ["capitulos", "recordacao", "sessoes", "cronologia", "galeria", "personagens", "npcs", "locais", "faccoes", "missoes", "itens", "atlas", "rede", "anotacoes", "notas"] as const
export type CampaignJournalTab = (typeof CAMPAIGN_JOURNAL_TABS)[number]
export const CAMPAIGN_JOURNAL_DEFAULT_TAB: CampaignJournalTab = CAMPAIGN_JOURNAL_TABS[0]

/** Tipos que viram aba própria (lista de entradas) e a aba de cada tipo. */
export const JOURNAL_KIND_TAB: Record<JournalEntryKind, CampaignJournalTab> = {
    chapter: "capitulos",
    event: "anotacoes",
    character: "personagens",
    npc: "npcs",
    location: "locais",
    faction: "faccoes",
    quest: "missoes",
    item: "itens",
    relation: "anotacoes",
    reference: "anotacoes",
    clue: "anotacoes",
    secret: "anotacoes",
    encounter: "anotacoes",
    document: "anotacoes",
}

/** Tipos listados na aba Anotações (acontecimentos, relações, referências, pistas, segredos, encontros e documentos). */
export const JOURNAL_NOTE_KINDS = ["event", "relation", "reference", "clue", "secret", "encounter", "document"] as const satisfies readonly JournalEntryKind[]
export type JournalNoteKind = (typeof JOURNAL_NOTE_KINDS)[number]

export const JOURNAL_LIMITS = {
    title: 140,
    body: 20000,
    tags: 12,
    tag: 40,
    aliases: 12,
    alias: 80,
    /** As encerradas também contam. */
    relations: 60,
    relationLabel: 80,
    relationContext: 500,
    attachments: 12,
    sources: 12,
    members: 50,
    correction: 500,
    /** Textos anteriores guardados por entrada. */
    versions: 50,
    timelineLabel: 80,
    stateField: 2000,
    noteTitle: 140,
    noteBody: 10000,
    page: 30,
    searchGroup: 8,
    searchMax: 100,
    mentions: 8,
    queryMin: 2,
    queryMax: 100,
} as const

/** Permissão Perfix para consultar o diário pelo Agente Opex (o restante do diário fica sob `campaigns.play`). */
export const CAMPAIGNS_JOURNAL_AGENT_PERMISSION = "campaigns.journal.agent"
