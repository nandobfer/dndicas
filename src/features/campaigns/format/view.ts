import type { ExpectedParty } from "../adventures/schema"
import type { PlanPacing } from "../chapters/types"
import { durationText } from "../chapters/view"
import type { PlanLevels } from "../plan/schema"
import { ONE_SHOT_CHAPTERS, type CampaignFormat, type GroupExperience } from "./constants"
import { campaignDefaultsSchema, EMPTY_DEFAULTS, type CampaignDefaults } from "./schema"

/** Regras e textos do formato (DND-167). O previsto preenche o que está vazio e nunca passa por cima do que o mestre escolheu. Módulo puro. */

export type PlannedParty = Pick<ExpectedParty, "size" | "level">

export const effectivePacing = (saved: PlanPacing | null | undefined, minutes: number | null): PlanPacing | null => saved ?? (minutes === null ? null : { minutes, pace: "normal" })
export const plannedParty = ({ players, level }: Pick<CampaignDefaults, "players" | "level">): PlannedParty | null => (players !== null && level !== null ? { size: players, level } : null)
/** O grupo que o mestre informou vale no lugar de jogadores e nível do previsto: é o que aparece e o que a cópia herda (DND-182). */
export const withParty = (defaults: CampaignDefaults, expected: PlannedParty | null | undefined): CampaignDefaults => (expected ? { ...defaults, players: expected.size, level: expected.level } : defaults)
/**
 * O previsto que a aventura mostra e a próxima mesa herda (DND-182), com o grupo esperado. Na one-shot, a duração prevista está à vista na
 * biblioteca e vence a do ritmo do plano. Nas outras origens, vale o ritmo que o mestre escolheu, como em `effectivePacing`.
 */
export const inheritedDefaults = (format: CampaignFormat | null, defaults: CampaignDefaults, expected: PlannedParty | null | undefined, pacing: PlanPacing | null | undefined): CampaignDefaults => ({
    ...withParty(defaults, expected),
    minutes: (format === "one_shot" ? (defaults.minutes ?? pacing?.minutes) : effectivePacing(pacing, defaults.minutes)?.minutes) ?? null,
})
export const plannedChapters = (format: CampaignFormat | undefined) => (format === "one_shot" ? ONE_SHOT_CHAPTERS : null)
/** Só na one-shot: numa campanha longa, o nível inicial faria a estruturação entender que o grupo nunca evolui. */
export const plannedLevels = (format: CampaignFormat | undefined, level: number | null | undefined): PlanLevels | null => (format === "one_shot" && level ? { from: level, to: level } : null)

const EXPERIENCE_TEXTS: Record<GroupExperience, string> = { beginner: "grupo iniciante", experienced: "grupo experiente", mixed: "grupo misto" }
const count = (value: number, one: string, many: string) => `${value.toLocaleString("pt-BR")} ${value === 1 ? one : many}`
/** O tempo de jogo previsto, com o total só quando os dois lados são conhecidos. */
export function playTimeText({ sessions, minutes }: Pick<CampaignDefaults, "sessions" | "minutes">): string | null {
    if (sessions === null) return minutes === null ? null : `Sessões de ${durationText(minutes)}`
    const text = count(sessions, "sessão", "sessões")
    if (minutes === null) return text
    return `${text} de ${durationText(minutes)}${sessions > 1 ? ` · ${durationText(sessions * minutes)} no total` : ""}`
}
export function defaultsSummary(defaults: CampaignDefaults): string {
    const { players, level, experience } = defaults
    const text = [playTimeText(defaults), players !== null && count(players, "jogador", "jogadores"), level !== null && `nível ${level}`, experience && EXPERIENCE_TEXTS[experience]].filter(Boolean).join(" · ")
    return text && text[0]!.toUpperCase() + text.slice(1)
}

const FIELDS = Object.keys(EMPTY_DEFAULTS) as (keyof CampaignDefaults)[]
/** Só o que mudou, para não devolver ao valor antigo o que outra janela salvou nesse meio-tempo. */
export const changedDefaults = (next: CampaignDefaults, before: Readonly<CampaignDefaults>): Partial<CampaignDefaults> => Object.fromEntries(FIELDS.filter((key) => next[key] !== before[key]).map((key) => [key, next[key]]))
export const sameDefaults = (a: Readonly<CampaignDefaults>, b: Readonly<CampaignDefaults>) => FIELDS.every((key) => a[key] === b[key])

/** O formulário como o mestre o digita. Nulo: "Não sei". */
export interface FormatDraft {
    format: CampaignFormat
    /** Vazio: escolheu "Outra" e ainda não disse quantas. */
    sessions: string | null
    minutes: number | null
    /** A duração digitada ainda não é uma duração. */
    pending: boolean
    players: string
    level: string
    experience: GroupExperience | null
}
export type FormatErrors = Partial<Record<keyof CampaignDefaults, string>>
export interface FormatValue {
    format: CampaignFormat
    defaults: CampaignDefaults
}

export function draftOf({ format, defaults }: { format?: CampaignFormat; defaults?: CampaignDefaults } = {}): FormatDraft {
    const { sessions, minutes, players, level, experience } = defaults ?? EMPTY_DEFAULTS
    const text = (value: number | null) => (value === null ? "" : String(value))
    return { format: format ?? "campaign", sessions: sessions === null ? null : String(sessions), minutes, pending: false, players: text(players), level: text(level), experience }
}
/** Os campos que o mestre escolhe, um a um. */
export type FormatField = Exclude<keyof FormatDraft, "pending">
/** O que o mestre escolheu até aqui (DND-182). `touched`: os campos em que ele mexeu; os outros seguem a origem da cópia. */
export interface FormatChoice {
    draft: FormatDraft
    touched: readonly FormatField[]
}
export const noChoice = (): FormatChoice => ({ draft: draftOf(), touched: [] })
/** A origem com o que o mestre mudou por cima, campo a campo. */
export const applyChoice = (base: FormatDraft, { draft, touched }: FormatChoice): FormatDraft => ({ ...base, pending: draft.pending, ...Object.fromEntries(touched.map((key) => [key, draft[key]])) })
/** Escolher o valor que já estava lá também conta: a origem deixa de mandar nele. O rascunho nunca guarda o que veio dela. */
export function choose({ touched }: FormatChoice, next: FormatDraft, fields: readonly FormatField[]): FormatChoice {
    const all = [...new Set([...touched, ...fields])]
    return { draft: applyChoice(draftOf(), { draft: next, touched: all }), touched: all }
}
const filled = (draft: FormatDraft, key: FormatField) => draft[key] !== null && draft[key] !== ""
/** Os campos preenchidos que ainda vêm da origem. */
export const keptFields = (base: FormatDraft, touched: readonly FormatField[]): FormatField[] => (["format", "sessions", "minutes", "players", "level", "experience"] as const).filter((key) => !touched.includes(key) && filled(base, key))
export const hasDetails = ({ sessions, minutes, players, level, experience }: FormatDraft) => sessions !== null || minutes !== null || !!players || !!level || experience !== null

/** Jogadores e nível já digitados e válidos. Nulo: em branco ou ainda pela metade. */
export function draftGroup({ players, level }: Pick<FormatDraft, "players" | "level">): Pick<CampaignDefaults, "players" | "level"> {
    const { shape } = campaignDefaultsSchema
    const read = (text: string) => (text.trim() ? Number(text) : null)
    return { players: shape.players.safeParse(read(players)).data ?? null, level: shape.level.safeParse(read(level)).data ?? null }
}

/** Um campo pela metade nunca vira o valor de antes: o envio para e diz qual é. */
export function readDraft({ format, sessions, minutes, pending, players, level, experience }: FormatDraft): { value: FormatValue; errors: null } | { value: null; errors: FormatErrors } {
    const number = (text: string) => (text.trim() ? Number(text) : null)
    const parsed = campaignDefaultsSchema.safeParse({ sessions: sessions === null ? null : (number(sessions) ?? NaN), minutes, players: number(players), level: number(level), experience })
    const errors: FormatErrors = {}
    if (!parsed.success) for (const { path, message } of parsed.error.issues) errors[path[0] as keyof CampaignDefaults] ??= message
    if (sessions !== null && !sessions.trim()) errors.sessions = "Diga quantas sessões ou escolha “Não sei”."
    if (pending) errors.minutes = "Diga quanto dura a sessão ou escolha “Não sei”."
    return parsed.success && !Object.keys(errors).length ? { value: { format, defaults: parsed.data }, errors: null } : { value: null, errors }
}
