import type { PlanStory } from "./schema"

/** História da campanha no plano (DND-128): sinopse, premissa, contexto, tom, conflito e desfechos possíveis. Módulo puro. */
export const STORY_PARTS = ["synopsis", "premise", "context", "tone", "conflict"] as const
export type StoryPart = (typeof STORY_PARTS)[number]

export const STORY_PART_LABELS: Record<StoryPart, string> = { synopsis: "Sinopse", premise: "Premissa", context: "Contexto", tone: "Tom", conflict: "Conflito central" }

export const EMPTY_STORY: PlanStory = { synopsis: "", premise: "", context: "", tone: "", conflict: "", endings: [] }

export const storyTexts = (story: PlanStory | null): string[] => (story ? [...STORY_PARTS.map((part) => story[part]), ...story.endings.map((ending) => ending.text)].filter(Boolean) : [])
/** Uma história em branco é o mesmo que nenhuma. */
export const storyOrNull = (story: PlanStory): PlanStory | null => (story.endings.length || STORY_PARTS.some((part) => story[part].trim()) ? story : null)
