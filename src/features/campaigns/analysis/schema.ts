import { z } from "zod"
import { analysisSections, recapSections, NATURES, type AnalysisSection, type RecapSection } from "./constants"
import { JOURNAL_LIMITS, JOURNAL_PROPOSAL_KINDS } from "../journal/constants"
import { JOURNAL_DETAIL_LIMITS } from "../journal/details"
import { isRelationType } from "../journal/relations"

/** Respostas da IA na análise (DND-103). Item fora do formato é descartado; resposta sem JSON utilizável é inválida. */
const text = (max: number) => z.string().trim().min(1).transform((value) => value.slice(0, max))
const refs = z.array(z.string().trim().max(12)).max(40).default([])
const nature = z.enum(NATURES as [(typeof NATURES)[number], ...(typeof NATURES)[number][]])

export const digestTypes = ["event", "decision", "discovery", "consequence", "encounter", "mystery", "hook", "quest", "character", "relationship", "combat"] as const
const digestEvent = z.object({ type: z.enum(digestTypes), nature, text: text(600), about: z.array(text(80)).max(12).default([]), refs })
export type DigestAnswer = z.infer<typeof digestEvent>

const recapKeys = Object.keys(recapSections).filter((key) => key !== "summary") as Exclude<RecapSection, "summary">[]
const recapItem = z.object({ section: z.enum(recapKeys as [(typeof recapKeys)[number], ...(typeof recapKeys)[number][]]), nature, text: text(1200), refs })
const recapHead = z.object({ title: text(140), summary: z.array(z.object({ text: text(2000), refs })).min(1).max(20) })

const analysisKeys = Object.keys(analysisSections) as [AnalysisSection, ...AnalysisSection[]]
const analysisItem = z.object({ section: z.enum(analysisKeys), nature, about: text(140), text: text(1500), refs })
const featItem = z.object({ player: z.string().trim().max(12), title: text(100), reason: text(500), refs })

const highlightItem = z.object({ title: text(100), scene: text(1500), about: z.array(text(80)).max(6).default([]), refs })

const optional = (max: number) =>
    z
        .string()
        .trim()
        .nullish()
        .transform((value) => (value ? value.slice(0, max) : null))
const wikiItem = z.object({
    target: z.string().trim().max(12).default("new"),
    kind: z.enum(JOURNAL_PROPOSAL_KINDS),
    name: text(JOURNAL_LIMITS.title),
    aliases: z.array(z.string().trim().min(2).max(JOURNAL_LIMITS.alias)).max(8).default([]),
    text: text(4000),
    status: optional(20),
    relations: z.array(z.object({ name: text(JOURNAL_LIMITS.title), label: optional(JOURNAL_LIMITS.relationLabel).transform((value) => value ?? ""), type: z.unknown().optional() }).transform(({ name, label, type }) => ({ name, label, ...(isRelationType(type) ? { type } : {}) }))).max(12).default([]),
    timeline: optional(JOURNAL_LIMITS.timelineLabel),
    conflict: optional(600),
    /** Com quem o item ficou e onde a pessoa está: pelo nome, que o servidor resolve. */
    holder: optional(JOURNAL_LIMITS.title),
    location: optional(JOURNAL_LIMITS.title),
    bond: optional(JOURNAL_DETAIL_LIMITS.text),
    steps: z.array(z.object({ text: text(JOURNAL_DETAIL_LIMITS.step), done: z.boolean().default(false) })).max(JOURNAL_DETAIL_LIMITS.steps).default([]),
    refs,
})

const planItem = z.object({ target: z.string().trim().max(12).default("none"), title: optional(140), text: text(600), refs })
const stateItem = z.object({ field: z.enum(["scene", "location", "situation", "pendingDecision"]), text: text(1000), refs })

/** Primeiro objeto JSON da resposta (com ou sem cerca de código); `null` quando não há. */
export function jsonOf(answer: string): Record<string, unknown> | null {
    const raw = /\{[\s\S]*\}/.exec(answer)?.[0]
    if (!raw) return null
    try {
        const value: unknown = JSON.parse(raw)
        return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null
    } catch {
        return null
    }
}

/** Lista com os itens válidos; `null` se não for lista ou se nenhum item de uma lista não vazia servir. */
function listOf<T>(value: unknown, schema: z.ZodType<T>, max: number): T[] | null {
    if (!Array.isArray(value)) return null
    const valid = value.slice(0, max).flatMap((row) => {
        const parsed = schema.safeParse(row)
        return parsed.success ? [parsed.data] : []
    })
    return value.length && !valid.length ? null : valid
}

export const parseDigest = (answer: string) => listOf(jsonOf(answer)?.events, digestEvent, 80)
export const parseRecap = (answer: string) => recapHead.safeParse(jsonOf(answer)).data ?? null
export const parsePoints = (answer: string) => listOf(jsonOf(answer)?.items, recapItem, 80)
export const parseAnalysis = (answer: string) => listOf(jsonOf(answer)?.items, analysisItem, 80)
export const parseFeats = (answer: string) => listOf(jsonOf(answer)?.feats, featItem, 40)
export const parseHighlights = (answer: string) => listOf(jsonOf(answer)?.highlights, highlightItem, 20)
export const parseWiki = (answer: string) => listOf(jsonOf(answer)?.entries, wikiItem, 60)
export const parsePlan = (answer: string) => listOf(jsonOf(answer)?.items, planItem, 120)
export const parseState = (answer: string) => listOf(jsonOf(answer)?.items, stateItem, 8)
