import mongoose from "mongoose"
import { DomainError } from "@/lib/api/route"
import { deployment } from "@/lib/integrations/deployment"
import { roleOf, type HistoryRole } from "../../history/constants"
import type { HistoryStartInput } from "../../history/schema"
import type { HistorySource } from "../../history/types"
import { locateQuote } from "../../materials/text"
import { JournalEntries, JournalNotes, type JournalEntryDoc, type JournalNoteDoc } from "../../models/journal"
import { conclusionEntryIds } from "../../models/conclusion"
import type { HistoryConfig } from "../../models/history"
import { materials, versions } from "../../models/materials"
import { plays, type PlayDoc } from "../../models/plays"
import { sessions } from "../../models/recordings"
import { analyses, items as analysisItems } from "../../models/session-analysis"
import { playDate, type PlayWhen } from "../../play/when"
import { verifyQuote } from "../../structure/provenance"
import { loadWritten } from "../analysis/notes"
import { withoutJournalLinks } from "../journal/markdown"
import { loadViewer, noteVisibilityFilter } from "../journal/visibility"
import { analysisIdOf } from "../analysis/source"
import { loadBlocks, loadSources, slices } from "../structure/blocks"
import { ownText } from "./imported"
import { loadItems } from "./items"

/**
 * O que a reconstrução lê (DND-145): materiais, o que o diário já conta, partidas, análises e notas escolhidas. Cada trecho sabe citar a
 * própria origem, e a escolha é conferida de novo a cada leitura: o que deixou de ser acessível fica de fora e é contado.
 */
const BLOCK = 24_000
const QUOTE = 300
/** Entradas que já aconteceram lidas por rodada. */
const ENTRIES = 600

export interface HistoryPassage {
    code: string
    label: string
    text: string
    /** Partida a que o trecho pertence com certeza. */
    play: string | null
    /** Acontecimento do diário que o trecho conta. */
    entry: string | null
    /** Nota em que o trecho está. */
    note: string | null
    /** Data que o próprio registro tem, sem depender do texto. */
    date: string
    cite: (quote: string) => HistorySource | null
}
export interface HistoryBlock {
    title: string
    role: HistoryRole
    passages: HistoryPassage[]
}
/** Partidas que a campanha já tem, em ordem: elas são reconhecidas, nunca propostas de novo. */
export type KnownPlay = Pick<PlayDoc, "_id" | "title" | "startedAt" | "when" | "sessionId">
export interface HistoryReading {
    blocks: HistoryBlock[]
    gaps: { materialId: string; parts: number }[]
    missing: number
}

const day = (at: number, when?: PlayWhen) => playDate(at, when, (value) => new Date(value).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }))
const objectIds = (ids: readonly string[]) => ids.map((id) => new mongoose.Types.ObjectId(id))

export const loadPlays = (campaignId: string): Promise<KnownPlay[]> =>
    plays().find({ campaignId, status: "closed" }, { projection: { title: 1, startedAt: 1, when: 1, sessionId: 1 } }).sort({ startedAt: 1, _id: 1 }).toArray()

/** A escolha do mestre com a versão pronta de cada material. O que não existe, ou não é dele, é recusado. */
export async function configOf(campaignId: string, input: HistoryStartInput): Promise<HistoryConfig> {
    const docs = input.materials.length ? await materials().find({ campaignId, _id: { $in: input.materials }, movedTo: { $exists: false } }).toArray() : []
    const current = docs.length ? await versions().find({ campaignId, $or: docs.map((doc) => ({ material: doc._id, version: doc.current })) }, { projection: { material: 1, version: 1 } }).toArray() : []
    const chosen = current.map((row) => ({ materialId: row.material!, versionId: row._id, version: row.version! }))
    if (input.materials.length && chosen.length < input.materials.length) throw new DomainError(400, "Um material escolhido não está mais na biblioteca. Confira a lista.")
    return { materials: chosen.sort((a, b) => a.materialId.localeCompare(b.materialId)), journal: input.journal, plays: [...input.plays].sort(), analyses: [...input.analyses].sort(), notes: [...input.notes].sort() }
}

/** Trechos de um texto que não é material, com a citação conferida no próprio texto. */
function passagesOf(kind: "entry" | "play" | "analysis" | "note", id: string, label: string, text: string, more: Partial<Pick<HistoryPassage, "play" | "entry" | "date">> = {}): Omit<HistoryPassage, "code">[] {
    return slices(text).map((piece) => ({
        label,
        text: piece.text,
        play: null,
        entry: null,
        note: kind === "note" ? id : null,
        date: "",
        ...more,
        cite: (quote) => {
            const range = locateQuote(piece.text, quote)
            return range && { kind, id, quote: piece.text.slice(range.start, range.end).replace(/\s+/g, " ").slice(0, QUOTE) }
        },
    }))
}
function pack(title: string, passages: readonly Omit<HistoryPassage, "code">[]): HistoryBlock[] {
    const blocks: HistoryBlock[] = []
    let size = 0
    for (const passage of passages) {
        if (!blocks.length || size + passage.text.length > BLOCK) {
            blocks.push({ title, role: "history", passages: [] })
            size = 0
        }
        const block = blocks.at(-1)!
        block.passages.push({ ...passage, code: `S${block.passages.length + 1}` })
        size += passage.text.length
    }
    return blocks
}

async function readMaterials(campaignId: string, config: HistoryConfig) {
    const sources = await loadSources(campaignId, config)
    const roles = new Map((await materials().find({ campaignId, _id: { $in: sources.map((row) => row.materialId) } }, { projection: { category: 1 } }).toArray()).map((doc) => [doc._id, roleOf(doc.category)]))
    const { blocks, gaps } = await loadBlocks(campaignId, config, sources)
    return {
        gaps,
        missing: config.materials.length - sources.length,
        blocks: blocks.map((block): HistoryBlock => ({
            title: block.title,
            role: roles.get(block.materialId) ?? "book",
            passages: block.passages.map((passage) => ({
                code: passage.code,
                label: passage.label,
                text: passage.text,
                play: null,
                entry: null,
                note: null,
                date: "",
                cite: (quote) => {
                    const [source] = verifyQuote(passage, quote).sources
                    return source ? { kind: "material", ...source } : null
                },
            })),
        })),
    }
}

/** Só o que o mestre marcou como acontecido: o que está preparado não é história. */
async function readEntries(campaignId: string, known: readonly KnownPlay[]) {
    // Os textos do final já nascem destes fatos: citá-los de volta contaria a mesma coisa duas vezes.
    const docs = await JournalEntries.find({ campaignId, deletedAt: null, happened: true, kind: { $ne: "encounter" }, _id: { $nin: await conclusionEntryIds(campaignId) } }).sort({ "draft.timeline.order": 1, _id: 1 }).limit(ENTRIES).lean<JournalEntryDoc[]>()
    const played = new Set(known.map((play) => play._id))
    const own = ownText(await loadItems(campaignId))
    return docs.flatMap((doc) => {
        const id = String(doc._id)
        const from = new Set((doc.draft.sources ?? []).flatMap((source) => (source.kind === "play" && played.has(source.playId) ? [source.playId] : [])))
        const body = own.of(id, doc.draft.body)
        // O que a própria reconstrução escreveu não é fonte dela mesma; o que o mestre acrescentou é.
        if (!body && own.has(id)) return []
        const text = withoutJournalLinks(body).trim() || doc.draft.title
        return passagesOf("entry", id, `Diário: ${doc.draft.title}`, text, { play: from.size === 1 ? [...from][0]! : null, entry: doc.kind === "event" ? id : null })
    })
}

async function analysisPassages(campaignId: string, id: string, label: string, more: { play: string | null; date: string }) {
    // O que a IA escreveu e o mestre não aprovou não é fonte.
    const rows = await analysisItems().find({ session: id, campaignId, status: "approved", group: { $in: ["recap", "state"] } }).sort({ order: 1, _id: 1 }).toArray()
    const text = rows
        .map((row) => {
            const { title, text } = { ...row.machine, ...row.edit } as { title?: unknown; text?: unknown }
            return [title, text].filter((value): value is string => typeof value === "string" && value.trim().length > 0).join(". ")
        })
        .filter(Boolean)
        .join("\n\n")
    return passagesOf("analysis", id, label, withoutJournalLinks(text), more)
}

async function readPlays(campaignId: string, ids: readonly string[]) {
    const docs = await plays().find({ campaignId, status: "closed", _id: { $in: [...ids] } }).sort({ startedAt: 1, _id: 1 }).toArray()
    const passages: Omit<HistoryPassage, "code">[] = []
    for (const play of docs) {
        const more = { play: play._id, date: play.when?.precision === "unknown" ? "" : day(play.startedAt, play.when) }
        // O resumo que a reconstrução escreveu, e o mestre não mudou, não é fonte dela mesma.
        const imported = play.origin === "import" && play.closing?.revision === 1
        const { proven } = imported ? { proven: [] } : await loadWritten({ campaignId, play, endedAt: play.endedAt ?? play.startedAt })
        passages.push(...passagesOf("play", play._id, `Sessão: ${play.title}`, proven.map((row) => row.text).join("\n\n"), more))
        passages.push(...(await analysisPassages(campaignId, await analysisIdOf(play), `Análise: ${play.title}`, more)))
    }
    return { passages, missing: ids.length - docs.length }
}

/** Gravações analisadas que não pertencem a nenhuma partida. */
async function readAnalyses(campaignId: string, ids: readonly string[]) {
    const docs = await analyses().find({ campaignId, _id: { $in: [...ids] } }, { projection: { _id: 1 } }).toArray()
    const taken = new Set((await plays().find({ campaignId, $or: [{ analysisId: { $in: [...ids] } }, { recordings: { $in: [...ids] } }] }, { projection: { analysisId: 1, recordings: 1 } }).toArray()).flatMap((play) => [play.analysisId, ...play.recordings]))
    const recorded = await sessions().find({ instance: deployment("livekit").instance, campaignId, open: false, _id: { $in: docs.map((doc) => doc._id) } }, { projection: { startedAt: 1 } }).sort({ startedAt: 1 }).toArray()
    const passages: Omit<HistoryPassage, "code">[] = []
    for (const row of recorded) if (!taken.has(row._id)) passages.push(...(await analysisPassages(campaignId, row._id, `Gravação de ${day(row.startedAt)}`, { play: null, date: day(row.startedAt) })))
    return { passages, missing: ids.length - recorded.length }
}

async function readNotes(campaignId: string, ownerId: string, ids: readonly string[]) {
    if (!ids.length) return { passages: [], missing: 0 }
    const viewer = await loadViewer(campaignId, ownerId)
    // Quem deixou de compartilhar não é mais lido.
    const docs = await JournalNotes.find({ $and: [noteVisibilityFilter(viewer), { _id: { $in: objectIds(ids) } }] }).sort({ createdAt: 1, _id: 1 }).lean<JournalNoteDoc[]>()
    return { passages: docs.flatMap((doc) => passagesOf("note", String(doc._id), `Nota: ${doc.title}`, [doc.title, withoutJournalLinks(doc.body).trim()].filter(Boolean).join(".\n"))), missing: ids.length - docs.length }
}

export async function loadReading(campaignId: string, ownerId: string, config: HistoryConfig, known: readonly KnownPlay[]): Promise<HistoryReading> {
    const [books, entries, played, analysed, notes] = await Promise.all([
        config.materials.length ? readMaterials(campaignId, config) : { blocks: [], gaps: [], missing: 0 },
        config.journal ? readEntries(campaignId, known) : [],
        readPlays(campaignId, config.plays),
        readAnalyses(campaignId, config.analyses),
        readNotes(campaignId, ownerId, config.notes),
    ])
    return {
        blocks: [...pack("Sessões da campanha", played.passages), ...pack("Gravações analisadas", analysed.passages), ...pack("Diário da campanha", entries), ...pack("Notas", notes.passages), ...books.blocks],
        gaps: books.gaps,
        missing: books.missing + played.missing + analysed.missing + notes.missing,
    }
}
