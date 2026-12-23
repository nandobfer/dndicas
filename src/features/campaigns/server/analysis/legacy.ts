import type { ClientSession } from "mongoose"
import { textIn, type Contribution } from "../../analysis/contribution"
import type { WikiContent } from "../../analysis/wiki"
import { nameKey } from "../../journal/aliases"
import { JournalEntries, JournalVersions, type JournalEntryDoc, type JournalVersionDoc } from "../../models/journal"
import { events } from "../../models/recordings"
import type { ItemDoc } from "../../models/session-analysis"
import { wikiOf } from "./proposals"

/** O que a aprovação pôs na entrada. `unknown`: o texto está lá, mas nada comprova que foi ela que o acrescentou, ou qual das repetições é a dela. `gone`: ele não está mais lá. */
export interface Approval {
    made: Contribution
    unknown?: true
    gone?: true
}
type Approved = Pick<ItemDoc, "_id" | "session" | "status" | "machine" | "edit" | "applied">
type Entry = Pick<JournalEntryDoc, "_id" | "draft" | "operation" | "updatedAt">
type Version = Pick<JournalVersionDoc, "entryId" | "version" | "snapshot" | "publishedAt">
type Approving = { session: string; at: number; entry?: { id: string; revision: number } }

const NOTHING: Contribution = { text: "", aliases: [], relations: [], attachments: [], sources: [] }

/**
 * A aprovação de antes da DND-132 não guardava o que acrescentou, e a que achava o texto já escrito não o acrescentava. O trecho só é
 * dela se faltava no texto da revisão imediatamente anterior à que ela gravou, ou se a entrada nasceu dali.
 */
function judge(item: Approved, { draft, operation, updatedAt }: Entry, versions: Version[], approvals: Approving[]): Approval {
    const applied = item.applied!
    if (applied.made) return { made: applied.made }
    // Aprovado, o item não se edita: o texto em vigor é o que foi aprovado. Reaberto, pode já ser outro.
    const settled = item.status === "approved"
    const found = (settled ? [wikiOf(item)] : [wikiOf(item), item.machine as unknown as WikiContent]).filter(({ text }) => text && draft.body.includes(text)).sort((a, b) => b.text.length - a.text.length)
    if (!found.length) return { made: { ...NOTHING, text: wikiOf(item).text }, gone: true }

    // As aprovações de uma sessão são uma de cada vez, e cada uma se registra logo depois de marcar o item: a primeira a partir daí é a dele.
    const entry = approvals.filter(({ at }) => at >= applied.at).sort((a, b) => a.at - b.at)[0]?.entry
    const proven = entry && found.find(({ text }) => added(text, entry))
    // O que a substituição tirou não ficou guardado.
    const made = proven && textIn(draft.body, { text: proven.text, ...(proven.mode === "replace" ? { replaced: "" } : {}) })
    return made ? { made } : { made: NOTHING, unknown: true }

    function added(text: string, { revision }: NonNullable<Approving["entry"]>) {
        const version = (n: number) => versions.find((row) => row.version === n)
        // Nem toda gravação guarda versão, então a de número `n` é da revisão `n` ou de uma posterior. Gravada até a aprovação, é a exata.
        const before = version(revision - 1)
        const known = revision === 1 ? operation.startsWith(`analysis:${item._id}:`) : before && Number(before.publishedAt) <= applied.at && !nameKey(before.snapshot.body).includes(nameKey(text))
        if (!known || settled) return !!known
        // Reaberto, o texto do item pode não ser o aprovado: tem de estar no que a aprovação gravou, e não no que o mestre salvou depois.
        const after = version(revision) ?? { snapshot: draft, publishedAt: updatedAt }
        return Number(after.publishedAt) <= applied.at && after.snapshot.body.includes(text)
    }
}

/** A contribuição de cada proposta que já está no diário, pelo id do item. */
export async function approvalsOf(campaignId: string, rows: Approved[], session: ClientSession | null = null): Promise<Map<string, Approval>> {
    const known = rows.flatMap((item) => (item.applied?.made ? [[item._id, { made: item.applied.made }] as const] : []))
    const old = rows.filter((item) => item.applied && !item.applied.made)
    if (!old.length) return new Map(known)
    const ids = [...new Set(old.map((item) => item.applied!.entryId))]
    // Em série: a transação não aceita leituras simultâneas.
    const entries = await JournalEntries.find({ campaignId, _id: { $in: ids }, deletedAt: null }).select({ "draft.body": 1, operation: 1, updatedAt: 1 }).session(session).lean<Entry[]>()
    const versions = await JournalVersions.find({ campaignId, entryId: { $in: ids } }).select({ entryId: 1, version: 1, publishedAt: 1, "snapshot.body": 1 }).sort({ version: 1 }).session(session).lean<Version[]>()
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
