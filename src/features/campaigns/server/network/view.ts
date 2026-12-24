import { DomainError } from "@/lib/api/route"
import { nameKey } from "../../journal/aliases"
import type { JournalDetails } from "../../journal/details"
import { relationKey, relationOf } from "../../journal/relations"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { JournalMoments, type JournalMomentDoc } from "../../models/journal-moments"
import { NETWORK_DETAILS, type NetworkDto, type NetworkLinkDto, type NetworkNodeDto } from "../../network/types"
import { atOnce } from "../atlas/view"
import { mentionDtos, momentsFor } from "../journal/dto"
import { contentOf, journalVisibilityFilter, type JournalViewer } from "../journal/visibility"
import { loadNights, momentDto, type NetworkNight } from "./sessions"

/**
 * A rede de cada leitor (DND-139), por lista explícita de campos e num instante só do banco. Do jogador, só entra a cópia pública das
 * entradas que ele vê; uma ligação existe quando ele vê as duas pontas. Vizinhos, caminhos e contagens são feitos na tela, sobre isto.
 */
const FIELDS = ["title", "status", "subject", "aliases", "relations", "details.holder", "details.location"] as const
type Row = Pick<JournalEntryDoc, "_id" | "kind" | "draft" | "publication" | "visibility" | "revision">
type Past = Pick<JournalMomentDoc, "entryId" | "now" | "publication">

const unknownSession = () => new DomainError(404, "Esta sessão não está disponível.", "SESSION_NOT_FOUND")

export async function readNetwork(viewer: JournalViewer, at: string | null = null, { readOnly = false } = {}): Promise<NetworkDto> {
    const { campaignId, owner } = viewer
    const root = owner ? "draft" : "publication"
    const { rows, nights, night, past } = await atOnce(async (session) => {
        const rows = await JournalEntries.find(journalVisibilityFilter(viewer))
            .select({ kind: 1, visibility: 1, ...(owner ? { revision: 1 } : { "publication.kind": 1 }), ...Object.fromEntries(FIELDS.map((field) => [`${root}.${field}`, 1])) })
            .sort({ _id: 1 })
            .session(session)
            .lean<Row[]>()
        const nights = await loadNights(viewer, session)
        const night = at ? nights.byId(at) : null
        if (at && !night) throw unknownSession()
        return { rows, nights, night, past: night ? await lastMoments(viewer, night, session) : null }
    })
    const mentions = await mentionDtos(viewer, rows)
    const twins = owner ? twinsOf(rows) : null
    const visible = new Set(rows.map((row) => String(row._id)))
    const nodes = rows.map((row, i): NetworkNodeDto => {
        const { id, kind, title, status, portraitUrl } = mentions[i]!
        const then = past?.get(id)
        return {
            id,
            kind,
            title,
            aliases: (contentOf(row, viewer)?.aliases ?? []).flatMap((alias) => (alias.secret ? [] : [alias.name])),
            // Numa sessão passada, sem época não se sabe: melhor nada que a situação de hoje.
            status: past ? ((owner ? then?.now.draft.status : then?.publication?.status) ?? null) : status,
            portraitUrl,
            ...(twins ? { master: { revision: row.revision, visibility: { mode: row.visibility.mode, memberIds: [...row.visibility.memberIds] }, twins: twins.get(id) ?? [] } } : {}),
        }
    })
    const links = rows.flatMap((row): NetworkLinkDto[] => {
        const from = String(row._id)
        const content = contentOf(row, viewer)
        const then = past?.get(from)
        const details = past ? (owner ? then?.now.draft.details : then?.publication?.details) : content?.details
        return [...(content?.relations ?? []).flatMap((relation) => relationLink(from, relation)), ...detailLinks(from, details)].filter((link) => link.to !== from && visible.has(link.to))
    })

    function relationLink(from: string, stored: Parameters<typeof relationOf>[0]): NetworkLinkDto[] {
        const relation = relationOf(stored)
        if (relation.hidden && !owner) return []
        const [since, until] = [nights.of(relation.since), nights.of(relation.until)]
        let ended = Boolean(relation.until)
        if (night) {
            if (since && since.startedAt > night.startedAt) return []
            if (until && until.startedAt <= night.startedAt) return []
            // Terminou depois: naquela sessão ainda valia. Sem data conhecida, continua marcada como encerrada.
            if (until) ended = false
        }
        const key = relationKey(relation)
        return [
            {
                id: `${from}:${key}`,
                key,
                from,
                to: relation.entryId,
                type: relation.type ?? null,
                detail: null,
                mutual: Boolean(relation.mutual),
                label: relation.label,
                context: relation.context ?? "",
                doubtful: Boolean(relation.doubtful),
                ended,
                since: momentDto(campaignId, nights, relation.since),
                until: ended ? momentDto(campaignId, nights, relation.until) : null,
                ...(relation.hidden ? { hidden: true as const } : {}),
            },
        ]
    }

    return {
        canEdit: owner && viewer.status === "active" && !at && !readOnly,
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

/** A última época de cada entrada até a sessão. */
async function lastMoments(viewer: JournalViewer, night: NetworkNight, session: Parameters<typeof loadNights>[1] & object): Promise<Map<string, Past>> {
    const root = viewer.owner ? "now.draft" : "publication"
    const rows = await JournalMoments.find({ ...momentsFor(viewer), startedAt: { $lte: night.startedAt } })
        .select({ entryId: 1, [`${root}.status`]: 1, [`${root}.details.holder`]: 1, [`${root}.details.location`]: 1 })
        .sort({ startedAt: 1, _id: 1 })
        .session(session)
        .lean<Past[]>()
    return new Map(rows.map((row) => [row.entryId, row]))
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
