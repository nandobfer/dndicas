import type { Types } from "mongoose"
import { OPEX_DEFAULT_TITLE } from "@/features/opex-agent/constants"
import { hasJournalRefs } from "@/features/opex-agent/server/journal-refs"
import { reloadScopeActor, userOpexScope, type OpexServerScope } from "@/features/opex-agent/server/scope"
import { DomainError } from "@/lib/api/route"
import { OpexSession, type IOpexJournalRefs, type IOpexMessage, type IOpexSession } from "@/lib/db/models/Opex"
import type { AnalysisItem } from "../../analysis/types"
import { revealedBlocks } from "../../journal/blocks"
import { JournalEntries, JournalNotes, type JournalEntryDoc } from "../../models/journal"
import { hashOf } from "../analysis/items"
import { journalVisibilityFilter, noteVisibilityFilter, visibleRecordings, type JournalViewer } from "./visibility"
import { journalAgentViewer } from "./agent-scope"
import { linkTargets, rewriteLinks, visibleRefs } from "./dto"
import { visibleKnowledge } from "./knowledge-view"
import { withoutJournalLinks } from "./markdown"
import { visibleMoments } from "./moments"

/**
 * Fontes das respostas do Agente Opex que consultaram o diário (DND-102). Cada resposta guarda as campanhas e os ids de
 * entradas, notas, sessões gravadas, itens de análises publicadas (DND-103), blocos revelados (DND-125), informações e épocas (DND-142) que as ferramentas
 * trouxeram, mais os herdados do histórico e do resumo enviados ao modelo; o título e o resumo guardam os seus. A conversa é a mesma dentro e fora da campanha: perdida uma fonte, tudo o
 * que depende dela sai redigido onde quer que seja lida (tela, stream e histórico do modelo). Links internos inventados
 * viram texto puro antes de gravar.
 */

export const JOURNAL_REDACTED_TEXT = "Conteúdo indisponível: seu acesso a esta fonte mudou."
export const JOURNAL_SOURCE_LOST = "Resposta interrompida: seu acesso a uma das fontes mudou."

export interface JournalRefs {
    campaigns: Set<string>
    entries: Set<string>
    notes: Set<string>
    recordings: Set<string>
    analyses: Set<string>
    blocks: Set<string>
    knowledge: Set<string>
    moments: Set<string>
}

type StoredRefs = IOpexJournalRefs | null | undefined

export const emptyJournalRefs = (): JournalRefs => ({ campaigns: new Set(), entries: new Set(), notes: new Set(), recordings: new Set(), analyses: new Set(), blocks: new Set(), knowledge: new Set(), moments: new Set() })

export const storedRefs = (refs: JournalRefs): IOpexJournalRefs => ({ campaigns: [...refs.campaigns], entries: [...refs.entries], notes: [...refs.notes], recordings: [...refs.recordings], analyses: [...refs.analyses], blocks: [...refs.blocks], knowledge: [...refs.knowledge], moments: [...refs.moments] })

/** O leitor da campanha do escopo, revalidado. */
export async function journalViewerOf(scope: OpexServerScope): Promise<JournalViewer> {
    if (scope.kind !== "user" || !scope.campaign) throw new Error("Escopo sem campanha")
    return journalAgentViewer(scope.campaign.id, scope.actor)
}

/** Leitor de cada campanha que a pessoa ainda acessa; as demais ficam de fora. */
async function viewersOf(scope: OpexServerScope, campaigns: string[]): Promise<Map<string, JournalViewer>> {
    if (scope.kind !== "user") return new Map()
    const viewers = await Promise.all(
        [...new Set(campaigns)].map((id) =>
            journalAgentViewer(id, scope.actor).catch((error: unknown) => {
                if (error instanceof DomainError) return null
                throw error
            }),
        ),
    )
    return new Map(viewers.flatMap((viewer) => (viewer ? [[viewer.campaignId, viewer] as const] : [])))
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

/** Blocos revelados da cópia pública. O código se repete quando o mestre troca o texto do bloco; o hash prende a referência ao que foi lido. */
export const blockRefs = (doc: Pick<JournalEntryDoc, "_id" | "publication">) => revealedBlocks(doc.publication?.body ?? "").map(({ id, content }) => `${String(doc._id)}/${id}/${hashOf(content)}`)

/** Blocos que o leitor ainda vê como foram entregues: ocultar de novo ou salvar outro texto os tira daqui, com a entrada ainda à vista. */
async function visibleBlocks(viewer: JournalViewer, refs: string[]): Promise<string[]> {
    if (!refs.length) return []
    const ids = [...new Set(refs.map((ref) => ref.split("/")[0]!))]
    const rows = await JournalEntries.find({ ...journalVisibilityFilter(viewer), _id: { $in: ids } })
        .select(viewer.owner ? { _id: 1 } : { "publication.body": 1 })
        .lean<Pick<JournalEntryDoc, "_id" | "publication">[]>()
    if (viewer.owner) {
        const seen = new Set(rows.map((row) => String(row._id)))
        return refs.filter((ref) => seen.has(ref.split("/")[0]!))
    }
    return rows.flatMap(blockRefs)
}

/** Quais listas de fontes têm algo que o leitor não vê mais (`true` = redigir). */
async function lostRefs(scope: OpexServerScope, list: StoredRefs[]): Promise<boolean[]> {
    if (!list.some(Boolean)) return list.map(() => false)
    const all = (key: keyof IOpexJournalRefs) => [...new Set(list.flatMap((refs) => refs?.[key] ?? []))]
    const viewers = await viewersOf(scope, all("campaigns"))
    const [entries, notes, recordings] = [all("entries"), all("notes"), all("recordings")]
    const analyses = all("analyses")
    const blocks = all("blocks")
    const knowledge = all("knowledge")
    const moments = all("moments")
    const visible = await Promise.all(
        [...viewers.values()].map(async (viewer) => {
            const [entryRows, noteRows, recordingRows, analysisRows, blockRows, knownRows, momentRows] = await Promise.all([
                entries.length ? JournalEntries.find({ ...journalVisibilityFilter(viewer), _id: { $in: entries } }).select({ _id: 1 }).lean() : [],
                notes.length ? JournalNotes.find({ ...noteVisibilityFilter(viewer), _id: { $in: notes } }).select({ _id: 1 }).lean() : [],
                visibleRecordings(viewer, recordings),
                visibleAnalyses(viewer, analyses as string[]),
                visibleBlocks(viewer, blocks),
                visibleKnowledge(viewer, knowledge),
                visibleMoments(viewer, moments),
            ])
            return [...entryRows.map((row) => String(row._id)), ...noteRows.map((row) => String(row._id)), ...recordingRows.keys(), ...analysisRows, ...blockRows, ...knownRows, ...momentRows]
        }),
    )
    const seen = new Set(visible.flat())
    return list.map((refs) => Boolean(refs) && ((refs!.campaigns ?? []).some((id) => !viewers.has(id)) || [...refs!.entries, ...refs!.notes, ...refs!.recordings, ...(refs!.analyses ?? []), ...(refs!.blocks ?? []), ...(refs!.knowledge ?? []), ...(refs!.moments ?? [])].some((id) => !seen.has(id))))
}

/** O leitor perdeu alguma das fontes de que o turno depende? */
export async function journalRefsLost(scope: OpexServerScope, refs: JournalRefs): Promise<boolean> {
    return hasJournalRefs(refs) && (await lostRefs(scope, [storedRefs(refs)]))[0]!
}

/** Soma fontes gravadas às do turno em andamento: a resposta herda as dependências do contexto que recebeu. */
export function inheritJournalRefs(into: JournalRefs, refs: StoredRefs): void {
    refs?.campaigns?.forEach((id) => into.campaigns.add(id))
    refs?.entries.forEach((id) => into.entries.add(id))
    refs?.notes.forEach((id) => into.notes.add(id))
    refs?.recordings.forEach((id) => into.recordings.add(id))
    refs?.analyses?.forEach((id) => into.analyses.add(id))
    refs?.blocks?.forEach((id) => into.blocks.add(id))
    refs?.knowledge?.forEach((id) => into.knowledge.add(id))
    refs?.moments?.forEach((id) => into.moments.add(id))
}

/** DTO da sessão: mensagens que dependem de fonte perdida saem só com o aviso. */
export async function redactJournalMessages<M extends Pick<IOpexMessage, "role" | "text" | "parts" | "journalRefs">>(scope: OpexServerScope, messages: M[]): Promise<M[]> {
    const lost = await lostRefs(scope, messages.map((message) => message.journalRefs))
    return messages.map((message, index) => (lost[index] ? { ...message, text: JOURNAL_REDACTED_TEXT, parts: [{ type: "text", text: JOURNAL_REDACTED_TEXT }] as M["parts"], request: null } : message))
}

/** Mesmo critério para o histórico do modelo; as fontes das mensagens que seguem inteiras passam para o turno (`inherit`). */
export async function redactJournalHistory(scope: OpexServerScope, stored: Pick<IOpexMessage, "role" | "modelMessages" | "journalRefs">[], inherit?: JournalRefs): Promise<{ role: IOpexMessage["role"]; modelMessages: string }[]> {
    const lost = await lostRefs(scope, stored.map((item) => item.journalRefs))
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
    const lost = await lostRefs(scope, sessions.map((session) => session.journalRefs))
    return Promise.all(sessions.map((session, index) => (lost[index] ? cleanSession(scope, session) : session)))
}

async function cleanSession<S extends IOpexSession & { _id: Types.ObjectId }>(scope: OpexServerScope, session: S): Promise<S> {
    let current = session
    for (let attempt = 1; ; attempt++) {
        const clean = { ...(current.titleSource === "manual" ? {} : { title: OPEX_DEFAULT_TITLE }), summary: "", journalRefs: null }
        // Quem simula o usuário não vê a fonte, mas ele ainda pode ver: a resposta sai limpa e o banco fica como está.
        if (scope.kind === "user" && scope.actor.realUserId && scope.actor.realUserId !== scope.actor.id) return { ...current, ...clean }
        const { title, titleSource, summary, journalRefs } = current
        const saved = await OpexSession.updateOne({ _id: current._id, title, titleSource, summary, journalRefs }, { $set: clean })
        // Sem conseguir gravar (disputa seguida), a resposta sai limpa e a próxima leitura tenta de novo.
        if (saved.matchedCount || attempt === CLEAN_ATTEMPTS) return { ...current, ...clean }
        const fresh = await OpexSession.findById(current._id).lean<S>()
        if (!fresh) return { ...current, ...clean }
        if (!(await lostRefs(scope, [fresh.journalRefs]))[0]) return fresh
        current = fresh
    }
}

/**
 * Confere, antes de cada entrega do stream, se quem lê continua ativo (`denied`) e ainda vê as fontes de que a resposta em
 * andamento depende (`lost`). Resposta sem fonte do diário não precisa de conferência.
 */
export async function checkJournalDelivery(scope: OpexServerScope, refs: JournalRefs | null): Promise<"ok" | "lost" | "denied"> {
    if (!refs || !hasJournalRefs(refs)) return "ok"
    if (scope.kind !== "user") return "denied"
    try {
        return (await journalRefsLost(userOpexScope(await reloadScopeActor(scope.actor)), refs)) ? "lost" : "ok"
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
 * que ficam entram em `cited`: a resposta depende do que cita, qualquer que seja a ferramenta de onde o link veio. O link não
 * diz a campanha, então só valem os da `campaignId` da mensagem.
 */
export async function sanitizeJournalLinks(scope: OpexServerScope, campaignId: string | null, values: unknown[], cited?: JournalRefs): Promise<<T>(value: T) => T> {
    const entries: string[] = []
    const notes: string[] = []
    mapStrings(values, (text) => {
        const targets = linkTargets(text)
        entries.push(...targets.entries)
        notes.push(...targets.notes)
        return text
    })
    const viewer = campaignId && (entries.length || notes.length) ? (await viewersOf(scope, [campaignId])).get(campaignId) : undefined
    if (!viewer) return <T>(value: T) => mapStrings(value, withoutJournalLinks) as T
    const refs = await visibleRefs(viewer, entries, notes)
    if (cited && (refs.entries.size || refs.notes.size)) inheritJournalRefs(cited, { campaigns: [viewer.campaignId], entries: [...refs.entries.keys()], notes: [...refs.notes], recordings: [] })
    return <T>(value: T) => mapStrings(value, (text) => rewriteLinks(text, refs)) as T
}
