/** Atlas da campanha (DND-140): lugares do diário organizados em mapas, do mundo ao interior de uma construção. */

/** O nível só classifica: nenhum é obrigatório, e um não impõe o seguinte. */
export const ATLAS_LEVELS = ["world", "continent", "region", "city", "building", "dungeon"] as const
export type AtlasLevel = (typeof ATLAS_LEVELS)[number]
export const ATLAS_LEVEL_LABELS: Record<AtlasLevel, string> = { world: "Mundo", continent: "Continente", region: "Região", city: "Cidade", building: "Construção", dungeon: "Masmorra" }

export const MARK_SHAPES = ["point", "area", "path", "label"] as const
export type MarkShape = (typeof MARK_SHAPES)[number]
export const MARK_SHAPE_LABELS: Record<MarkShape, string> = { point: "Ponto", area: "Área", path: "Caminho", label: "Rótulo" }
/** Quantos pontos do desenho cada forma pede. */
export const MARK_MIN_POINTS: Record<MarkShape, number> = { point: 1, area: 3, path: 2, label: 1 }

export const JOURNEY_KINDS = ["traveled", "planned"] as const
export type JourneyKind = (typeof JOURNEY_KINDS)[number]
export const JOURNEY_KIND_LABELS: Record<JourneyKind, string> = { traveled: "Rota percorrida", planned: "Itinerário planejado" }

export const ATLAS_LIMITS = { places: 500, marks: 300, points: 200, journeys: 30, stops: 300, traces: 300, dismissed: 500, scenes: 20, label: 80, name: 120, related: 30, suggestions: 100 } as const
export const ATLAS_COLORS = ["#fbbf24", "#60a5fa", "#34d399", "#f472b6", "#a78bfa", "#fb7185", "#22d3ee", "#e5e7eb"] as const
