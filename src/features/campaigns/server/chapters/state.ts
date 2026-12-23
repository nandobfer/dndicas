import type { ClientSession } from "mongoose"
import { adoptParts, fromPlan } from "../../chapters/adopt"
import { isCast } from "../../chapters/constants"
import { openSessions, placesOf, previewChapter, type ChapterPreview, type PartPlace } from "../../chapters/preview"
import { estimateOf, type SessionUnit } from "../../chapters/sessions"
import { effectivePart, type PartContent, type SessionDraft, type SessionOption } from "../../chapters/types"
import type { ChapterPrepDoc } from "../../models/chapters"
import type { PlanSession } from "../../plan/schema"
import type { PlanContent } from "../../plan/types"
import type { LivedEntries } from "../../plan/view"
import { loadRecords } from "../analysis/records"
import { sha256 } from "../materials/job"
import { livedEntries } from "../plan/facts"
import { scriptedSessions } from "../session-prep/blocks"
import { settleItem } from "../structure/items"
import { plain } from "../structure/sheets"
import { loadParts, type StoredPart } from "./parts"
import { currentUnits, refitOptions, sessionsIn } from "./round"

/** A proposta de um capítulo diante do plano e do diário de agora (DND-129): a tela, os comandos e a aplicação partem do mesmo cálculo. */
export interface ChapterState {
    parts: StoredPart[]
    places: Map<string, PartPlace>
    /** Entradas ligadas ao plano que estão marcadas como acontecidas. */
    lived: ReadonlySet<string>
    records: Awaited<ReturnType<typeof loadRecords>>
    units: SessionUnit[]
    options: SessionOption[]
    chosen: string | null
    sessions: SessionDraft[]
    estimates: Map<string, PlanSession>
    preview: ChapterPreview
}

/** Um id que sai sempre igual: a leitura e a aplicação precisam chegar à mesma lista. */
function steadyId(...parts: string[]) {
    const hex = sha256(...parts.flatMap((part) => [part, "\0"]))
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/** Só o que se lê de um campo: nem a origem dos trechos nem um link a mais contam como mudança. */
const readable = (value: unknown): string => JSON.stringify(value, (key, inner: unknown) => (key === "origin" || key === "sources" ? undefined : key === "text" && typeof inner === "string" ? plain(inner) : inner)) ?? ""
const same = (field: keyof PartContent, a: PartContent, b: Partial<PartContent>) => {
    const text = (rows: PartContent["segments"] | undefined) => (rows ?? []).map((row) => plain(row.text)).join("\n\n")
    return field === "segments" ? text(a.segments) === text(b.segments) : readable(a[field]) === readable(b[field])
}

/** As partes como estão agora: o que o capítulo já tinha entra junto, e o que o mestre reescreveu no plano vale como edição dele. */
export function partsNow(stored: readonly StoredPart[], content: PlanContent, chapterId: string, lived: LivedEntries): { parts: StoredPart[]; places: Map<string, PartPlace> } {
    const adopted = adoptParts(stored, content, chapterId) as StoredPart[]
    const places = placesOf(adopted, content, chapterId, lived)
    const parts = adopted.map((part): StoredPart => {
        const written = places.get(part.id) === "changed" ? fromPlan(part, content, chapterId) : null
        if (!written) return part
        const before = effectivePart(part)
        const mine = Object.fromEntries((Object.keys(written) as (keyof PartContent)[]).filter((field) => !same(field, before, written)).map((field) => [field, written[field]]))
        return { ...part, edit: { ...part.edit, ...mine } }
    })
    return { parts, places }
}

export const settleParts = (parts: readonly StoredPart[], records: ChapterState["records"]): StoredPart[] => {
    const own = new Set(parts.map((part) => part.id))
    return parts.map((part) => settleItem(part, records, own, isCast))
}

export async function chapterState(doc: Pick<ChapterPrepDoc, "_id" | "campaignId" | "options" | "chosen" | "config">, content: PlanContent, session?: ClientSession): Promise<ChapterState> {
    const { campaignId, _id: chapterId, config } = doc
    const stored = await loadParts(campaignId, chapterId, session)
    const lived = await livedEntries(campaignId, content, session)
    const records = await loadRecords(campaignId, null, session)
    const now = partsNow(stored, content, chapterId, lived)
    const { places } = now
    const parts = settleParts(now.parts, records)
    const units = currentUnits(parts, content, chapterId, lived)
    const open = new Set(openSessions(content, chapterId, lived).map((node) => node.id))
    const taken = new Set(content.nodes.filter((node) => !open.has(node.id)).map((node) => node.id))
    const current = doc.options.map((option) => (option.origin === "current" ? { ...option, sessions: sessionsIn(content, chapterId, lived) } : option))
    const refit = refitOptions(current, doc.chosen, units, config)
    // Uma sessão que já começou não recebe mais nada: o que sobrou da divisão vai para outra.
    const options = refit.options.map((option) => ({ ...option, sessions: option.sessions.map((row) => (taken.has(row.id) ? { ...row, id: steadyId(option.id, row.id) } : row)) }))
    const sessions = options.find((option) => option.id === refit.chosen)?.sessions ?? sessionsIn(content, chapterId, lived)
    const byId = new Map(units.map((unit) => [unit.id, unit]))
    const estimates = new Map(sessions.map((row) => [row.id, estimateOf(row.covers, byId, config)]))
    const scripts = await scriptedSessions(campaignId, content, open, session)
    return { parts, places, lived, records, units, options, chosen: refit.chosen, sessions, estimates, preview: previewChapter(content, chapterId, parts, sessions, lived, estimates, scripts) }
}
