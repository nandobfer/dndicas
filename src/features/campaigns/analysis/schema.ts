import { z } from "zod"
import { analysisSections, recapSections, NATURES, type AnalysisSection, type RecapSection } from "./constants"

/** Respostas da IA na análise (DND-103). Item fora do formato é descartado; resposta sem JSON utilizável é inválida. */
const text = (max: number) => z.string().trim().min(1).transform((value) => value.slice(0, max))
const refs = z.array(z.string().trim().max(12)).max(40).default([])
const nature = z.enum(NATURES as [(typeof NATURES)[number], ...(typeof NATURES)[number][]])

export const digestTypes = ["event", "decision", "discovery", "consequence", "encounter", "mystery", "hook", "quest", "character", "relationship", "combat"] as const
const digestEvent = z.object({ type: z.enum(digestTypes), nature, text: text(600), about: z.array(text(80)).max(12).default([]), refs })
export type DigestAnswer = z.infer<typeof digestEvent>

const recapKeys = Object.keys(recapSections).filter((key) => key !== "summary") as Exclude<RecapSection, "summary">[]
const recapItem = z.object({ section: z.enum(recapKeys as [(typeof recapKeys)[number], ...(typeof recapKeys)[number][]]), nature, text: text(1200), refs })
const recapHead = z.object({ title: text(140), summary: z.object({ text: text(6000), refs }) })

const analysisKeys = Object.keys(analysisSections) as [AnalysisSection, ...AnalysisSection[]]
const analysisItem = z.object({ section: z.enum(analysisKeys), nature, about: text(140), text: text(1500), refs })
const featItem = z.object({ player: z.string().trim().max(12), title: text(100), reason: text(500), refs })

const highlightItem = z.object({ title: text(100), scene: text(1500), about: z.array(text(80)).max(6).default([]), refs })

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
export function parseRecap(answer: string) {
    const json = jsonOf(answer)
    const head = recapHead.safeParse(json)
    const items = listOf(json?.items, recapItem, 80)
    return head.success && items ? { ...head.data, items } : null
}
export const parseAnalysis = (answer: string) => listOf(jsonOf(answer)?.items, analysisItem, 80)
export const parseFeats = (answer: string) => listOf(jsonOf(answer)?.feats, featItem, 40)
export const parseHighlights = (answer: string) => listOf(jsonOf(answer)?.highlights, highlightItem, 20)
