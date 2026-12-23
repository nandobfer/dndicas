import { JOURNAL_VISIBILITY_MODES, JOURNAL_VISIBILITY_LABELS, type JournalEntryKind } from "../journal/constants"

/**
 * Mundo da campanha (DND-124): os registros são as entradas do diário (`_id` é a identidade), vistas pela preparação do
 * mestre. Capítulos, relações e referências continuam só no diário.
 */
export const WORLD_KINDS = ["character", "npc", "faction", "location", "item", "quest", "event", "clue", "secret", "encounter"] as const satisfies readonly JournalEntryKind[]
export type WorldKind = (typeof WORLD_KINDS)[number]
export const isWorldKind = (kind: string | null | undefined): kind is WorldKind => (WORLD_KINDS as readonly string[]).includes(kind ?? "")

export const WORLD_KIND_PLURALS: Record<WorldKind, string> = {
    character: "Personagens",
    npc: "NPCs",
    faction: "Facções",
    location: "Locais",
    item: "Itens",
    quest: "Missões",
    event: "Acontecimentos",
    clue: "Pistas",
    secret: "Segredos",
    encounter: "Encontros",
}

/** Filtro "Quem vê": os três modos da entrada e as que os jogadores ainda leem com o texto anterior. */
export const WORLD_AUDIENCES = [...JOURNAL_VISIBILITY_MODES, "pending"] as const
export type WorldAudience = (typeof WORLD_AUDIENCES)[number]
export const WORLD_AUDIENCE_LABELS: Record<WorldAudience, string> = { ...JOURNAL_VISIBILITY_LABELS, pending: "Jogadores leem o texto anterior" }

/** Áreas da central. Só entram aqui as que já funcionam. */
export const PREPARATION_AREAS = ["visao-geral", "linha-do-tempo", "sessoes", "mundo", "materiais", "estruturar", "personagens", "npcs", "mapas", "cenas", "biblioteca"] as const
export type PreparationArea = (typeof PREPARATION_AREAS)[number]
export const PREPARATION_DEFAULT_AREA: PreparationArea = PREPARATION_AREAS[0]

export const WORLD_LIMITS = { page: 24, queryMax: 100, unlinked: 500, names: 2000, matches: 6 } as const
