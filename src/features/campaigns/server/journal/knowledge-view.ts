import { createHash } from "node:crypto"
import type { QueryFilter } from "mongoose"
import { foldAccents } from "@/features/campaign-shared/journal/search"
import { hideAliases, nameKey, type JournalAlias } from "../../journal/aliases"
import { PARTY, readersOf, waitingFor, type EntryKnowledgeDto, type JournalKnowledgeDto, type MasterKnowledgeDto } from "../../journal/knowledge"
import type { JournalMentionDto } from "../../journal/types"
import { MemberModel } from "../../models"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { JournalKnowledge, type JournalKnowledgeDoc, type KnowledgeGrant } from "../../models/knowledge"
import { missing } from "../access"
import { userLabels } from "../dto"
import { mentionDtos, projectTexts, visibleRefs } from "./dto"
import { withoutJournalLinks } from "./markdown"
import { campaignSessions, sessionDto, type CampaignSessions } from "./sessions"
import { journalVisibilityFilter, publicOf, type JournalViewer } from "./visibility"

/**
 * O que cada leitor sabe (DND-142). `knowledgeFor` é o único caminho até um jogador: cartão, tooltip, épocas, busca, `@`, linha do tempo e
 * Agente Opex partem dele. A informação só sai se ele a recebeu e se vê a entrada; a verdade, os NPCs e o histórico nem são lidos do banco.
 */

type Reader = Pick<JournalViewer, "campaignId" | "memberId" | "owner">
export const knowledgeFilter = (viewer: Reader): QueryFilter<JournalKnowledgeDoc> => ({ campaignId: viewer.campaignId, deletedAt: null, ...(viewer.owner ? {} : { "grants.to": { $in: [PARTY, viewer.memberId] } }) })
/** Campos que podem virar resposta de jogador. */
const PLAYER_FIELDS = { entryId: 1, kind: 1, text: 1, identity: 1, shown: 1, believerId: 1, grants: 1, createdAt: 1 }

export interface Known {
    entryId: string
    /** Quando o leitor soube: o começo da sessão ou, sem ela, quando o mestre contou. */
    since: number
    dto: JournalKnowledgeDto
}

const hex = (id: string) => /^[a-f0-9]{24}$/i.test(id)

/** Nome de cada jogador, pelos vínculos. */
async function memberNames(campaignId: string, ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)].filter(hex)
    if (!unique.length) return new Map()
    const members = await MemberModel.find({ campaignId, _id: { $in: unique } }).select({ userId: 1 }).lean()
    const labels = await userLabels(members.map((member) => member.userId))
    return new Map(members.map((member) => [String(member._id), labels.get(member.userId)?.name ?? "Jogador"]))
}

type Identity = { identity: JournalKnowledgeDoc["identity"]; entryId: string }
/**
 * Nomes por trás das identidades: o apelido desta entrada ou o nome da outra que o mestre aprovou ao revelar. O título de hoje (`now`, quando
 * mudou) é só do mestre: renomear uma entrada privada não chega a quem recebeu o nome antigo.
 */
async function identityNames(campaignId: string, rows: Identity[]): Promise<(row: Identity) => { name: string | null; now: string | null }> {
    const ids = [...new Set(rows.flatMap(({ identity, entryId }) => (identity ? [identity.entryId ?? entryId] : [])))]
    const docs = ids.length ? await JournalEntries.find({ campaignId, deletedAt: null, _id: { $in: ids } }).select({ "draft.title": 1, "draft.aliases": 1 }).lean<Pick<JournalEntryDoc, "_id" | "draft">[]>() : []
    const byId = new Map(docs.map((doc) => [String(doc._id), doc.draft]))
    return ({ identity, entryId }) => {
        if (!identity) return { name: null, now: null }
        if (identity.entryId) {
            const title = byId.get(identity.entryId)?.title
            const name = title === undefined ? null : (identity.name ?? null)
            return { name, now: title !== undefined && title !== name ? title : null }
        }
        const key = nameKey(identity.alias ?? "")
        return { name: (byId.get(entryId)?.aliases ?? []).find((alias) => nameKey(alias.name) === key)?.name ?? null, now: null }
    }
}

/** Quando uma entrega chegou: o começo da sessão ou, sem ela, a hora em que o mestre contou. */
export const sinceIn = (sessions: CampaignSessions | null) => (grant: KnowledgeGrant) => sessions?.of(grant.session)?.startedAt ?? new Date(grant.at).getTime()
/** De duas entregas à mesma pessoa (a dela e a do grupo), vale a que chegou primeiro. */
export function grantOf(row: Pick<JournalKnowledgeDoc, "grants">, viewer: Pick<Reader, "memberId" | "owner">, since: (grant: KnowledgeGrant) => number): KnowledgeGrant | null {
    const mine = row.grants.filter(({ to }) => viewer.owner || to === PARTY || to === viewer.memberId)
    return mine.sort((a, b) => since(a) - since(b) || Number(a.to === PARTY) - Number(b.to === PARTY))[0] ?? null
}

export interface KnowledgeMoment {
    session: string
    startedAt: number
    /** Só estas entradas; sem ela, todas as pedidas. */
    only?: ReadonlySet<string>
}
/** Hoje (`undefined`) ou uma sessão: até ali vale o que foi descoberto nela ou antes. Sem sessão registrada, a hora em que o mestre contou. */
type Moment = KnowledgeMoment | undefined

/** O que o leitor sabe sobre estas entradas, na ordem em que soube. Sem `entryIds`, sobre todas. O mestre recebe também a verdade e para quem contou. */
export const knowledgeFor = async (viewer: JournalViewer, entryIds?: string[], filter?: QueryFilter<JournalKnowledgeDoc>): Promise<Map<string, Known[]>> => (await knowledgeAt(viewer, [undefined], entryIds, filter))[0]!

/** O mesmo, em cada um destes momentos: um nome descoberto depois não aparece no que a pessoa lia antes. */
export async function knowledgeAt(viewer: JournalViewer, moments: readonly Moment[], entryIds?: string[], filter: QueryFilter<JournalKnowledgeDoc> = {}): Promise<Map<string, Known[]>[]> {
    if (!moments.length || (entryIds && !entryIds.length)) return moments.map(() => new Map())
    const { owner } = viewer
    const found = await JournalKnowledge.find({ $and: [knowledgeFilter(viewer), ...(entryIds ? [{ entryId: { $in: entryIds } }] : []), filter] })
        .select(owner ? { history: 0 } : PLAYER_FIELDS)
        .sort({ createdAt: 1, _id: 1 })
        .lean<JournalKnowledgeDoc[]>()
    return projectKnowledge(viewer, found, moments)
}

/** `unseen`: a prévia do mestre conta com a entrada já liberada. */
export async function projectKnowledge(viewer: JournalViewer, found: JournalKnowledgeDoc[], moments: readonly Moment[], unseen = false): Promise<Map<string, Known[]>[]> {
    const maps = moments.map(() => new Map<string, Known[]>())
    if (!found.length) return maps
    const { campaignId, owner } = viewer
    const entries = new Map(
        (await JournalEntries.find({ ...journalVisibilityFilter(unseen ? { ...viewer, owner: true } : viewer), _id: { $in: [...new Set(found.map((row) => row.entryId))] } }).select({ "draft.aliases": 1 }).lean<Pick<JournalEntryDoc, "_id" | "draft">[]>()).map((doc) => [String(doc._id), doc.draft.aliases ?? []]),
    )
    const rows = found.filter((row) => entries.has(row.entryId) && (owner || row.grants.length))
    if (!rows.length) return maps

    const [nameOf, sessions] = await Promise.all([identityNames(campaignId, rows), rows.some((row) => row.grants.some((grant) => grant.session)) ? campaignSessions(campaignId) : null])
    const since = sinceIn(sessions)
    const today = rows.flatMap((row) => {
        const grant = grantOf(row, viewer, since)
        const { name } = nameOf(row)
        // A identidade cujo nome deixou de existir não diz mais nada sozinha.
        return (grant || owner) && (row.kind !== "identity" || name || row.text) ? [{ row, grant, name }] : []
    })
    // O recorte vem antes de resolver nomes e textos: cada momento só conhece as identidades que já tinham sido reveladas.
    const picked = moments.flatMap((moment, at) =>
        today.flatMap(({ row, grant, name }) => {
            if (moment?.only && !moment.only.has(row.entryId)) return []
            const from = grant ? since(grant) : new Date(row.createdAt).getTime()
            return !moment || (grant && sessions?.of(grant.session)?.id === moment.session) || from <= moment.startedAt ? [{ row, grant, name, at, from }] : []
        }),
    )
    // Um apelido secreto que o próprio leitor recebeu pode aparecer no que ele sabe; os outros, nunca.
    const told = moments.map(() => new Map<string, Set<string>>())
    for (const { row, name, at } of picked) if (name) told[at]!.set(row.entryId, (told[at]!.get(row.entryId) ?? new Set()).add(nameKey(name)))
    const hide = (at: number, entryId: string, text: string) => {
        if (owner) return text
        const secrets = (entries.get(entryId) as JournalAlias[]).flatMap((alias) => (alias.secret && !told[at]!.get(entryId)?.has(nameKey(alias.name)) ? [alias.name] : []))
        return secrets.length ? hideAliases(text, secrets) : text
    }
    const linked = picked.flatMap(({ row }) => [row.believerId, row.identity?.entryId].flatMap((id) => id ?? []))
    const [{ refs, items }, names] = await Promise.all([
        projectTexts(viewer, [...picked.map(({ row, at }) => hide(at, row.entryId, row.text)), ...picked.map(({ row, grant, at }) => hide(at, row.entryId, grant?.how ?? ""))], linked, true),
        memberNames(campaignId, picked.flatMap(({ row, grant }) => [...(grant?.to === PARTY || owner ? (grant?.by ?? []) : []), ...(owner ? row.grants.map(({ to }) => to) : [])])),
    ])
    const badges = new Map((await mentionDtos(viewer, refs.docs)).map((mention) => [mention.id, mention]))
    const known = picked.map(({ row, grant, name, at, from }, index): Known & { at: number } => {
        const session = sessions?.of(grant?.session)
        const mine = Boolean(grant?.by.includes(viewer.memberId))
        const group = grant?.to === PARTY
        return {
            at,
            entryId: row.entryId,
            since: from,
            dto: {
                id: String(row._id),
                kind: row.kind,
                ...items[index]!,
                shown: row.shown,
                believer: badges.get(row.believerId ?? "") ?? null,
                identity: name ? { name, entry: badges.get(row.identity?.entryId ?? "") ?? null } : null,
                discovery: {
                    how: withoutJournalLinks(items[picked.length + index]!.text),
                    session: session ? sessionDto(viewer, session) : null,
                    at: new Date(grant?.at ?? row.createdAt).toISOString(),
                    // O nome de outra pessoa só aparece no que é do grupo: fora dele, diria que mais alguém sabe.
                    who: mine ? "you" : group ? "group" : null,
                    names: group || owner ? (grant?.by ?? []).flatMap((id) => names.get(id) ?? []) : [],
                },
                ...(owner ? { master: { truth: row.truth, to: row.grants.map(({ to }) => (to === PARTY ? "Grupo todo" : (names.get(to) ?? "Jogador"))) } } : {}),
            },
        }
    })
    for (const { at, ...item } of known.sort((a, b) => a.since - b.since)) maps[at]!.set(item.entryId, [...(maps[at]!.get(item.entryId) ?? []), item])
    return maps
}

/** O que o leitor sabe e que contém o termo, por entrada. O índice é do texto do mestre: o resultado é conferido no que o leitor recebe. */
export async function knowledgeMatching(viewer: JournalViewer, query: string, only?: "identity"): Promise<Map<string, Known[]>> {
    const term = foldAccents(query.trim())
    if (!term) return new Map()
    const matches = await knowledgeFor(viewer, undefined, {
        ...(only ? { kind: only } : {}),
        search: { $regex: term.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&") },
    })
    const hits = [...matches].flatMap(([id, list]) => {
        const kept = list.filter(({ dto }) => foldAccents(only ? (dto.identity?.name ?? "") : knownText(dto)).includes(term))
        return kept.length ? [[id, kept] as const] : []
    })
    return new Map(hits)
}

/** Texto simples de uma informação, para a busca e os trechos. */
export const knownText = ({ text, identity }: Pick<JournalKnowledgeDto, "text" | "identity">) => [identity?.name, withoutJournalLinks(text)].filter(Boolean).join("\n")
/** Nomes que o leitor recebeu para uma entrada. */
export const knownNames = (list: readonly Known[] | undefined) => [...new Set((list ?? []).flatMap(({ dto }) => dto.identity?.name ?? []))]

/** Prende a resposta do Agente ao que ele leu, com os mesmos campos que a ferramenta entrega: retirar, corrigir ou deixar de mostrar algo muda a referência. */
export const knowledgeRef = ({ id, kind, text, shown, believer, identity, discovery }: JournalKnowledgeDto) =>
    `${id}/${createHash("sha256").update(JSON.stringify([kind, text, shown, believer?.title ?? null, identity?.name ?? null, discovery.how, discovery.session && [discovery.session.startedAt, discovery.session.when ?? null], discovery.who === "you", discovery.names])).digest("hex").slice(0, 32)}`
/** Referências que o leitor ainda vê como foram entregues. O mestre guarda só os ids: corrigir não tira nada dele. */
export async function visibleKnowledge(viewer: JournalViewer, refs: string[]): Promise<string[]> {
    if (!refs.length) return []
    const ids = [...new Set(refs.map((ref) => ref.split("/")[0]!))].filter(hex)
    const filter = { _id: { $in: ids } }
    const known = [...(await knowledgeFor(viewer, undefined, filter)).values()].flat()
    if (!viewer.owner) {
        // A linha do tempo entrega cada descoberta como era na sessão dela.
        const moments = new Map(known.flatMap(({ dto: { discovery }, since }) => (discovery.session ? [[discovery.session.id, { session: discovery.session.id, startedAt: since }] as const] : [])))
        const then = (await knowledgeAt(viewer, [...moments.values()], undefined, filter)).flatMap((map) => [...map.values()].flat())
        return [...known, ...then].map(({ dto }) => knowledgeRef(dto))
    }
    const seen = new Set(known.map(({ dto }) => dto.id))
    return refs.filter((ref) => seen.has(ref.split("/")[0]!))
}

/** Seção "O que se sabe" do mestre: tudo sobre a entrada, com a verdade, os NPCs e o histórico. */
export async function entryKnowledge(viewer: JournalViewer, entryId: string): Promise<EntryKnowledgeDto> {
    if (!viewer.owner || !hex(entryId)) throw missing()
    const { campaignId } = viewer
    const entry = await JournalEntries.findOne({ campaignId, _id: entryId, deletedAt: null }).select({ revision: 1, visibility: 1, publication: 1 }).lean<Pick<JournalEntryDoc, "revision" | "visibility" | "publication">>()
    if (!entry) throw missing()
    const [rows, about, sessions] = await Promise.all([
        JournalKnowledge.find({ campaignId, entryId, deletedAt: null }).sort({ createdAt: 1, _id: 1 }).lean<JournalKnowledgeDoc[]>(),
        JournalKnowledge.find({ campaignId, "npcs.entryId": entryId, deletedAt: null }).sort({ createdAt: 1, _id: 1 }).limit(100).lean<JournalKnowledgeDoc[]>(),
        campaignSessions(campaignId),
    ])
    const visibility = publicOf(entry) ? entry.visibility : { mode: "master" as const, memberIds: [] }
    return {
        revision: entry.revision,
        readers: readersOf(visibility),
        items: await masterDtos(viewer, rows, visibility, sessions),
        known: await knownBy(viewer, entryId, about),
        sessions: sessions.list.map((session) => ({ ...sessionDto(viewer, session), title: session.title, ...(session.play ? { play: session.play } : {}) })),
    }
}

async function knownBy(viewer: JournalViewer, npc: string, rows: JournalKnowledgeDoc[]): Promise<EntryKnowledgeDto["known"]> {
    const refs = await visibleRefs(viewer, rows.map((row) => row.entryId), [])
    const badges = new Map((await mentionDtos(viewer, refs.docs)).map((mention) => [mention.id, mention]))
    return rows.flatMap((row) => {
        const stance = row.npcs.find(({ entryId }) => entryId === npc)
        const entry = badges.get(row.entryId)
        return stance && entry ? [{ id: String(row._id), entry, stance: stance.stance, note: stance.note, text: withoutJournalLinks(row.text) }] : []
    })
}

async function masterDtos(viewer: JournalViewer, rows: JournalKnowledgeDoc[], visibility: JournalEntryDoc["visibility"], sessions: CampaignSessions): Promise<MasterKnowledgeDto[]> {
    if (!rows.length) return []
    const [{ refs, items }, nameOf, authors] = await Promise.all([
        projectTexts(viewer, rows.map((row) => row.text), rows.flatMap((row) => [...(row.believerId ? [row.believerId] : []), ...row.npcs.map((npc) => npc.entryId)])),
        identityNames(viewer.campaignId, rows),
        userLabels(rows.flatMap((row) => row.history.map((item) => item.by))),
    ])
    const badges = new Map((await mentionDtos(viewer, refs.docs)).map((mention): [string, JournalMentionDto] => [mention.id, mention]))
    const record = ({ how, session: id, by, at }: Omit<KnowledgeGrant, "to" | "also">) => {
        const session = sessions.of(id)
        return { how, by: [...by], at: new Date(at).toISOString(), session: session ? sessionDto(viewer, session) : null }
    }
    return rows.map((row, index) => ({
        id: String(row._id),
        entryId: row.entryId,
        kind: row.kind,
        // O texto como ele escreveu: é o que o diálogo edita.
        text: row.text,
        mentions: items[index]!.mentions,
        identity: row.identity?.entryId ? { entryId: row.identity.entryId } : row.identity?.alias ? { alias: row.identity.alias } : null,
        identityName: nameOf(row).name,
        identityNow: nameOf(row).now,
        shown: row.shown,
        believer: badges.get(row.believerId ?? "") ?? null,
        truth: row.truth,
        npcs: row.npcs.flatMap(({ entryId, stance, note }) => (badges.has(entryId) ? [{ entry: badges.get(entryId)!, stance, note }] : [])),
        grants: row.grants.map(({ to, also, ...grant }) => ({ to, ...record(grant), ...(also?.length ? { also: also.map(record) } : {}) })),
        waiting: waitingFor(row.grants, visibility),
        history: [...row.history].reverse().map(({ at, by, action, text, added, removed }) => ({ at: new Date(at).toISOString(), by: authors.get(by)?.name ?? "Mestre", action, ...(typeof text === "string" ? { text } : {}), added: [...added], removed: [...removed] })),
        revision: row.revision,
        updatedAt: new Date(row.updatedAt).toISOString(),
    }))
}
