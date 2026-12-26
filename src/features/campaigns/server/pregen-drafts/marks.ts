import type { ClientSession } from "mongoose"
import { Pregens, type PregenAggregate } from "../../models/pregens"
import type { PregenPart } from "../../pregens/constants"
import { sha256 } from "../materials/job"

/**
 * Marca do conteúdo de cada parte (DND-170), sempre lida do banco. Serve para saber se o mestre mexeu no que a IA escreveu, sem
 * guardar uma segunda cópia do texto.
 */
export const STORY_FIELDS = ["history", "personalityTraits", "ideals", "bonds", "flaws", "appearance", "age", "height", "weight", "eyes", "skin", "hair"] as const
/** Mudam sem o mestre mexer na ficha, ou não dependem da IA. */
const ASIDE = new Set<string>([...STORY_FIELDS, "_id", "__v", "sheetId", "name", "photo", "slug", "userId", "createdAt", "updatedAt"])

const stable = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(stable)
    if (!value || typeof value !== "object") return value === "" ? null : value
    const rows = Object.entries(value).filter(([, item]) => item !== undefined && item !== null && item !== "")
    return Object.fromEntries(rows.sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, stable(item)]))
}
const mark = (value: unknown) => sha256(JSON.stringify(stable(JSON.parse(JSON.stringify(value ?? null)))))
const without = (row: object) => Object.fromEntries(Object.entries(row).filter(([key]) => !ASIDE.has(key)))

export type StoredPregen = Pick<PregenAggregate, "sheet" | "items" | "spells" | "attacks" | "traits" | "feats" | "brief" | "portraitKey">
export function marksOf(doc: StoredPregen): Record<PregenPart, string> {
    const sheet = doc.sheet as unknown as Record<string, unknown>
    return {
        sheet: mark([without(sheet), ...[doc.items, doc.spells, doc.attacks, doc.traits, doc.feats].map((rows) => [...(rows ?? [])].map((row) => without(row as object)))]),
        story: mark([STORY_FIELDS.map((key) => sheet[key] ?? null), doc.brief?.public]),
        guide: mark([doc.brief?.holder, doc.brief?.master]),
        portrait: mark(doc.portraitKey),
    }
}
export async function readMarks(pregenId: string, session: ClientSession | null = null) {
    const doc = await Pregens.findOne({ _id: pregenId, active: true }).session(session).lean<StoredPregen>()
    return doc && marksOf(doc)
}
