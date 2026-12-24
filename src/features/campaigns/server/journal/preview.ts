import { nameKey } from "../../journal/aliases"
import { parseMarkdown } from "../../journal/blocks"
import type { JournalPreviewDto } from "../../journal/types"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { Characters, Npcs } from "../../models/preparation"
import { missing } from "../access"
import { entryDtos } from "./dto"
import { findVisibleEntry } from "./entries"
import { subjectRef } from "./subjects"
import { contentOf, journalVisibilityFilter, kindField, kindOf, type JournalViewer } from "./visibility"

/** Dados do tooltip de uma entrada (DND-125): o DTO do leitor, resumido, mais a última aparição e a ficha que ele pode abrir. */

const LEAD_CHARS = 600

/** Primeiros blocos do texto, sem cortar um bloco no meio (só o primeiro, se passar do limite, é cortado numa palavra). */
export function leadOf(body: string, max = LEAD_CHARS): string {
    if (body.length <= max) return body
    let end = 0
    for (const node of parseMarkdown(body).children ?? []) {
        const next = node.position?.end.offset ?? 0
        if (next > max) break
        end = next
    }
    if (end) return body.slice(0, end)
    // Cortar no meio de um link deixaria o destino à mostra.
    const inline = parseMarkdown(body).children?.[0]?.children ?? []
    for (const node of inline) {
        const next = node.position?.end.offset ?? 0
        if (next > max) {
            if (node.type === "text") end = body.lastIndexOf(" ", max)
            break
        }
        end = next
    }
    return `${body.slice(0, Math.max(0, end)).trimEnd()}…`
}

/** Capítulo ou acontecimento visível mais recente que cita a entrada. */
async function lastSeen(viewer: JournalViewer, entryId: string): Promise<JournalPreviewDto["lastSeen"]> {
    const root = viewer.owner ? "draft" : "publication"
    const doc = await JournalEntries.findOne({ ...journalVisibilityFilter(viewer), [kindField(viewer)]: { $in: ["chapter", "event"] }, [`${root}.refs`]: entryId, _id: { $ne: entryId } })
        .sort({ createdAt: -1, _id: -1 })
        .select({ kind: 1, "publication.kind": 1, "publication.title": 1, "draft.title": 1 })
        .lean<JournalEntryDoc>()
    return doc ? { id: String(doc._id), kind: kindOf(doc, viewer), title: contentOf(doc, viewer)!.title } : null
}

/**
 * Ficha do registro. O jogador só a recebe se já pode lê-la e se o nome dela é o que ele conhece (título ou apelido público):
 * "O Encapuzado" não entrega a ficha do Duque.
 */
async function sheetOf(viewer: JournalViewer, doc: JournalEntryDoc): Promise<JournalPreviewDto["sheet"]> {
    const content = contentOf(doc, viewer)
    if (!content?.subject) return null
    const { kind, id } = subjectRef(content.subject)
    const filter = { _id: id, campaignId: viewer.campaignId, active: true }
    const known = (name: string) => viewer.owner || [content.title, ...(content.aliases ?? []).map((alias) => alias.name)].some((other) => nameKey(other) === nameKey(name))
    if (kind === "character") {
        const row = await Characters.findOne(viewer.owner ? filter : { ...filter, memberId: viewer.memberId }).select({ "sheet.name": 1, "sheet.class": 1, "sheet.level": 1, revision: 1 }).lean()
        const sheet = row?.sheet as { name?: string; class?: string; level?: number } | undefined
        const name = sheet?.name || "Personagem"
        return row && known(name) ? { kind, id, name, detail: [sheet?.class, sheet?.level ? `nível ${sheet.level}` : ""].filter(Boolean).join(", "), revision: row.revision } : null
    }
    const row = await Npcs.findOne(viewer.owner ? filter : { ...filter, controllerMemberId: viewer.memberId, "permissions.read": true }).select({ "statBlock.name": 1, "statBlock.challengeRating": 1, revision: 1 }).lean()
    const block = row?.statBlock as { name?: string; challengeRating?: string } | undefined
    const name = block?.name || "NPC"
    return row && known(name) ? { kind, id, name, detail: block?.challengeRating ? `ND ${block.challengeRating}` : "", revision: row.revision } : null
}

export async function entryPreview(viewer: JournalViewer, entryId: string): Promise<JournalPreviewDto> {
    const doc = await findVisibleEntry(viewer, entryId)
    const [[entry], seen, sheet] = await Promise.all([entryDtos(viewer, [doc], { shorten: leadOf }), lastSeen(viewer, String(doc._id)), sheetOf(viewer, doc)])
    if (!entry) throw missing()
    const image = [...entry.images, ...entry.attachments].find((file) => file.mime.startsWith("image/"))
    return { entry, imageUrl: entry.portraitUrl ?? image?.thumbnailUrl ?? image?.url ?? null, lastSeen: seen, sheet }
}
