import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { contribute, isIntact, revise, SINGLE_FIELDS, textIn, type Addition, type Contribution, type EntryFields, type SingleField } from "../../analysis/contribution"
import { MemberModel } from "../../models"
import type { JournalEntryDoc, JournalPublication } from "../../models/journal"
import { JournalMoments, type JournalMomentDoc, type MomentLayer } from "../../models/journal-moments"
import { plays } from "../../models/plays"
import { sessions } from "../../models/recordings"
import { nextPublication } from "../journal/publication"
import { fieldsOf, liveEntry } from "./entry-fields"
import type { AnalysisSource } from "./source"

/**
 * Épocas do diário (DND-132): cada gravação da revisão atualiza a época da sessão dela. Numa sessão antiga, o texto parte de como a
 * entrada estava antes da sessão seguinte, sem trazer o que veio depois; as épocas posteriores recebem o mesmo fato ou a mesma correção.
 */
type Edit = { entry: EntryFields; contribution: Contribution | null }
export interface Epoch {
    source: Pick<AnalysisSource, "id" | "startedAt" | "endedAt">
    item: string
    /** O que o item acrescentou ao texto atual; `null` quando foi retirado dele. */
    made: Contribution | null
    edit: (fields: EntryFields, made: Contribution | undefined, held: ReadonlySet<SingleField>) => Edit
}

/**
 * Aprovar ou corrigir. Um trecho que o mestre já tinha mudado naquela época fica como está, a menos que ele peça para acrescentar.
 * `approved`: o que a aprovação anterior pôs na entrada, para achar o trecho numa época que não o registrou. `unknown`: não se sabe de
 * quem é o trecho, e ele fica também nas épocas.
 */
export const editWith =
    (add: Addition, append = false, approved?: Contribution, unknown = false): Epoch["edit"] =>
    (fields, known, held) => {
        const made = known && unknown ? { ...known, text: "" } : known ?? (approved && textIn(fields.body, approved))
        if (!made) return contribute(fields, approved ? { ...add, mode: "append" } : add, held)
        return revise(fields, made, !unknown && isIntact(fields.body, made) ? add : { ...add, mode: "append", text: append ? add.text : "" }, held)
    }

const LAYER = (doc: Pick<JournalEntryDoc, "kind" | "draft" | "happened">, made: MomentLayer["made"]): MomentLayer => {
    // A busca e os índices são refeitos quando a época é lida; a origem no catálogo não faz parte da história.
    const draft = { ...doc.draft, search: "" }
    delete draft.catalog
    delete draft.refs
    delete draft.images
    return { kind: doc.kind, happened: doc.happened ?? false, draft, made }
}

function editLayer(layer: MomentLayer, { source, item, edit }: Epoch): MomentLayer {
    const held = new Set(Object.values(layer.made).flatMap(({ at, made }) => (at > source.startedAt ? SINGLE_FIELDS.filter((field) => made[field]) : [])))
    const { entry, contribution } = edit(fieldsOf(layer), layer.made[item]?.made, held)
    const { kind, happened, ...content } = entry
    const { [item]: _, ...others } = layer.made
    return { kind, happened, draft: { ...layer.draft, ...content }, made: contribution ? { ...others, [item]: { at: source.startedAt, made: contribution } } : others }
}
const blank = (layer: MomentLayer): MomentLayer => ({
    ...layer,
    happened: false,
    made: {},
    draft: { ...layer.draft, status: null, body: "", tags: [], aliases: [], relations: [], attachments: [], sources: [], timeline: null, details: null },
})

async function readersOf(campaignId: string, { mode, memberIds }: JournalEntryDoc["visibility"], session: ClientSession): Promise<string[]> {
    if (mode === "master") return []
    if (mode === "members") return [...memberIds]
    const rows = await MemberModel.find({ campaignId, status: "joined", role: "player" }).select({ _id: 1 }).session(session).lean()
    return rows.map((row) => String(row._id))
}

/** O retrato é sempre o de hoje, e o que ainda está oculto não precisa ir junto. */
const copyOf = (publication: JournalPublication | null): JournalPublication | null => publication && { ...publication, subject: null, sealed: null, search: "", refs: [], images: [] }

/** A cópia dos jogadores para um texto refeito. O que não dá para limpar com segurança fica só com o mestre. */
async function publicCopy(campaignId: string, { kind, draft }: MomentLayer, readers: string[], session: ClientSession) {
    if (!readers.length) return null
    const { publication } = await nextPublication(campaignId, null, { kind, draft: { ...draft, subject: null }, visibility: { mode: "party", memberIds: [] } }, session).catch((error: unknown) => {
        if (error instanceof DomainError && error.status === 400) return { publication: null }
        throw error
    })
    return copyOf(publication)
}

/** Nenhuma sessão foi jogada depois desta: o texto de hoje ainda é o da época. */
async function isLatest(campaignId: string, { id, endedAt }: Epoch["source"], session: ClientSession) {
    const after = { campaignId, _id: { $ne: id }, startedAt: { $gte: endedAt } }
    const [play, recording] = await Promise.all([plays().findOne(after, { session, projection: { _id: 1 } }), sessions().findOne(after, { session, projection: { _id: 1 } })])
    return !play && !recording
}

/** `before`: a entrada antes desta gravação, ou `null` quando ela acabou de nascer. */
export async function recordEpoch(campaignId: string, entryId: string, before: JournalEntryDoc | null, epoch: Epoch, session: ClientSession): Promise<void> {
    const { source, item, made } = epoch
    const rows = await JournalMoments.find({ campaignId, entryId }).sort({ startedAt: 1 }).session(session).lean<JournalMomentDoc[]>()
    const own = rows.find((row) => row.session === source.id)
    const older = rows.filter((row) => row !== own && row.startedAt <= source.startedAt)
    const later = rows.filter((row) => row !== own && row.startedAt > source.startedAt)
    const live = (await liveEntry(campaignId, entryId, session))!
    const put = async (key: string, startedAt: number, value: Omit<JournalMomentDoc, "campaignId" | "entryId" | "session" | "startedAt">) => {
        await JournalMoments.updateOne({ campaignId, entryId, session: key }, { $set: { ...value, startedAt } }, { session, upsert: true })
    }

    let now: MomentLayer
    if (!later.length && (!own || (await isLatest(campaignId, source, session)))) {
        const known = own?.now.made ?? older.at(-1)?.now.made ?? {}
        const { [item]: _, ...others } = known
        now = LAYER(live, made ? { ...others, [item]: { at: source.startedAt, made } } : others)
        if (own && !own.closed && !Object.values(now.made).some(({ at }) => at === source.startedAt)) return void (await JournalMoments.deleteOne({ campaignId, entryId, session: source.id }, { session }))
        // Retirar um fato não cria uma época para a sessão.
        if (!own && !made) return
        // A época que já existe continua com quem a via e, se foi fechada, fechada: revisar a sessão de novo não a mostra a mais ninguém.
        const readers = own?.readers ?? (await readersOf(campaignId, live.visibility, session))
        await put(source.id, source.startedAt, {
            now,
            before: own ? own.before : before && { ...LAYER(before, known), readers: await readersOf(campaignId, before.visibility, session) },
            publication: readers.length ? copyOf(live.publication) : null,
            readers,
            closed: own?.closed ?? false,
            dirty: live.dirty,
        })
        return
    }

    const next = later[0]
    const from = own?.now ?? next?.before ?? blank(next!.now)
    now = editLayer(from, epoch)
    // A fechada fica guardada mesmo vazia: aprovar o item outra vez não pode criar uma nova, aberta.
    if (own?.closed || Object.values(now.made).some(({ at }) => at === source.startedAt)) {
        // O que não foi salvo para os jogadores naquela época não chega a eles por uma correção.
        const readers = own ? (own.dirty ? [] : own.readers) : (next!.before?.readers ?? (await readersOf(campaignId, live.visibility, session)))
        await put(source.id, source.startedAt, { now, before: own ? own.before : next!.before && { ...next!.before }, publication: await publicCopy(campaignId, now, readers, session), readers, closed: own?.closed ?? next!.closed, dirty: own?.dirty ?? false })
    } else if (own) await JournalMoments.deleteOne({ campaignId, entryId, session: source.id }, { session })
    for (const row of later) {
        const layer = editLayer(row.now, epoch)
        const readers = row.dirty ? [] : row.readers
        await put(row.session, row.startedAt, {
            now: layer,
            before: row.before ? { ...editLayer(row.before, epoch), readers: row.before.readers } : row === next && made ? { ...now, readers: [] } : null,
            publication: await publicCopy(campaignId, layer, readers, session),
            readers,
            closed: row.closed,
            dirty: row.dirty,
        })
    }
}
