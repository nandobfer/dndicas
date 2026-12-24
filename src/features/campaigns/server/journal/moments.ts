import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { hideAliases, mentions, nameKey } from "../../journal/aliases"
import { withoutHiddenBlocks } from "../../journal/blocks"
import { detailTexts, hasDetail, mapDetailTexts } from "../../journal/details"
import { relationKey } from "../../journal/relations"
import type { JournalEntryDto, JournalMomentsDto } from "../../journal/types"
import type { JournalEntryDoc, JournalPublication } from "../../models/journal"
import { publicWhen, type PlayWhen } from "../../play/when"
import { JournalMoments, type JournalMomentDoc } from "../../models/journal-moments"
import { analyses } from "../../models/session-analysis"
import { missing } from "../access"
import { sourceHeads } from "../analysis/source"
import { publicText, secretNames } from "./blocks"
import { assetsOf, entryDtos, momentsFor } from "./dto"
import { entryChanged, findVisibleEntry, ownerTransaction } from "./entries"
import type { JournalViewer } from "./visibility"

/**
 * "Na sessão de… × Hoje" (DND-132). O jogador só recebe uma época se via a entrada naquele momento e ainda a vê hoje. Links, apelidos
 * secretos e anexos passam pelas regras de agora, e o que o mestre restringe fecha as épocas anteriores para todos.
 */
const MAX_SESSIONS = 60

/** Esconde dos jogadores as épocas já guardadas. Devolve quantas estavam visíveis. */
export async function closeMoments(campaignId: string, entryId: string, session: ClientSession): Promise<number> {
    return (await JournalMoments.updateMany({ campaignId, entryId, closed: false }, { $set: { closed: true } }, { session })).modifiedCount
}

const rowsOf = (text: string) => text.split("\n").map((row) => row.replace(/^[>\s]+/, "").trim()).filter((row) => row && !row.startsWith("[!"))
function hiddenRows(body: string): Set<string> {
    const visible = new Set(rowsOf(withoutHiddenBlocks(body)))
    return new Set(rowsOf(body).filter((row) => !visible.has(row)))
}
type Shown = Pick<JournalEntryDoc, "draft" | "visibility">

/** O mestre passou a esconder algo que alguém podia ler: quem vê, um apelido, um detalhe, uma relação ou um trecho. */
export async function closeIfNarrowed(campaignId: string, entryId: string, before: Shown, next: Shown, session: ClientSession): Promise<void> {
    const seen = before.visibility
    const sees = next.visibility
    const lost = seen.mode !== "master" && (sees.mode === "master" || (sees.mode === "members" && (seen.mode === "party" || seen.memberIds.some((id) => !sees.memberIds.includes(id)))))
    const known = new Set(secretNames(before.draft).map(nameKey))
    const secret = secretNames(next.draft).some((name) => !known.has(nameKey(name)))
    const kept = new Set(next.draft.details?.shared ?? [])
    const details = before.draft.details
    const unshared = details?.shared.some((field) => !kept.has(field) && hasDetail(details, field))
    const open = new Set(before.draft.relations.flatMap((relation) => (relation.hidden ? [] : [relationKey(relation)])))
    const hushed = next.draft.relations.some((relation) => relation.hidden && open.has(relationKey(relation)))
    if (lost || secret || unshared || hushed) return void (await closeMoments(campaignId, entryId, session))
    const already = hiddenRows(before.draft.body)
    const hidden = [...hiddenRows(next.draft.body)].filter((row) => !already.has(row))
    if (!hidden.length) return
    const rows = await JournalMoments.find({ campaignId, entryId, closed: false }).select({ "publication.body": 1 }).session(session).lean<Pick<JournalMomentDoc, "publication">[]>()
    if (rows.some(({ publication }) => hidden.some((row) => publication?.body.includes(row)))) await closeMoments(campaignId, entryId, session)
}

/** A cópia de uma época pelas regras de hoje; `null` quando não sobra algo seguro. */
function todayRules(publication: JournalPublication, secrets: string[]): JournalPublication | null {
    if (secrets.some((name) => mentions(publication.title, name))) return null
    const hide = (text: string) => hideAliases(text, secrets)
    try {
        return {
            ...publication,
            body: publicText(publication.body, secrets),
            tags: publication.tags.filter((tag) => hide(tag) === tag),
            aliases: (publication.aliases ?? []).filter((alias) => !alias.secret && !secrets.some((name) => mentions(alias.name, name))),
            relations: publication.relations.map((relation) => ({ ...relation, label: hide(relation.label ?? ""), context: hide(relation.context ?? "") })),
            timeline: publication.timeline && { ...publication.timeline, label: hide(publication.timeline.label ?? "") },
            details: publication.details && detailTexts(publication.details).length ? mapDetailTexts(publication.details, hide) : publication.details,
        }
    } catch (error) {
        if (error instanceof DomainError) return null
        throw error
    }
}

export async function readMoments(viewer: JournalViewer, entryId: string): Promise<JournalMomentsDto> {
    const live = await findVisibleEntry(viewer, entryId)
    const { campaignId, owner } = viewer
    const rows = await JournalMoments.find({ ...momentsFor(viewer), entryId })
        .sort({ startedAt: -1 })
        .limit(MAX_SESSIONS)
        .lean<JournalMomentDoc[]>()
    const secrets = secretNames(live.draft)
    const content = owner ? live.draft : live.publication!
    const shown = rows.flatMap((row): { row: JournalMomentDoc; doc: JournalEntryDoc }[] => {
        const publication = owner ? null : todayRules(row.publication!, secrets)
        if (!owner && !publication) return []
        // Quem vê, a ficha e o retrato são os de hoje.
        return [{ row, doc: { ...live, kind: row.now.kind, happened: row.now.happened, draft: { ...row.now.draft, subject: live.draft.subject }, publication: publication && { ...publication, subject: live.publication?.subject ?? null } } }]
    })
    const files = new Set(assetsOf(content))
    const entries = await entryDtos(viewer, shown.map(({ doc }) => doc))
    const strip = ({ master: _master, moments: _moments, ...entry }: JournalEntryDto): JournalEntryDto => ({ ...entry, attachments: entry.attachments.filter((file) => files.has(file.id)), images: entry.images.filter((file) => files.has(file.id)) })

    // O jogador só fica sabendo das sessões cuja gravação ele pode abrir e das que têm uma época para ele.
    const heads = await sourceHeads(campaignId, (await analyses().find({ campaignId }).project<{ _id: string }>({ _id: 1 }).toArray()).map((row) => row._id))
    const dates = new Map([...heads].flatMap(([id, { startedAt, shared }]) => (owner || shared.size ? [[id, startedAt] as const] : [])))
    for (const { row } of shown) dates.set(row.session, row.startedAt)
    const certainty = (id: string): { when?: PlayWhen } => {
        const when = heads.get(id)?.when
        return when ? { when: owner ? when : publicWhen(when) } : {}
    }
    return {
        sessions: [...dates]
            .sort(([, a], [, b]) => b - a)
            .slice(0, MAX_SESSIONS)
            // Sem época própria, vale a última antes daquela sessão; nunca uma posterior.
            .map(([id, startedAt]) => ({ id, startedAt, ...certainty(id), moment: shown.find(({ row }) => row.session === id)?.row.session ?? shown.find(({ row }) => row.startedAt <= startedAt)?.row.session ?? null })),
        moments: entries.map((entry, i) => ({ session: shown[i]!.row.session, startedAt: shown[i]!.row.startedAt, ...certainty(shown[i]!.row.session), entry: strip(entry) })),
        ...(owner ? { open: rows.some((row) => !row.closed && row.publication && row.readers.length > 0) } : {}),
    }
}

/** "Ocultar épocas anteriores": os jogadores passam a ver só o texto de hoje. */
export async function hideMoments(campaignId: string, userId: string, entryId: string): Promise<{ hidden: number }> {
    if (!mongoose.isObjectIdOrHexString(entryId)) throw missing()
    const { viewer, doc, hidden } = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const doc = await findVisibleEntry(viewer, entryId)
        return { viewer, doc, hidden: await closeMoments(viewer.campaignId, entryId, session) }
    })
    if (hidden) await entryChanged(viewer, entryId, "ocultar-epocas", { kind: "visibility", before: doc.visibility, after: doc.visibility })
    return { hidden }
}
