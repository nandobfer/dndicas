import type { ClientSession } from "mongoose"
import { keptPlace, textIn, type Contribution } from "../../analysis/contribution"
import type { WikiContent } from "../../analysis/wiki"
import { nameKey } from "../../journal/aliases"
import { JournalEntries, JournalVersions, type JournalEntryDoc, type JournalVersionDoc } from "../../models/journal"
import { events } from "../../models/recordings"
import type { ItemDoc } from "../../models/session-analysis"
import { wikiOf } from "./proposals"

/** O que a aprovação pôs na entrada. `unknown`: o texto está lá, mas nada comprova que é o que ela acrescentou, e não um que o mestre escreveu. `gone`: ele não está mais lá. */
export interface Approval {
    made: Contribution
    unknown?: true
    gone?: true
}
type Approved = Pick<ItemDoc, "_id" | "session" | "status" | "machine" | "edit" | "applied">
type Entry = Pick<JournalEntryDoc, "_id" | "draft" | "operation" | "revision" | "updatedAt">
type Version = Pick<JournalVersionDoc, "entryId" | "version" | "snapshot" | "publishedAt" | "byReview">
type Approving = { session: string; at: number; entry?: { id: string; revision: number } }

const NOTHING: Contribution = { text: "", aliases: [], relations: [], attachments: [], sources: [] }

/**
 * O trecho de hoje só é o da aprovação se o histórico o acompanha desde ela (`keptPlace`). A de antes da DND-132 não guardava o que
 * acrescentou, e a que achava o texto já escrito não o acrescentava: ele ainda tem de faltar na revisão imediatamente anterior à que
 * ela gravou, ou a entrada tem de ter nascido dali.
 */
function judge(item: Approved, { draft, operation, revision: current, updatedAt }: Entry, versions: Version[], approvals: Approving[]): Approval {
    const applied = item.applied!
    if (applied.made) {
        const { made } = applied
        return !made.text || !draft.body.includes(made.text) || followed(made.text) ? { made } : { made: { ...made, text: "" }, unknown: true }
    }
    // Aprovado, o item não se edita: o texto em vigor é o que foi aprovado. Reaberto, pode já ser outro.
    const settled = item.status === "approved"
    const found = (settled ? [wikiOf(item)] : [wikiOf(item), item.machine as unknown as WikiContent]).filter(({ text }) => text && draft.body.includes(text)).sort((a, b) => b.text.length - a.text.length)
    if (!found.length) return { made: { ...NOTHING, text: wikiOf(item).text }, gone: true }

    // As aprovações de uma sessão são uma de cada vez, e cada uma se registra logo depois de marcar o item: a primeira a partir daí é a dele.
    const entry = approvals.filter(({ at }) => at >= applied.at).sort((a, b) => a.at - b.at)[0]?.entry
    const proven = entry && found.find(({ text }) => added(text, entry) && followed(text))
    // O que a substituição tirou não ficou guardado.
    const made = proven && textIn(draft.body, { text: proven.text, ...(proven.mode === "replace" ? { replaced: "" } : {}) })
    return made ? { made } : { made: NOTHING, unknown: true }

    /** O texto que a aprovação deixou e todos os que foram salvos depois dela. */
    function followed(text: string) {
        const later = versions.filter((row) => Number(row.publishedAt) > applied.at)
        // As versões mais antigas saem quando passam do limite: falta um pedaço do caminho.
        if (later[0] && later[0] === versions[0] && later[0].version > 1) return false
        // A última até a aprovação é a que ela gravou ou, se nada mudou o texto depois, a de antes dela.
        const first = versions.findLast((row) => Number(row.publishedAt) <= applied.at)
        const saved = [...(first?.snapshot.body.includes(text) ? [first] : []), ...later]
        // Cada versão diz quem gravou o texto seguinte.
        return keptPlace([...saved.map((row) => row.snapshot.body), draft.body].map((body, i) => ({ body, own: saved[i - 1]?.byReview })), text)
    }
    function added(text: string, { revision }: NonNullable<Approving["entry"]>) {
        const version = (n: number) => versions.find((row) => row.version === n)
        // Antes da DND-153, salvar não guardava versão: sem uma por gravação, não dá para saber o que mudou depois da aprovação.
        if (current !== revision && (versions.at(-1)?.version ?? 0) < current - 1) return false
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
    const all = rows.filter((item) => item.applied)
    const old = all.filter((item) => !item.applied!.made)
    if (!all.length) return new Map()
    const idsOf = (list: Approved[]) => [...new Set(list.map((item) => item.applied!.entryId))]
    // Em série: a transação não aceita leituras simultâneas.
    const entries = await JournalEntries.find({ campaignId, _id: { $in: idsOf(all) }, deletedAt: null }).select({ "draft.body": 1, operation: 1, revision: 1, updatedAt: 1 }).session(session).lean<Entry[]>()
    const entryOf = (item: Approved) => entries.find((row) => String(row._id) === item.applied!.entryId)
    // Sem gravação depois da aprovação, o texto de hoje ainda é o dela.
    const moved = all.filter((item) => !item.applied!.made || (item.applied!.made.text && Number(entryOf(item)?.updatedAt ?? 0) > item.applied!.at))
    const versions = !moved.length ? [] : await JournalVersions.find({ campaignId, entryId: { $in: idsOf(moved) } }).select({ entryId: 1, version: 1, publishedAt: 1, byReview: 1, "snapshot.body": 1 }).sort({ version: 1 }).session(session).lean<Version[]>()
    const approvals: Approving[] = !old.length ? [] : await events().find({ session: { $in: [...new Set(old.map((item) => item.session))] }, kind: "analysis-apply", "entry.id": { $in: idsOf(old) } }, session ? { session } : {}).toArray()
    return new Map(
        all.flatMap((item) => {
            const { entryId, made } = item.applied!
            const entry = entryOf(item)
            if (!entry) return made ? [[item._id, { made }] as const] : []
            return [[item._id, judge(item, entry, versions.filter((row) => row.entryId === entryId), approvals.filter((row) => row.session === item.session && row.entry!.id === entryId))] as const]
        }),
    )
}

export const approvalOf = async (campaignId: string, item: Approved, session: ClientSession) => (await approvalsOf(campaignId, [item], session)).get(item._id)
