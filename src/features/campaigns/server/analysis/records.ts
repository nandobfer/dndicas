import type { ClientSession } from "mongoose"
import type { WikiRecord } from "../../analysis/matching"
import { wikiDetailsOf } from "../../analysis/wiki"
import { nameKey } from "../../journal/aliases"
import { JOURNAL_MASTER_KINDS } from "../../journal/constants"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { subjectRef } from "../journal/subjects"
import { isPending } from "../journal/visibility"
import { loadCast, type Cast } from "../recordings/transcription/attribution"

type Entry = NonNullable<WikiRecord["entry"]>
type Identified<E> = Omit<WikiRecord, "entry"> & { entry: E | null }
type IdentityDoc = Pick<JournalEntryDoc, "_id" | "kind"> & { draft: Pick<JournalEntryDoc["draft"], "title" | "aliases" | "subject"> }

// Encontro e documento são preparados pelo mestre: a análise não os propõe nem os usa como destino.
const entriesOf = (campaignId: string, fields: Record<string, 1>, session: ClientSession | null) =>
    JournalEntries.find({ campaignId, deletedAt: null, kind: { $nin: [...JOURNAL_MASTER_KINDS] } }).select(fields).sort({ updatedAt: -1 }).limit(2000).session(session)

/**
 * Registros da campanha com que a análise compara nomes (DND-103): entradas do diário e, sem entrada, personagens e NPCs.
 * Da preparação sai só o nome: ficha, estatísticas e notas do mestre nunca entram aqui. Com `session`, tudo é lido na transação.
 */
export async function loadRecords(campaignId: string, recording: string | null, session: ClientSession | null = null): Promise<WikiRecord[]> {
    const docs = await entriesOf(campaignId, { kind: 1, draft: 1, "publication.version": 1, revision: 1, dirty: 1, visibility: 1 }, session).lean<JournalEntryDoc[]>()
    // Sem gravação (DND-128), só não há os papéis de quem participou dela.
    const titles = new Map(docs.map((doc) => [String(doc._id), doc.draft.title]))
    const titleOf = (id: string | null | undefined) => titles.get(id ?? "") ?? null
    return identify(docs, await loadCast(campaignId, recording ?? "", session), (doc): Entry => ({
        id: String(doc._id),
        revision: doc.revision,
        body: doc.draft.body,
        status: doc.draft.status ?? null,
        aliases: aliasesOf(doc),
        attachments: [...doc.draft.attachments],
        timeline: !!doc.draft.timeline,
        details: doc.draft.details ? wikiDetailsOf(doc.kind, { ...doc.draft.details, holder: titleOf(doc.draft.details.holder), location: titleOf(doc.draft.details.location) }) : null,
        pending: isPending(doc),
        visibility: { mode: doc.visibility.mode, memberIds: [...doc.visibility.memberIds] },
    }))
}

/** Os mesmos registros, só com o que diz quem é quem: sem o texto do diário, para quem não vai lê-lo (DND-137). */
export async function loadIdentities(campaignId: string, session: ClientSession | null = null): Promise<Identified<Pick<Entry, "id" | "attachments">>[]> {
    type Doc = IdentityDoc & { draft: Pick<JournalEntryDoc["draft"], "attachments"> }
    const docs = await entriesOf(campaignId, { kind: 1, "draft.title": 1, "draft.aliases": 1, "draft.subject": 1, "draft.attachments": 1 }, session).lean<Doc[]>()
    return identify(docs, await loadCast(campaignId, "", session), (doc) => ({ id: String(doc._id), attachments: [...doc.draft.attachments] }))
}

const aliasesOf = ({ draft }: IdentityDoc) => (draft.aliases ?? []).map((alias) => ({ name: alias.name, secret: alias.secret }))

/** Quem é cada registro, entre as entradas do diário e as fichas da mesa. */
function identify<D extends IdentityDoc, E>(docs: readonly D[], cast: Cast, entryOf: (doc: D) => E): Identified<E>[] {
    const people = [...cast.characters.map((c) => ({ kind: "character" as const, id: c.id, label: c.label })), ...cast.npcs.map((n) => ({ kind: "npc" as const, id: n.id, label: n.label }))]
    const linked = new Set<string>()
    const entries = docs.map((doc): Identified<E> => {
        const { draft } = doc
        const subject = draft.subject ? subjectRef(draft.subject) : null
        const person = subject && people.find((p) => p.kind === subject.kind && p.id === subject.id)
        if (subject) linked.add(`${subject.kind}:${subject.id}`)
        return {
            id: `entry:${doc._id}`,
            kind: doc.kind,
            title: draft.title,
            names: [draft.title, ...aliasesOf(doc).map((alias) => alias.name), ...(person ? [person.label] : [])],
            subject,
            entry: entryOf(doc),
        }
    })
    const free = people.filter((p) => !linked.has(`${p.kind}:${p.id}`))
    // Cópias do mesmo NPC ("Goblin" cinco vezes) não identificam ninguém: a proposta nasce sem vínculo.
    const count = new Map<string, number>()
    for (const p of free) count.set(`${p.kind}:${nameKey(p.label)}`, (count.get(`${p.kind}:${nameKey(p.label)}`) ?? 0) + 1)
    const single = free.filter((p) => count.get(`${p.kind}:${nameKey(p.label)}`) === 1)
    // Entrada escrita sem vínculo, com o tipo e o título de alguém da campanha: é a mesma pessoa, não uma segunda opção.
    for (const p of single) {
        const namesakes = entries.filter((entry) => !entry.subject && entry.kind === p.kind && nameKey(entry.title) === nameKey(p.label))
        if (namesakes.length === 1) namesakes[0]!.same = `${p.kind}:${p.id}`
    }
    return [
        ...entries,
        ...single
            .filter((p) => !entries.some((entry) => entry.same === `${p.kind}:${p.id}`))
            .map((p): Identified<E> => ({ id: `${p.kind}:${p.id}`, kind: p.kind, title: p.label, names: [p.label], subject: { kind: p.kind, id: p.id }, entry: null })),
    ]
}

/** Registro em vigor: o NPC que ganhou uma entrada depois da proposta passa a ser essa entrada. */
export function recordOf(records: WikiRecord[], target: string | null) {
    if (!target || target === "new") return undefined
    return records.find((record) => record.id === target) ?? records.find((record) => record.same === target || (record.subject && `${record.subject.kind}:${record.subject.id}` === target))
}
