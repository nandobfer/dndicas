import type { Types } from "mongoose"
import { OPEX_DEFAULT_TITLE } from "@/features/opex-agent/constants"
import type { OpexServerScope } from "@/features/opex-agent/server/scope"
import { OpexSession, type IOpexMessage, type IOpexSession } from "@/lib/db/models/Opex"
import { JournalEntries, JournalNotes } from "../../models/journal"
import { journalVisibilityFilter, noteVisibilityFilter, visibleRecordings, type JournalViewer } from "./visibility"
import { rewriteLinks, visibleRefs } from "./dto"
import { loadViewer } from "./visibility"

/**
 * Referências das respostas do agente do diário (DND-102). Cada resposta guarda os ids de entradas, notas e sessões
 * gravadas que as ferramentas trouxeram. Ao retomar a conversa, a mensagem que cita algo que o leitor não vê mais sai
 * redigida, na tela e no histórico enviado ao modelo; links internos inventados viram texto puro antes de gravar.
 */

export const JOURNAL_REDACTED_TEXT = "Conteúdo indisponível: seu acesso a esta fonte mudou."

export interface JournalRefs {
    entries: Set<string>
    notes: Set<string>
    recordings: Set<string>
}

export const emptyJournalRefs = (): JournalRefs => ({ entries: new Set(), notes: new Set(), recordings: new Set() })

export const storedRefs = (refs: JournalRefs) => ({ entries: [...refs.entries], notes: [...refs.notes], recordings: [...refs.recordings] })

export async function journalViewerOf(scope: OpexServerScope): Promise<JournalViewer> {
    if (scope.kind !== "user" || !scope.campaign) throw new Error("Escopo sem campanha")
    return loadViewer(scope.campaign.id, scope.actor.id)
}

type StoredRefs = NonNullable<IOpexMessage["journalRefs"]>

/** Quais mensagens citam algo que o leitor não vê mais (`true` = redigir). */
async function lostRefs(viewer: JournalViewer, list: (StoredRefs | null | undefined)[]): Promise<boolean[]> {
    const entries = [...new Set(list.flatMap((refs) => refs?.entries ?? []))]
    const notes = [...new Set(list.flatMap((refs) => refs?.notes ?? []))]
    const recordings = [...new Set(list.flatMap((refs) => refs?.recordings ?? []))]
    const [entryRows, noteRows, recordingRows] = await Promise.all([
        entries.length ? JournalEntries.find({ ...journalVisibilityFilter(viewer), _id: { $in: entries } }).select({ _id: 1 }).lean() : [],
        notes.length ? JournalNotes.find({ ...noteVisibilityFilter(viewer), _id: { $in: notes } }).select({ _id: 1 }).lean() : [],
        visibleRecordings(viewer, recordings),
    ])
    const okEntries = new Set(entryRows.map((row) => String(row._id)))
    const okNotes = new Set(noteRows.map((row) => String(row._id)))
    return list.map((refs) => Boolean(refs) && (refs!.entries.some((id) => !okEntries.has(id)) || refs!.notes.some((id) => !okNotes.has(id)) || refs!.recordings.some((id) => !recordingRows.has(id))))
}

type MessageLike = Pick<IOpexMessage, "role" | "text" | "parts" | "journalRefs"> & { modelMessages?: string }

/** DTO da sessão: mensagens com fonte perdida saem com o aviso; o título automático volta ao padrão. */
export async function redactJournalMessages<M extends MessageLike>(scope: OpexServerScope, messages: M[], sessionId?: string): Promise<{ messages: M[]; session: (IOpexSession & { _id: Types.ObjectId }) | null }> {
    const viewer = await journalViewerOf(scope)
    const lost = await lostRefs(viewer, messages.map((message) => (message.role === "assistant" ? message.journalRefs : null)))
    if (!lost.some(Boolean)) return { messages, session: null }
    const redacted = messages.map((message, index) => (lost[index] ? { ...message, text: JOURNAL_REDACTED_TEXT, parts: [{ type: "text", text: JOURNAL_REDACTED_TEXT }] as M["parts"], ...(message.modelMessages !== undefined ? { modelMessages: JSON.stringify([{ role: "assistant", content: JOURNAL_REDACTED_TEXT }]) } : {}) } : message))
    if (!sessionId) return { messages: redacted, session: null }
    await resetAutoTitle(sessionId)
    return { messages: redacted, session: await OpexSession.findById(sessionId).lean<IOpexSession & { _id: Types.ObjectId }>() }
}

/** Mesmo critério para o histórico do modelo: o JSON da mensagem com fonte perdida vira só o aviso. */
export async function redactJournalHistory(scope: OpexServerScope, stored: (Pick<IOpexMessage, "role" | "modelMessages" | "journalRefs">)[]): Promise<{ role: IOpexMessage["role"]; modelMessages: string }[]> {
    const viewer = await journalViewerOf(scope)
    const lost = await lostRefs(viewer, stored.map((item) => (item.role === "assistant" ? item.journalRefs : null)))
    return stored.map((item, index) => ({ role: item.role, modelMessages: lost[index] ? JSON.stringify([{ role: "assistant", content: JOURNAL_REDACTED_TEXT }]) : item.modelMessages }))
}

/** Título automático que pode ter vindo de uma fonte perdida volta ao padrão. */
export async function resetAutoTitle(sessionId: string) {
    await OpexSession.updateOne({ _id: sessionId, titleSource: "auto" }, { $set: { title: OPEX_DEFAULT_TITLE, summary: "" } })
}

/** Links internos da resposta que apontam para algo invisível ao leitor viram texto puro (defesa contra ids inventados). */
export async function sanitizeJournalLinks(scope: OpexServerScope, texts: string[]): Promise<(text: string) => string> {
    const viewer = await journalViewerOf(scope)
    const { linkTargets } = await import("./dto")
    const targets = texts.map(linkTargets)
    const refs = await visibleRefs(
        viewer,
        targets.flatMap((target) => target.entries),
        targets.flatMap((target) => target.notes),
    )
    return (text: string) => rewriteLinks(text, refs)
}
