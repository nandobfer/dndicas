/** Formato da campanha e o que o mestre prevê para o jogo (DND-167). Uma one-shot é uma campanha jogável como as outras, e não uma aventura da biblioteca. */

/** Ausente nas campanhas de antes da DND-167, que são todas `campaign`. */
export const CAMPAIGN_FORMATS = ["campaign", "one_shot"] as const
export type CampaignFormat = (typeof CAMPAIGN_FORMATS)[number]
export const CAMPAIGN_FORMAT_LABELS: Record<CampaignFormat, string> = { campaign: "Campanha", one_shot: "One-shot" }
export const CAMPAIGN_FORMAT_HINTS: Record<CampaignFormat, string> = {
    campaign: "Uma história longa, que cresce ao longo de vários capítulos.",
    one_shot: "Uma aventura com começo, meio e fim, em uma ou poucas sessões.",
}

export const GROUP_EXPERIENCES = ["beginner", "experienced", "mixed"] as const
export type GroupExperience = (typeof GROUP_EXPERIENCES)[number]
export const GROUP_EXPERIENCE_LABELS: Record<GroupExperience, string> = { beginner: "Iniciante", experienced: "Experiente", mixed: "Mista" }

export const FORMAT_LEVELS = 20
/** Capítulos sugeridos ao estruturar uma one-shot. */
export const ONE_SHOT_CHAPTERS = 1
