import { createHash } from "node:crypto"
import type { QueryFilter } from "mongoose"
import { accentInsensitivePattern, foldAccents } from "@/features/campaign-shared/journal/search"
import { hideAliases, nameKey, type JournalAlias } from "../../journal/aliases"
import { PARTY, waitingFor, type EntryKnowledgeDto, type JournalKnowledgeDto, type MasterKnowledgeDto } from "../../journal/knowledge"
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
/** Nomes por trás das identidades: o apelido como está hoje na entrada, ou o título da outra entrada. */
async function identityNames(campaignId: string, rows: Identity[]): Promise<(row: Identity) => string | null> {
    const ids = [...new Set(rows.flatMap(({ identity, entryId }) => (identity ? [identity.entryId ?? entryId] : [])))]
    const docs = ids.length ? await JournalEntries.find({ campaignId, deletedAt: null, _id: { $in: ids } }).select({ "draft.title": 1, "draft.aliases": 1 }).lean<Pick<JournalEntryDoc, "_id" | "draft">[]>() : []
    const byId = new Map(docs.map((doc) => [String(doc._id), doc.draft]))
    return ({ identity, entryId }) => {
        if (!identity) return null
        if (identity.entryId) return byId.get(identity.entryId)?.title ?? null
        const key = nameKey(identity.alias ?? "")
        return (byId.get(entryId)?.aliases ?? []).find((alias) => nameKey(alias.name) === key)?.name ?? null
    }
}

/** De duas entregas à mesma pessoa (a dela e a do grupo), vale a que chegou primeiro. */
function grantOf(row: Pick<JournalKnowledgeDoc, "grants">, viewer: Reader, since: (grant: KnowledgeGrant) => number): KnowledgeGrant | null {
    const mine = row.grants.filter(({ to }) => viewer.owner || to === PARTY || to === viewer.memberId)
    return mine.sort((a, b) => since(a) - since(b) || Number(a.to === PARTY) - Number(b.to === PARTY))[0] ?? null
}

/** O que o leitor sabe sobre estas entradas, na ordem em que soube. Sem `entryIds`, sobre todas. O mestre recebe também a verdade e para quem contou. */
export async function knowledgeFor(viewer: JournalViewer, entryIds?: string[], filter: QueryFilter<JournalKnowledgeDoc> = {}): Promise<Map<string, Known[]>> {
    if (entryIds && !entryIds.length) return new Map()
    const { owner } = viewer
    const found = await JournalKnowledge.find({ $and: [knowledgeFilter(viewer), ...(entryIds ? [{ entryId: { $in: entryIds } }] : []), filter] })
        .select(owner ? { history: 0 } : PLAYER_FIELDS)
        .sort({ createdAt: 1, _id: 1 })
        .lean<JournalKnowledgeDoc[]>()
    return projectKnowledge(viewer, found)
}

/** `unseen`: a prévia do mestre conta com a entrada já liberada. */
export async function projectKnowledge(viewer: JournalViewer, found: JournalKnowledgeDoc[], unseen = false): Promise<Map<string, Known[]>> {
    if (!found.length) return new Map()
    const { campaignId, owner } = viewer
    const entries = new Map(
        (await JournalEntries.find({ ...journalVisibilityFilter(unseen ? { ...viewer, owner: true } : viewer), _id: { $in: [...new Set(found.map((row) => row.entryId))] } }).select({ "draft.aliases": 1 }).lean<Pick<JournalEntryDoc, "_id" | "draft">[]>()).map((doc) => [String(doc._id), doc.draft.aliases ?? []]),
    )
    const rows = found.filter((row) => entries.has(row.entryId) && (owner || row.grants.length))
    if (!rows.length) return new Map()

    const [nameOf, sessions] = await Promise.all([identityNames(campaignId, rows), rows.some((row) => row.grants.some((grant) => grant.session)) ? campaignSessions(campaignId) : null])
    const since = (grant: KnowledgeGrant) => sessions?.of(grant.session)?.startedAt ?? new Date(grant.at).getTime()
    const picked = rows.flatMap((row) => {
        const grant = grantOf(row, viewer, since)
        const name = nameOf(row)
        // A identidade cujo nome deixou de existir não diz mais nada sozinha.
        return (grant || owner) && (row.kind !== "identity" || name || row.text) ? [{ row, grant, name }] : []
    })
    // Um apelido secreto que o próprio leitor recebeu pode aparecer no que ele sabe; os outros, nunca.
    const told = new Map<string, Set<string>>()
    for (const { row, name } of picked) if (name) told.set(row.entryId, (told.get(row.entryId) ?? new Set()).add(nameKey(name)))
    const hide = (entryId: string, text: string) => {
        if (owner) return text
        const secrets = (entries.get(entryId) as JournalAlias[]).flatMap((alias) => (alias.secret && !told.get(entryId)?.has(nameKey(alias.name)) ? [alias.name] : []))
        return secrets.length ? hideAliases(text, secrets) : text
    }
    const linked = picked.flatMap(({ row }) => [row.believerId, row.identity?.entryId].flatMap((id) => id ?? []))
    const [{ refs, items }, names] = await Promise.all([
        projectTexts(viewer, [...picked.map(({ row }) => hide(row.entryId, row.text)), ...picked.map(({ row, grant }) => hide(row.entryId, grant?.how ?? ""))], linked, true),
        memberNames(campaignId, picked.flatMap(({ row, grant }) => [...(grant?.to === PARTY || owner ? (grant?.by ?? []) : []), ...(owner ? row.grants.map(({ to }) => to) : [])])),
    ])
    const badges = new Map((await mentionDtos(viewer, refs.docs)).map((mention) => [mention.id, mention]))
    const known = picked.map(({ row, grant, name }, index): Known => {
        const session = sessions?.of(grant?.session)
        const mine = Boolean(grant?.by.includes(viewer.memberId))
        const group = grant?.to === PARTY
        return {
            entryId: row.entryId,
            since: grant ? since(grant) : new Date(row.createdAt).getTime(),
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
    const map = new Map<string, Known[]>()
    for (const item of known.sort((a, b) => a.since - b.since)) map.set(item.entryId, [...(map.get(item.entryId) ?? []), item])
    return map
}

/** O que o leitor sabe e que contém o termo, por entrada. O índice é do texto do mestre: o resultado é conferido no que o leitor recebe. */
export async function knowledgeMatching(viewer: JournalViewer, query: string, only?: "identity"): Promise<Map<string, Known[]>> {
    const term = foldAccents(query.trim())
    if (!term) return new Map()
    const titled = await JournalEntries.find({ campaignId: viewer.campaignId, deletedAt: null, "draft.title": { $regex: accentInsensitivePattern(query.trim()), $options: "i" } }).select({ _id: 1 }).lean()
    const matches = await knowledgeFor(viewer, undefined, {
        ...(only ? { kind: only } : {}),
        $or: [{ search: { $regex: term.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&") } }, { "identity.entryId": { $in: titled.map((row) => String(row._id)) } }],
    })
    const hits = [...matches].flatMap(([id, list]) => {
        const kept = list.filter(({ dto }) => foldAccents(only ? (dto.identity?.name ?? "") : knownText(dto)).includes(term))
        return kept.length ? [[id, kept] as const] : []
    })
    return new Map(hits)
}
export interface KnowledgeMoment {
    session: string
    startedAt: number
}
/** O que já se sabia numa sessão. Sem sessão registrada, vale a hora em que o mestre contou. */
export const knownUntil = (list: readonly Known[] | undefined, moment?: KnowledgeMoment): Known[] => (list ?? []).filter(({ dto, since }) => !moment || dto.discovery.session?.id === moment.session || since <= moment.startedAt)

/** Texto simples de uma informação, para a busca e os trechos. */
export const knownText = ({ text, identity }: Pick<JournalKnowledgeDto, "text" | "identity">) => [identity?.name, withoutJournalLinks(text)].filter(Boolean).join("\n")
/** Nomes que o leitor recebeu para uma entrada. */
export const knownNames = (list: readonly Known[] | undefined) => [...new Set((list ?? []).flatMap(({ dto }) => dto.identity?.name ?? []))]

/** Prende a resposta do Agente ao que ele leu: retirar, corrigir ou deixar de mostrar parte da informação muda a referência. */
export const knowledgeRef = ({ id, kind, text, shown, believer, identity, discovery }: JournalKnowledgeDto) =>
    `${id}/${createHash("sha256").update(JSON.stringify([kind, text, shown, believer?.title ?? null, identity?.name ?? null, discovery.how, discovery.names])).digest("hex").slice(0, 32)}`
/** Referências que o leitor ainda vê como foram entregues. O mestre guarda só os ids: corrigir não tira nada dele. */
export async function visibleKnowledge(viewer: JournalViewer, refs: string[]): Promise<string[]> {
    if (!refs.length) return []
    const ids = [...new Set(refs.map((ref) => ref.split("/")[0]!))].filter(hex)
    const known = [...(await knowledgeFor(viewer, undefined, { _id: { $in: ids } })).values()].flat()
    if (!viewer.owner) return known.map(({ dto }) => knowledgeRef(dto))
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
    return {
        revision: entry.revision,
        items: await masterDtos(viewer, rows, entry, sessions),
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

async function masterDtos(viewer: JournalViewer, rows: JournalKnowledgeDoc[], entry: Pick<JournalEntryDoc, "visibility" | "publication">, sessions: CampaignSessions): Promise<MasterKnowledgeDto[]> {
    if (!rows.length) return []
    const [{ refs, items }, nameOf, authors] = await Promise.all([
        projectTexts(viewer, rows.map((row) => row.text), rows.flatMap((row) => [...(row.believerId ? [row.believerId] : []), ...row.npcs.map((npc) => npc.entryId)])),
        identityNames(viewer.campaignId, rows),
        userLabels(rows.flatMap((row) => row.history.map((item) => item.by))),
    ])
    const badges = new Map((await mentionDtos(viewer, refs.docs)).map((mention): [string, JournalMentionDto] => [mention.id, mention]))
    const visibility = publicOf(entry) ? entry.visibility : { mode: "master" as const, memberIds: [] }
    return rows.map((row, index) => ({
        id: String(row._id),
        entryId: row.entryId,
        kind: row.kind,
        // O texto como ele escreveu: é o que o diálogo edita.
        text: row.text,
        mentions: items[index]!.mentions,
        identity: row.identity?.entryId ? { entryId: row.identity.entryId } : row.identity?.alias ? { alias: row.identity.alias } : null,
        identityName: nameOf(row),
        shown: row.shown,
        believer: badges.get(row.believerId ?? "") ?? null,
        truth: row.truth,
        npcs: row.npcs.flatMap(({ entryId, stance, note }) => (badges.has(entryId) ? [{ entry: badges.get(entryId)!, stance, note }] : [])),
        grants: row.grants.map(({ to, how, session: id, by, at }) => {
            const session = sessions.of(id)
            return { to, how, by: [...by], at: new Date(at).toISOString(), session: session ? sessionDto(viewer, session) : null }
        }),
        waiting: waitingFor(row.grants, visibility),
        history: [...row.history].reverse().map(({ at, by, action, text, added, removed }) => ({ at: new Date(at).toISOString(), by: authors.get(by)?.name ?? "Mestre", action, ...(typeof text === "string" ? { text } : {}), added: [...added], removed: [...removed] })),
        revision: row.revision,
        updatedAt: new Date(row.updatedAt).toISOString(),
    }))
}
