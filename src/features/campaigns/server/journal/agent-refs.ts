import type { Types } from "mongoose"
import { OPEX_DEFAULT_TITLE } from "@/features/opex-agent/constants"
import { loadActor, type OpexServerScope } from "@/features/opex-agent/server/scope"
import { DomainError } from "@/lib/api/route"
import { OpexSession, type IOpexJournalRefs, type IOpexMessage, type IOpexSession } from "@/lib/db/models/Opex"
import type { AnalysisItem } from "../../analysis/types"
import { JournalEntries, JournalNotes } from "../../models/journal"
import { hashOf } from "../analysis/items"
import { journalVisibilityFilter, noteVisibilityFilter, visibleRecordings, type JournalViewer } from "./visibility"
import { campaignJournalScope, sameCampaignScope } from "./agent-scope"
import { linkTargets, rewriteLinks, visibleRefs } from "./dto"
import { loadViewer } from "./visibility"

/**
 * Referências das respostas do agente do diário (DND-102). Cada resposta guarda os ids de entradas, notas, sessões
 * gravadas e itens de análises publicadas (DND-103) que as ferramentas trouxeram e os herdados do histórico e do resumo enviados ao modelo; o título e o resumo
 * guardam os seus. Perdida uma fonte, tudo o que depende dela sai redigido, na tela, no stream e no histórico do modelo;
 * links internos inventados viram texto puro antes de gravar.
 */

export const JOURNAL_REDACTED_TEXT = "Conteúdo indisponível: seu acesso a esta fonte mudou."
export const JOURNAL_SOURCE_LOST = "Resposta interrompida: seu acesso a uma das fontes mudou."

export interface JournalRefs {
    entries: Set<string>
    notes: Set<string>
    recordings: Set<string>
    analyses: Set<string>
}

export const emptyJournalRefs = (): JournalRefs => ({ entries: new Set(), notes: new Set(), recordings: new Set(), analyses: new Set() })

export const storedRefs = (refs: JournalRefs) => ({ entries: [...refs.entries], notes: [...refs.notes], recordings: [...refs.recordings], analyses: [...refs.analyses] })

export async function journalViewerOf(scope: OpexServerScope): Promise<JournalViewer> {
    if (scope.kind !== "user" || !scope.campaign) throw new Error("Escopo sem campanha")
    return loadViewer(scope.campaign.id, scope.actor.id)
}

/** Itens de análises que o leitor ainda vê como foram entregues: despublicar, restringir ou publicar outro texto os tira daqui. */
async function visibleAnalyses(viewer: JournalViewer, refs: string[]): Promise<Set<string>> {
    if (!refs.length) return new Set()
    const { publishedSessions } = await import("../analysis/queries")
    const list = await publishedSessions(viewer, [...new Set(refs.map((ref) => ref.split("/")[0]!))])
    return new Set(list.flatMap(({ recordingId, items }) => items.map((item) => analysisRef(recordingId, item))))
}
/** O id do item se repete entre versões; o hash prende a referência ao conteúdo que o modelo leu. */
export const analysisRef = (recordingId: string, { id, section, nature, content }: AnalysisItem) => `${recordingId}/${id}/${hashOf(section, nature ?? null, content)}`

/** Quais listas de fontes têm algo que o leitor não vê mais (`true` = redigir). */
async function lostRefs(viewer: JournalViewer, list: (IOpexJournalRefs | null | undefined)[]): Promise<boolean[]> {
    const entries = [...new Set(list.flatMap((refs) => refs?.entries ?? []))]
    const notes = [...new Set(list.flatMap((refs) => refs?.notes ?? []))]
    const recordings = [...new Set(list.flatMap((refs) => refs?.recordings ?? []))]
    const analyses = [...new Set(list.flatMap((refs) => refs?.analyses ?? []))]
    const [entryRows, noteRows, recordingRows, okAnalyses] = await Promise.all([
        entries.length ? JournalEntries.find({ ...journalVisibilityFilter(viewer), _id: { $in: entries } }).select({ _id: 1 }).lean() : [],
        notes.length ? JournalNotes.find({ ...noteVisibilityFilter(viewer), _id: { $in: notes } }).select({ _id: 1 }).lean() : [],
        visibleRecordings(viewer, recordings),
        visibleAnalyses(viewer, analyses),
    ])
    const okEntries = new Set(entryRows.map((row) => String(row._id)))
    const okNotes = new Set(noteRows.map((row) => String(row._id)))
    return list.map((refs) => Boolean(refs) && (refs!.entries.some((id) => !okEntries.has(id)) || refs!.notes.some((id) => !okNotes.has(id)) || refs!.recordings.some((id) => !recordingRows.has(id)) || !!refs!.analyses?.some((id) => !okAnalyses.has(id))))
}

/** O leitor perdeu alguma das fontes de que o turno depende? */
export async function journalRefsLost(scope: OpexServerScope, refs: JournalRefs): Promise<boolean> {
    return (await lostRefs(await journalViewerOf(scope), [storedRefs(refs)]))[0]!
}

/** Soma fontes gravadas às do turno em andamento: a resposta herda as dependências do contexto que recebeu. */
export function inheritJournalRefs(into: JournalRefs, refs: IOpexJournalRefs | null | undefined): void {
    refs?.entries.forEach((id) => into.entries.add(id))
    refs?.notes.forEach((id) => into.notes.add(id))
    refs?.recordings.forEach((id) => into.recordings.add(id))
    refs?.analyses?.forEach((id) => into.analyses.add(id))
}

/** DTO da sessão: mensagens que dependem de fonte perdida saem só com o aviso. */
export async function redactJournalMessages<M extends Pick<IOpexMessage, "role" | "text" | "parts" | "journalRefs">>(scope: OpexServerScope, messages: M[]): Promise<M[]> {
    const lost = await lostRefs(await journalViewerOf(scope), messages.map((message) => (message.role === "assistant" ? message.journalRefs : null)))
    return messages.map((message, index) => (lost[index] ? { ...message, text: JOURNAL_REDACTED_TEXT, parts: [{ type: "text", text: JOURNAL_REDACTED_TEXT }] as M["parts"] } : message))
}

/** Mesmo critério para o histórico do modelo; as fontes das mensagens que seguem inteiras passam para o turno (`inherit`). */
export async function redactJournalHistory(scope: OpexServerScope, stored: Pick<IOpexMessage, "role" | "modelMessages" | "journalRefs">[], inherit?: JournalRefs): Promise<{ role: IOpexMessage["role"]; modelMessages: string }[]> {
    const lost = await lostRefs(await journalViewerOf(scope), stored.map((item) => (item.role === "assistant" ? item.journalRefs : null)))
    return stored.map((item, index) => {
        if (lost[index]) return { role: item.role, modelMessages: JSON.stringify([{ role: "assistant", content: JOURNAL_REDACTED_TEXT }]) }
        if (inherit) inheritJournalRefs(inherit, item.journalRefs)
        return { role: item.role, modelMessages: item.modelMessages }
    })
}

const CLEAN_ATTEMPTS = 3

/**
 * Título automático e resumo que dependem de fonte perdida voltam ao padrão, no banco e na resposta (o título manual fica).
 * A gravação só vale sobre os metadados lidos: se outra aba renomeou ou o título foi refeito nesse meio-tempo, a sessão é
 * relida e reavaliada.
 */
export async function redactJournalSessions<S extends IOpexSession & { _id: Types.ObjectId }>(scope: OpexServerScope, sessions: S[]): Promise<S[]> {
    const viewer = await journalViewerOf(scope)
    const lost = await lostRefs(viewer, sessions.map((session) => session.journalRefs))
    return Promise.all(sessions.map((session, index) => (lost[index] ? cleanSession(viewer, session) : session)))
}

async function cleanSession<S extends IOpexSession & { _id: Types.ObjectId }>(viewer: JournalViewer, session: S): Promise<S> {
    let current = session
    for (let attempt = 1; ; attempt++) {
        const clean = { ...(current.titleSource === "manual" ? {} : { title: OPEX_DEFAULT_TITLE }), summary: "", journalRefs: null }
        const { title, titleSource, summary, journalRefs } = current
        const saved = await OpexSession.updateOne({ _id: current._id, title, titleSource, summary, journalRefs }, { $set: clean })
        // Sem conseguir gravar (disputa seguida), a resposta sai limpa e a próxima leitura tenta de novo.
        if (saved.matchedCount || attempt === CLEAN_ATTEMPTS) return { ...current, ...clean }
        const fresh = await OpexSession.findById(current._id).lean<S>()
        if (!fresh) return { ...current, ...clean }
        if (!(await lostRefs(viewer, [fresh.journalRefs]))[0]) return fresh
        current = fresh
    }
}

/**
 * Confere, antes de cada entrega do stream, se o leitor ainda tem o acesso (`denied` = perdeu a permissão ou o vínculo) e as
 * fontes de que a resposta em andamento depende (`lost`).
 */
export async function checkJournalDelivery(scope: OpexServerScope, refs: JournalRefs | null): Promise<"ok" | "lost" | "denied"> {
    if (scope.kind !== "user" || !scope.campaign) return "denied"
    try {
        const current = await campaignJournalScope(scope.campaign.id, await loadActor(scope.actor.id))
        if (!sameCampaignScope(scope, current)) return "denied"
        return refs && (await journalRefsLost(current, refs)) ? "lost" : "ok"
    } catch (error) {
        if (error instanceof DomainError) return "denied"
        throw error
    }
}

/** Aplica `fn` a cada string de um valor JSON (as mensagens do modelo têm texto e resultados de ferramenta aninhados). */
function mapStrings(value: unknown, fn: (text: string) => string): unknown {
    if (typeof value === "string") return fn(value)
    if (Array.isArray(value)) return value.map((item) => mapStrings(item, fn))
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStrings(item, fn)]))
    return value
}

/**
 * Links internos da resposta que apontam para algo invisível ao leitor viram texto puro (defesa contra ids inventados). Os
 * que ficam entram em `cited`: a resposta depende do que cita, qualquer que seja a ferramenta de onde o link veio.
 */
export async function sanitizeJournalLinks(scope: OpexServerScope, values: unknown[], cited?: JournalRefs): Promise<<T>(value: T) => T> {
    const viewer = await journalViewerOf(scope)
    const entries: string[] = []
    const notes: string[] = []
    mapStrings(values, (text) => {
        const targets = linkTargets(text)
        entries.push(...targets.entries)
        notes.push(...targets.notes)
        return text
    })
    const refs = await visibleRefs(viewer, entries, notes)
    if (cited) inheritJournalRefs(cited, { entries: [...refs.entries.keys()], notes: [...refs.notes], recordings: [] })
    return <T>(value: T) => mapStrings(value, (text) => rewriteLinks(text, refs)) as T
}
