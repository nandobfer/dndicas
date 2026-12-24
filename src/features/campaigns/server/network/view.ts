import { DomainError } from "@/lib/api/route"
import { hideAliases, nameKey } from "../../journal/aliases"
import type { JournalDetails } from "../../journal/details"
import { relationKey, relationOf, type JournalRelation } from "../../journal/relations"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { JournalMoments, type JournalMomentDoc } from "../../models/journal-moments"
import { NETWORK_DETAILS, type NetworkDto, type NetworkLinkDto, type NetworkNodeDto } from "../../network/types"
import { atOnce } from "../atlas/view"
import { aliasSecrets, linkTargets, mentionDtos, momentsFor, rewriteLinks } from "../journal/dto"
import { plainJournalText } from "../journal/markdown"
import { contentOf, journalVisibilityFilter, kindOf, type JournalViewer } from "../journal/visibility"
import { loadNights, momentDto, type NetworkNight } from "./sessions"

/**
 * A rede de cada leitor (DND-139), por lista explícita de campos e num instante só do banco. Do jogador, só entra a cópia pública das
 * entradas que ele vê; uma ligação existe quando ele vê as duas pontas. Vizinhos, caminhos e contagens são feitos na tela, sobre isto.
 */
const FIELDS = ["title", "status", "subject", "aliases", "relations", "details.holder", "details.location"] as const
type Row = Pick<JournalEntryDoc, "_id" | "kind" | "draft" | "publication" | "visibility" | "revision">
type Past = Pick<JournalMomentDoc, "entryId" | "session" | "now" | "publication">
interface History {
    /** Por entrada, a época da própria sessão ou a última antes dela, entre as que o leitor pode ver. */
    moments: Map<string, Past>
    /** Entradas cuja época é a da própria sessão. */
    own: ReadonlySet<string>
    /** Entradas cujo passado ele não pode ver. */
    sealed: ReadonlySet<string>
}

const unknownSession = () => new DomainError(404, "Esta sessão não está disponível.", "SESSION_NOT_FOUND")

export async function readNetwork(viewer: JournalViewer, at: string | null = null, { as = null }: { /** O participante do "Ver como jogador". */ as?: string | null } = {}): Promise<NetworkDto> {
    const { campaignId, owner } = viewer
    const root = owner ? "draft" : "publication"
    const { rows, nights, night, past, ties, secrets } = await atOnce(async (session) => {
        const rows = await JournalEntries.find(journalVisibilityFilter(viewer))
            .select({ kind: 1, visibility: 1, ...(owner ? { revision: 1 } : { "publication.kind": 1 }), ...Object.fromEntries(FIELDS.map((field) => [`${root}.${field}`, 1])) })
            .sort({ _id: 1 })
            .session(session)
            .lean<Row[]>()
        const nights = await loadNights(viewer, session)
        const night = at ? nights.byId(at) : null
        if (at && !night) throw unknownSession()
        const past = night ? await historyOf(viewer, night, session) : null
        const ties = new Map(rows.map((row) => [String(row._id), relationsAt(String(row._id), contentOf(row, viewer)?.relations ?? [], past)]))
        // O apelido pode ter virado secreto depois da publicação: o que vai para o jogador é conferido em toda leitura.
        const secrets = owner ? null : await aliasSecrets(campaignId, [...(past?.moments.keys() ?? []), ...[...ties.values()].flat().flatMap((relation) => linkTargets(relation.context ?? "").entries)], session)
        return { rows, nights, night, past, ties, secrets }
    })
    const mentions = await mentionDtos(viewer, rows)
    const twins = owner ? twinsOf(rows) : null
    const visible = new Map(rows.map((row) => [String(row._id), { kind: kindOf(row, viewer), title: contentOf(row, viewer)?.title ?? "" }]))
    /** Os textos do vínculo como o jogador os lê: os links já não levam a lugar nenhum. */
    const hide = (from: string, text: string) => hideAliases(text, secrets?.get(from) ?? [])
    const contextOf = (from: string, text: string) => (secrets ? hide(from, plainJournalText(rewriteLinks(text, { entries: visible, notes: new Set() }, secrets))) : text)

    /** Estado de uma entrada na sessão pedida: a época dela, se o leitor pode ver uma. */
    const stateThen = (id: string) => (owner ? past?.moments.get(id)?.now.draft : past?.moments.get(id)?.publication)
    const nodes = rows.map((row, i): NetworkNodeDto => {
        const { id, kind, title, status, portraitUrl } = mentions[i]!
        return {
            id,
            kind,
            title,
            aliases: (contentOf(row, viewer)?.aliases ?? []).flatMap((alias) => (alias.secret ? [] : [alias.name])),
            // Numa sessão passada, sem época não se sabe: melhor nada que a situação de hoje.
            status: past ? (stateThen(id)?.status ?? null) : status,
            // A imagem é pedida com a sessão do mestre: a prévia diz de quem é a cópia.
            portraitUrl: portraitUrl && as ? `${portraitUrl}?as=${encodeURIComponent(as)}` : portraitUrl,
            ...(twins ? { master: { revision: row.revision, visibility: { mode: row.visibility.mode, memberIds: [...row.visibility.memberIds] }, twins: twins.get(id) ?? [] } } : {}),
        }
    })
    const links = rows.flatMap((row): NetworkLinkDto[] => {
        const from = String(row._id)
        const details = past ? stateThen(from)?.details : contentOf(row, viewer)?.details
        return [...ties.get(from)!.flatMap((relation) => relationLink(from, relation)), ...detailLinks(from, details)].filter((link) => link.to !== from && visible.has(link.to))
    })

    function relationLink(from: string, relation: JournalRelation): NetworkLinkDto[] {
        if (relation.hidden && !owner) return []
        const key = relationKey(relation)
        const [since, until] = [nights.of(relation.since), nights.of(relation.until)]
        let ended = Boolean(relation.until)
        if (night) {
            // Duas sessões no mesmo horário: a data não diz qual veio antes, mas a época desta diz o que já valia nela.
            const own = past?.own.has(from) ? (stateThen(from)?.relations ?? []) : null
            const then = own?.find((row) => relationKey(row) === key)
            const tied = (other: NetworkNight) => other !== night && other.startedAt === night.startedAt
            if (since && (since.startedAt > night.startedAt || (tied(since) && own && !then))) return []
            if (until && until.startedAt <= night.startedAt && !(tied(until) && then && !then.until)) return []
            // Terminou depois: naquela sessão ainda valia. Sem data conhecida, continua marcada como encerrada.
            if (until) ended = false
        }
        return [
            {
                id: `${from}:${key}`,
                key,
                from,
                to: relation.entryId,
                type: relation.type ?? null,
                detail: null,
                mutual: Boolean(relation.mutual),
                label: hide(from, relation.label),
                context: contextOf(from, relation.context ?? ""),
                doubtful: Boolean(relation.doubtful),
                ended,
                since: momentDto(campaignId, nights, relation.since),
                until: ended ? momentDto(campaignId, nights, relation.until) : null,
                ...(relation.hidden ? { hidden: true as const } : {}),
            },
        ]
    }

    return {
        canEdit: owner && viewer.status === "active" && !at && !as,
        at: night?.dto.id ?? null,
        nodes,
        links,
        sessions: nights.list.map((item) => item.dto),
    }
}

/** "Com quem está" e "Local" da ficha: ligações derivadas, que só mudam no editor da entrada. */
const detailLinks = (from: string, details: Pick<JournalDetails, "holder" | "location"> | null | undefined): NetworkLinkDto[] =>
    NETWORK_DETAILS.flatMap((detail) => {
        const to = details?.[detail]
        return to ? [{ id: `${from}:detail-${detail}`, key: `detail-${detail}`, from, to, type: null, detail, mutual: false, label: "", context: "", doubtful: false, ended: false, since: null, until: null }] : []
    })

/**
 * As relações como estavam. O que cada uma dizia vem da época; quando começou, terminou ou saiu, da relação de hoje: é nela que ficam as
 * mudanças feitas à mão. A que não está na época vale pelas datas dela.
 */
function relationsAt(id: string, stored: readonly JournalRelation[], past: History | null): JournalRelation[] {
    const today = stored.map(relationOf)
    if (!past) return today
    if (past.sealed.has(id)) return []
    const moment = past.moments.get(id)
    const then = new Map((moment?.now?.draft.relations ?? moment?.publication?.relations ?? []).map((relation) => [relationKey(relation), relation]))
    return today.map((relation) => {
        const old = then.get(relationKey(relation))
        return old?.entryId === relation.entryId ? relationOf({ ...old, since: relation.since, until: relation.until, hidden: relation.hidden }) : relation
    })
}

/** As épocas da sessão ou, sem uma, as últimas antes dela. Para o jogador, a mesma regra do "Na sessão de…" do diário: sem uma que ele possa ver, a entrada não conta o passado. */
async function historyOf(viewer: JournalViewer, night: NetworkNight, session: Parameters<typeof loadNights>[1] & object): Promise<History> {
    const root = viewer.owner ? "now.draft" : "publication"
    const mine = [...night.analyses]
    const rows = await JournalMoments.find({ $and: [momentsFor(viewer), { $or: [{ session: { $in: mine } }, { startedAt: { $lte: night.startedAt } }] }] })
        .select({ entryId: 1, session: 1, [`${root}.status`]: 1, [`${root}.relations`]: 1, [`${root}.details.holder`]: 1, [`${root}.details.location`]: 1 })
        .sort({ startedAt: 1, _id: 1 })
        .session(session)
        .lean<Past[]>()
    // A última de cada entrada vence, e a da própria sessão vence todas: outra pode ter começado no mesmo instante.
    const ofNight = rows.filter((row) => night.analyses.has(row.session))
    const moments = new Map([...rows, ...ofNight].map((row) => [row.entryId, row]))
    const own = new Set(ofNight.map((row) => row.entryId))
    if (viewer.owner) return { moments, own, sealed: new Set() }
    const all = await JournalMoments.find({ campaignId: viewer.campaignId }).select({ entryId: 1, session: 1, startedAt: 1 }).sort({ startedAt: 1, _id: 1 }).session(session).lean<(Pick<JournalMomentDoc, "entryId" | "session" | "startedAt"> & { _id: unknown })[]>()
    const open = new Set((await JournalMoments.distinct("_id", momentsFor(viewer)).session(session)).map(String))
    // A época que vale na sessão ou, antes de todas, a primeira: ocultá-las esconde também o que veio antes delas.
    const nearest = new Map<string, string>()
    for (const row of all) if (row.startedAt <= night.startedAt || !nearest.has(row.entryId)) nearest.set(row.entryId, String(row._id))
    for (const row of all) if (night.analyses.has(row.session)) nearest.set(row.entryId, String(row._id))
    return { moments, own, sealed: new Set([...nearest].flatMap(([id, moment]) => (moments.has(id) || open.has(moment) ? [] : [id]))) }
}

/** Entradas do mesmo tipo com um nome em comum. */
function twinsOf(rows: Row[]): Map<string, string[]> {
    const named = new Map<string, Set<string>>()
    // Personagem e NPC são a mesma busca: um pode ter sido registrado como o outro.
    const group = ({ kind }: Row) => (kind === "character" ? "npc" : kind)
    for (const row of rows)
        for (const name of [row.draft.title, ...(row.draft.aliases ?? []).map((alias) => alias.name)]) {
            const key = `${group(row)}:${nameKey(name)}`
            named.set(key, (named.get(key) ?? new Set()).add(String(row._id)))
        }
    const twins = new Map<string, Set<string>>()
    for (const ids of named.values()) if (ids.size > 1) for (const id of ids) twins.set(id, new Set([...(twins.get(id) ?? []), ...[...ids].filter((other) => other !== id)]))
    return new Map([...twins].map(([id, others]) => [id, [...others].sort()]))
}
