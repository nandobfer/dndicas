import type { ClientSession } from "mongoose"
import { textIn, type Contribution } from "../../analysis/contribution"
import type { WikiContent } from "../../analysis/wiki"
import { nameKey } from "../../journal/aliases"
import { sourceKey, sourceOf } from "../../journal/sources"
import { JournalEntries, JournalVersions, type JournalEntryContent, type JournalEntryDoc, type JournalVersionDoc } from "../../models/journal"
import { events } from "../../models/recordings"
import type { ItemDoc } from "../../models/session-analysis"
import { entrySources } from "./entry-fields"
import { wikiOf } from "./proposals"

/** O que a aprovação pôs na entrada. `unknown`: o texto está lá, mas nada comprova que foi ela que o acrescentou. `gone`: ele não está mais lá. */
export interface Approval {
    made: Contribution
    unknown?: true
    gone?: true
}
type Approved = Pick<ItemDoc, "_id" | "session" | "status" | "machine" | "edit" | "evidence" | "applied">
type Entry = Pick<JournalEntryDoc, "_id" | "draft" | "operation" | "createdAt" | "updatedAt">
type Version = Pick<JournalVersionDoc, "entryId" | "version" | "snapshot" | "publishedAt">
type Approving = { session: string; at: number; entry?: { id: string; publish?: boolean } }

const NOTHING: Contribution = { text: "", aliases: [], relations: [], attachments: [], sources: [] }
/** Entre gravar a entrada e registrar a aprovação, na mesma transação. */
const SLACK = 5_000
const momentOf = (at: Date | number, { body, sources }: Pick<JournalEntryContent, "body" | "sources">) => ({ at: Number(at), body, cited: new Set((sources ?? []).map((source) => sourceKey(sourceOf(source)))) })

/**
 * A aprovação de antes da DND-132 não guardava o que acrescentou, e a que achava o texto já escrito não o acrescentava. O trecho só é
 * dela quando a entrada nasceu dali ou quando, no histórico, ele entrou na mesma gravação que trouxe as fontes do item.
 */
function judge(item: Approved, { draft, operation, createdAt, updatedAt }: Entry, versions: Version[], approvals: Approving[]): Approval {
    const applied = item.applied!
    if (applied.made) return { made: applied.made }
    // Aprovado, o item não se edita: o texto em vigor é o que foi aprovado. Reaberto, pode já ser outro.
    const settled = item.status === "approved"
    const found = (settled ? [wikiOf(item)] : [wikiOf(item), item.machine as unknown as WikiContent]).filter(({ text }) => text && draft.body.includes(text)).sort((a, b) => b.text.length - a.text.length)
    if (!found.length) return { made: { ...NOTHING, text: wikiOf(item).text }, gone: true }

    const own = operation.startsWith(`analysis:${item._id}:`)
    const born = own && settled && applied.at - Number(createdAt) < SLACK
    const evidence = entrySources({ id: item.session, play: null }, item.evidence).map(sourceKey)
    const moments = [...(own && (versions[0]?.version ?? 1) === 1 ? [momentOf(0, { body: "", sources: [] })] : []), ...versions.map(({ snapshot, publishedAt }) => momentOf(publishedAt, snapshot)), momentOf(updatedAt, draft)]
    const entered = (text: string) =>
        moments.some((next, i) => {
            const before = moments[i - 1]
            if (!before || nameKey(before.body).includes(nameKey(text)) || !next.body.includes(text) || !evidence.some((key) => next.cited.has(key) && !before.cited.has(key))) return false
            // Antes da DND-153 só publicar guardava versão: entre duas delas cabe uma edição do mestre que não ficou registrada.
            const within = approvals.filter(({ at }) => at >= before.at && at - next.at < SLACK)
            return within.length > 0 && within.every(({ entry }) => entry!.publish === undefined)
        })
    const proven = found.find(({ text }) => born || entered(text))
    // O que a substituição tirou não ficou guardado.
    const made = proven && textIn(draft.body, { text: proven.text, ...(proven.mode === "replace" ? { replaced: "" } : {}) })
    return made ? { made } : { made: NOTHING, unknown: true }
}

/** A contribuição de cada proposta que já está no diário, pelo id do item. */
export async function approvalsOf(campaignId: string, rows: Approved[], session: ClientSession | null = null): Promise<Map<string, Approval>> {
    const known = rows.flatMap((item) => (item.applied?.made ? [[item._id, { made: item.applied.made }] as const] : []))
    const old = rows.filter((item) => item.applied && !item.applied.made)
    if (!old.length) return new Map(known)
    const ids = [...new Set(old.map((item) => item.applied!.entryId))]
    // Em série: a transação não aceita leituras simultâneas.
    const entries = await JournalEntries.find({ campaignId, _id: { $in: ids }, deletedAt: null }).select({ "draft.body": 1, "draft.sources": 1, operation: 1, createdAt: 1, updatedAt: 1 }).session(session).lean<Entry[]>()
    const versions = await JournalVersions.find({ campaignId, entryId: { $in: ids } }).select({ entryId: 1, version: 1, publishedAt: 1, "snapshot.body": 1, "snapshot.sources": 1 }).sort({ version: 1 }).session(session).lean<Version[]>()
    const approvals: Approving[] = await events().find({ session: { $in: [...new Set(old.map((item) => item.session))] }, kind: "analysis-apply", "entry.id": { $in: ids } }, session ? { session } : {}).toArray()
    return new Map([
        ...known,
        ...old.flatMap((item) => {
            const { entryId } = item.applied!
            const entry = entries.find((row) => String(row._id) === entryId)
            return entry ? [[item._id, judge(item, entry, versions.filter((row) => row.entryId === entryId), approvals.filter((row) => row.session === item.session && row.entry!.id === entryId))] as const] : []
        }),
    ])
}

export const approvalOf = async (campaignId: string, item: Approved, session: ClientSession) => (await approvalsOf(campaignId, [item], session)).get(item._id)
