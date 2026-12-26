import type { JournalEntryKind } from "../journal/constants"

/** Improvisos do mestre durante a partida (DND-144): rascunhos privados que só entram na história quando ele incorpora. */

export const IMPROVISATION_KINDS = ["npc", "place", "merchant", "rumor", "chase", "encounter", "scene", "difficulty", "clue", "consequences"] as const
/** O que o menu "Criar algo" oferece. */
export type CreatedKind = (typeof IMPROVISATION_KINDS)[number]
/** `time`: uma opção de um pedido de tempo (DND-176); a ação está em `ImprovisationDoc.time`. */
export type ImprovisationKind = CreatedKind | "time"
export const IMPROVISATION_LABELS: Record<ImprovisationKind, string> = {
    npc: "NPC",
    place: "Estabelecimento",
    merchant: "Comerciante e estoque",
    rumor: "Rumor",
    chase: "Perseguição",
    encounter: "Encontro",
    scene: "Adaptar a cena",
    difficulty: "Ajustar a dificuldade",
    clue: "Recuperar uma pista",
    consequences: "Consequências",
    time: "Ajuste de tempo",
}
/** O pedido que cada opção do menu "Improvisar" envia ao Agente Opex. */
export const IMPROVISATION_REQUESTS: Record<CreatedKind, string> = {
    npc: "Improvise um NPC para esta cena.",
    place: "Improvise um estabelecimento que o grupo pode visitar agora.",
    merchant: "Improvise um comerciante, com a loja e o estoque dele.",
    rumor: "Improvise um rumor que o grupo pode ouvir agora.",
    chase: "Improvise uma perseguição para esta cena.",
    encounter: "Improvise um encontro para esta cena, adequado ao grupo.",
    scene: "Adapte esta cena ao que acabou de acontecer.",
    difficulty: "Ajuste a dificuldade do encontro desta cena.",
    clue: "Encontre outra forma de o grupo descobrir uma pista que ficou para trás.",
    consequences: "Sugira consequências para o que o grupo acabou de fazer.",
}

export const IMPROVISATION_STATUSES = ["draft", "incorporated", "discarded"] as const
export type ImprovisationStatus = (typeof IMPROVISATION_STATUSES)[number]
export const IMPROVISATION_STATUS_LABELS: Record<ImprovisationStatus, string> = { draft: "Rascunho", incorporated: "Incorporado", discarded: "Descartado" }

/** O que um improviso pode criar no diário. */
export const IMPROVISED_RECORDS = ["npc", "location", "faction", "clue", "item", "quest"] as const satisfies readonly JournalEntryKind[]
export type ImprovisedRecordKind = (typeof IMPROVISED_RECORDS)[number]

export const IMPROVISATION_LIMITS = {
    title: 140,
    text: 4000,
    secret: 2000,
    records: 8,
    blocks: 6,
    relations: 8,
    label: 80,
    stock: 40,
    itemName: 120,
    price: 40,
    quantity: 9999,
    /** Rascunhos abertos por campanha. */
    drafts: 100,
    page: 50,
    guidance: 1000,
} as const
