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

export const STRUCTURE_ITEM_STATUSES = ["pending", "approved", "rejected"] as const
export type StructureItemStatus = (typeof STRUCTURE_ITEM_STATUSES)[number]

/** `reference`: a IA citou algo que não existe; `gone`: saiu das fontes, mas o mestre já tinha mexido. */
export const STRUCTURE_ALERTS = ["reference", "gone"] as const
export type StructureAlert = (typeof STRUCTURE_ALERTS)[number]

export const STRUCTURE_LIMITS = {
    idea: 12_000,
    houseRules: 8000,
    guidance: 1000,
    materials: 40,
    title: 140,
    /** Um trecho com a sua origem. */
    segment: 3000,
    segments: 12,
    refs: 6,
    quote: 400,
    clauses: 8,
    involved: 20,
    relations: 12,
    aliases: 8,
    steps: 12,
    chapters: 40,
    endings: 8,
    arcs: 12,
    milestones: 6,
    cast: 150,
    level: 20,
} as const
