import type { ClientSession } from "mongoose"
import { adoptParts } from "../../chapters/adopt"
import { isCast } from "../../chapters/constants"
import { openSessions, placesOf, previewChapter, type ChapterPreview, type PartPlace } from "../../chapters/preview"
import { estimateOf, type SessionUnit } from "../../chapters/sessions"
import type { SessionDraft, SessionOption } from "../../chapters/types"
import type { ChapterPrepDoc } from "../../models/chapters"
import type { PlanSession } from "../../plan/schema"
import type { PlanContent } from "../../plan/types"
import { loadRecords } from "../analysis/records"
import { sha256 } from "../materials/job"
import { settleItem } from "../structure/items"
import { loadParts, type StoredPart } from "./parts"
import { currentUnits, refitOptions, sessionsIn } from "./round"

/** A proposta de um capítulo diante do plano e do diário de agora (DND-129): a tela, os comandos e a aplicação partem do mesmo cálculo. */
export interface ChapterState {
    parts: StoredPart[]
    places: Map<string, PartPlace>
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

export const settleParts = (parts: readonly StoredPart[], records: ChapterState["records"]): StoredPart[] => {
    const own = new Set(parts.map((part) => part.id))
    return parts.map((part) => settleItem(part, records, own, isCast))
}

export async function chapterState(doc: Pick<ChapterPrepDoc, "_id" | "campaignId" | "options" | "chosen" | "config">, content: PlanContent, session?: ClientSession): Promise<ChapterState> {
    const { campaignId, _id: chapterId, config } = doc
    const stored = await loadParts(campaignId, chapterId, session)
    const records = await loadRecords(campaignId, null, session)
    const parts = settleParts(adoptParts(stored, content, chapterId) as StoredPart[], records)
    const places = placesOf(parts, content, chapterId)
    const units = currentUnits(parts, content, chapterId)
    const open = new Set(openSessions(content, chapterId).map((node) => node.id))
    const taken = new Set(content.nodes.filter((node) => !open.has(node.id)).map((node) => node.id))
    const now = doc.options.map((option) => (option.origin === "current" ? { ...option, sessions: sessionsIn(content, chapterId) } : option))
    const refit = refitOptions(now, doc.chosen, units, config)
    // Uma sessão que já começou não recebe mais nada: o que sobrou da divisão vai para outra.
    const options = refit.options.map((option) => ({ ...option, sessions: option.sessions.map((row) => (taken.has(row.id) ? { ...row, id: steadyId(option.id, row.id) } : row)) }))
    const sessions = options.find((option) => option.id === refit.chosen)?.sessions ?? sessionsIn(content, chapterId)
    const byId = new Map(units.map((unit) => [unit.id, unit]))
    const estimates = new Map(sessions.map((row) => [row.id, estimateOf(row.covers, byId, config)]))
    return { parts, places, records, units, options, chosen: refit.chosen, sessions, estimates, preview: previewChapter(content, chapterId, parts, sessions, estimates) }
}
