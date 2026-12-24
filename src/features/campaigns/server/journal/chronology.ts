import { plainText } from "@/features/campaign-shared/journal/search"
import { isStoryFact, type JournalEntryKind } from "../../journal/constants"
import { KNOWLEDGE_LIMITS } from "../../journal/knowledge"
import { sourceSession } from "../../journal/sources"
import type { ChronologyDiscoveryDto, ChronologyDto, ChronologyEntityDto, ChronologyEventDto, ChronologyGroupDto } from "../../journal/types"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { JournalMoments, type JournalMomentDoc } from "../../models/journal-moments"
import { campaignRoutes } from "../../routes"
import { publishedSessions, type PublishedSession } from "../analysis/queries"
import { mentionDtos, momentsFor, projectTexts } from "./dto"
import { knowledgeFor } from "./knowledge-view"
import { withoutJournalLinks } from "./markdown"
import { momentDoc } from "./moments"
import { campaignSessions, sessionDto, type CampaignSession } from "./sessions"
import { contentOf, journalVisibilityFilter, kindOf, publicOf, type JournalViewer } from "./visibility"

/**
 * Linha do tempo (DND-142): o que aconteceu, sessão por sessão, só com o que o leitor vê. O plano da campanha nunca é consultado, e o que
 * está oculto não deixa contagem, lacuna nem número: o item sem sessão visível vai para o fim, sem dizer que havia uma.
 */

const EXCERPT = 240
/** O começo da entrada, o bastante para ligá-la a uma sessão. */
type Row = Pick<JournalEntryDoc, "_id" | "kind" | "draft" | "publication" | "visibility" | "happened" | "revision">
interface Item {
    entryId: string
    session: CampaignSession | null
}
interface Group {
    session: CampaignSession | null
    events: Item[]
    entities: Item[]
    discoveries: { entryId: string; knowledge: ChronologyDiscoveryDto["knowledge"] }[]
    published: PublishedSession | undefined
}

const isEvent = (kind: JournalEntryKind) => kind === "chapter" || kind === "event"
/** Por que os jogadores não veem o item na linha do tempo deles. */
const leftOut = (doc: Pick<JournalEntryDoc, "publication" | "visibility" | "happened">, story: boolean) => (!publicOf(doc) ? ("private" as const) : story && !doc.happened ? ("future" as const) : null)

export interface ChronologyReads {
    /** Cada sessão devolvida, com a análise de onde saíram o título e o resumo. */
    onSession?: (session: CampaignSession, published: PublishedSession | undefined) => void
    /** Cada entrada devolvida como está hoje. */
    onEntry?: (doc: JournalEntryDoc) => void
}

export async function chronology(viewer: JournalViewer, cursor: string | null = null, { onSession, onEntry }: ChronologyReads = {}): Promise<ChronologyDto> {
    const { campaignId, owner } = viewer
    const skip = Math.max(0, Math.trunc(Number(cursor)) || 0)
    const root = owner ? "draft" : "publication"
    const [rows, sessions, published, knowledge, epochs] = await Promise.all([
        JournalEntries.find(journalVisibilityFilter(viewer)).select({ kind: 1, "publication.kind": 1, "publication.version": 1, visibility: 1, happened: 1, revision: 1, [`${root}.sources`]: 1, [`${root}.timeline`]: 1 }).sort({ createdAt: 1, _id: 1 }).lean<Row[]>(),
        campaignSessions(campaignId),
        publishedSessions(viewer),
        knowledgeFor(viewer),
        JournalMoments.find(momentsFor(viewer)).select({ entryId: 1, session: 1 }).lean<Pick<JournalMomentDoc, "entryId" | "session">[]>(),
    ])
    const recap = new Map(published.flatMap((session) => (sessions.of(session.recordingId) ? [[sessions.of(session.recordingId)!.id, session] as const] : [])))
    const told = [...knowledge].flatMap(([entryId, list]) => list.flatMap(({ dto }) => (dto.master && !dto.master.to.length ? [] : [{ entryId, knowledge: dto }])))
    const visited = new Map<string, Set<CampaignSession>>()
    const alive = new Set(rows.map((row) => String(row._id)))
    for (const { entryId, session } of epochs) {
        const at = alive.has(entryId) ? sessions.of(session) : undefined
        if (at) visited.set(entryId, (visited.get(entryId) ?? new Set()).add(at))
    }
    // O jogador só sabe de uma sessão que pode ouvir, ler, ou em que viu ou descobriu algo.
    const seen = new Set<string>([...recap.keys(), ...told.flatMap(({ knowledge: { discovery } }) => discovery.session?.id ?? []), ...[...visited.values()].flatMap((list) => [...list].map(({ id }) => id))])
    const open = (session: CampaignSession | undefined): session is CampaignSession => Boolean(session && (owner || session.shared || seen.has(session.id)))

    const groups = new Map<string | null, Group>()
    const groupOf = (session: CampaignSession | null) => {
        const id = session?.id ?? null
        if (!groups.has(id)) groups.set(id, { session, events: [], entities: [], discoveries: [], published: id ? recap.get(id) : undefined })
        return groups.get(id)!
    }
    const orderOf = new Map<string, number>()
    for (const row of rows) {
        const entryId = String(row._id)
        const content = contentOf(row, viewer)!
        const kind = kindOf(row, viewer)
        const story = isStoryFact(kind, content.timeline)
        const linked = [...new Set([...(content.sources ?? []).map((source) => sessions.of(sourceSession(source))), ...(visited.get(entryId) ?? [])])].filter(open).sort((a, b) => a.startedAt - b.startedAt)
        const first = story ? (linked[0] ?? null) : undefined
        if (first !== undefined && (owner || row.happened)) {
            orderOf.set(entryId, content.timeline?.order ?? Infinity)
            groupOf(first).events.push({ entryId, session: first })
        }
        // O que ainda não aconteceu não aparece para o jogador nem como participante de uma sessão.
        if (isEvent(kind) || (story && !owner && !row.happened)) continue
        for (const session of linked) if (session !== first) groupOf(session).entities.push({ entryId, session })
    }
    for (const item of told) groupOf(sessions.of(item.knowledge.discovery.session?.id) ?? null).discoveries.push(item)
    for (const id of recap.keys()) groupOf(sessions.of(id)!)
    for (const { events } of groups.values()) events.sort((a, b) => (orderOf.get(a.entryId) === orderOf.get(b.entryId) ? 0 : orderOf.get(a.entryId)! - orderOf.get(b.entryId)!))

    const dated = sessions.list.flatMap((session) => groups.get(session.id) ?? [])
    const page = dated.slice(skip, skip + KNOWLEDGE_LIMITS.sessions)
    const loose = skip ? undefined : groups.get(null)
    const dtos = await groupDtos(viewer, [...page, ...(loose ? [loose] : [])], onEntry)
    page.forEach(({ session, published }) => onSession?.(session!, published))
    return {
        sessions: page.map(({ session, published: analysis }, index) => {
            const summary = analysis && summaryItem(analysis)?.content
            return {
                session: sessionDto(viewer, session!),
                title: summary?.title || (owner ? session!.title : ""),
                summary: summary?.text ?? "",
                link: owner || analysis ? campaignRoutes.analysis(campaignId, session!.id) : session!.shared ? campaignRoutes.recording(campaignId, session!.shared) : null,
                ...dtos[index]!,
            }
        }),
        others: loose ? dtos[page.length]! : null,
        next: dated.length > skip + page.length ? String(skip + page.length) : null,
    }
}

export const summaryItem = (session: PublishedSession) => session.items.find((item) => item.group === "recap" && item.section === "summary")

/** Os itens da página, cada um como estava na sessão dele quando há uma época que o leitor pode ver. */
async function groupDtos(viewer: JournalViewer, groups: Group[], onEntry?: (doc: JournalEntryDoc) => void): Promise<ChronologyGroupDto[]> {
    const items = groups.flatMap(({ session, events, entities, discoveries }) => [...events, ...entities, ...discoveries.map(({ entryId }) => ({ entryId, session }))])
    const ids = [...new Set(items.map(({ entryId }) => entryId))]
    if (!ids.length) return groups.map(() => ({ events: [], discoveries: [], entities: [] }))
    const [docs, epochs] = await Promise.all([
        JournalEntries.find({ ...journalVisibilityFilter(viewer), _id: { $in: ids } }).lean<JournalEntryDoc[]>(),
        JournalMoments.find({ ...momentsFor(viewer), entryId: { $in: ids } }).sort({ startedAt: -1 }).lean<JournalMomentDoc[]>(),
    ])
    const live = new Map(docs.map((doc) => [String(doc._id), doc]))
    const shown = new Map<string, { doc: JournalEntryDoc; then: boolean }>()
    const keyOf = ({ entryId, session }: Item) => `${entryId}:${session?.id ?? ""}`
    for (const item of items) {
        const doc = live.get(item.entryId)
        if (!doc || shown.has(keyOf(item))) continue
        const { session } = item
        // Sem época própria, vale a última antes daquela sessão; nunca uma posterior.
        const own = session ? epochs.filter((row) => row.entryId === item.entryId) : []
        const row = own.find((row) => row.session === session!.id) ?? own.find((row) => row.startedAt <= session!.startedAt)
        const past = row && momentDoc(viewer, doc, row)
        shown.set(keyOf(item), { doc: past || doc, then: Boolean(past) })
    }
    const list = [...shown]
    list.forEach(([, { doc, then }]) => !then && onEntry?.(doc))
    const events = new Set(groups.flatMap((group) => group.events.map(keyOf)))
    const told = list.filter(([key]) => events.has(key))
    const [badges, texts] = await Promise.all([mentionDtos(viewer, list.map(([, { doc }]) => doc)), projectTexts(viewer, told.map(([, { doc }]) => contentOf(doc, viewer)?.body ?? ""), [], true)])
    const badge = new Map(list.map(([key], index) => [key, badges[index]!]))
    const excerpt = new Map(told.map(([key], index) => [key, plainText(withoutJournalLinks(texts.items[index]!.text)).slice(0, EXCERPT)]))

    const entity = (item: Item): ChronologyEntityDto[] => {
        const found = shown.get(keyOf(item))
        const doc = live.get(item.entryId)
        return found && doc ? [{ ...badge.get(keyOf(item))!, shown: found.then ? "then" : "today", ...(viewer.owner ? { master: { left: leftOut(doc, false), revision: doc.revision } } : {}) }] : []
    }
    return groups.map(({ session, events, entities, discoveries }) => ({
        events: events.flatMap((item) =>
            entity(item).map(
                (dto): ChronologyEventDto => ({
                    ...dto,
                    label: contentOf(shown.get(keyOf(item))!.doc, viewer)?.timeline?.label ?? "",
                    excerpt: excerpt.get(keyOf(item)) ?? "",
                    ...(viewer.owner ? { master: { left: leftOut(live.get(item.entryId)!, true), revision: live.get(item.entryId)!.revision } } : {}),
                }),
            ),
        ),
        entities: entities.flatMap(entity),
        discoveries: discoveries.flatMap(({ entryId, knowledge }) => entity({ entryId, session }).map((entry) => ({ entry, knowledge }))),
    }))
}
