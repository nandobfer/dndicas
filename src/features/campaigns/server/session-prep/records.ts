import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { resolveTarget } from "../../analysis/matching"
import { nameKey } from "../../journal/aliases"
import { catalogKindOf, JOURNAL_LIMITS as J, type JournalEntryKind } from "../../journal/constants"
import { emptyDetails } from "../../journal/details"
import { journalEntryInputSchema, type JournalEntryInput } from "../../journal/schema"
import type { PrepContent, PrepRef, RecordsInput } from "../../session-prep/schema"
import { fieldsOf, fieldValue, type PrepBlock } from "../../session-prep/types"
import { JournalEntries } from "../../models/journal"
import { recordOf, loadRecords } from "../analysis/records"
import { createEntryIn, entryCreated } from "../journal/entries"
import type { Master } from "../materials/access"
import { blockMissing } from "./access"
import { storePrepBlocks } from "./blocks"
import { announce } from "./commands"
import { editScript, type Editing } from "./edit"
import { existingEntries } from "./versions"

/** Fichas no diário para o que o roteiro cita (DND-130). Só quando o mestre pede, sempre como "Só mestre" e sem repetir quem já existe. */

interface Wanted {
    kind: JournalEntryKind
    name: string
    ref: PrepRef | null
    /** Texto e dados que a ficha nova recebe. */
    fill: Partial<JournalEntryInput>
}
const bodyOf = (content: PrepContent) => fieldsOf(content.kind).flatMap(({ key, label }) => (fieldValue(content, key) ? [`**${label}:**${/^[>|#]/.test(fieldValue(content, key)) ? "\n\n" : " "}${fieldValue(content, key)}`] : [])).join("\n\n")
const encounterDetails = (content: Extract<PrepContent, { kind: "encounter" }>) => ({
    ...emptyDetails(),
    participants: [...new Map(content.participants.flatMap(({ ref, count }) => (ref && (ref.type === "entry" || ref.kind === "monster") ? [[ref.id, { kind: ref.type === "entry" ? ("entry" as const) : ("monster" as const), id: ref.id, count }] as const] : []))).values()],
})

function wantedIn({ content }: PrepBlock, rowId: string | null): Wanted {
    if (rowId) {
        const row = content.kind === "encounter" ? content.participants.find((other) => other.id === rowId) : content.kind === "reward" ? content.items.find((other) => other.id === rowId) : undefined
        if (!row || ("type" in row && row.type === "narrative")) throw blockMissing()
        if (content.kind === "reward" && "type" in row && row.type === "document") {
            // O texto do trecho é do documento só quando ele está sozinho ali.
            const alone = content.items.filter((other) => other.type === "document").length === 1
            return { kind: "document", name: row.name, ref: row.ref, fill: alone ? { body: content.text } : {} }
        }
        return { kind: content.kind === "encounter" ? "npc" : "item", name: row.name, ref: row.ref, fill: {} }
    }
    if (content.kind !== "npc" && content.kind !== "clue" && content.kind !== "encounter") throw blockMissing()
    return { kind: content.kind, name: content.title, ref: content.ref, fill: { body: bodyOf(content), ...(content.kind === "encounter" ? { details: encounterDetails(content) } : {}) } }
}

interface Mention {
    /** Linha do encontro ou da recompensa; sem id, é o trecho inteiro. */
    id?: string
    name: string
    ref: PrepRef | null
}
const sameName = (a: Mention, b: Mention) => nameKey(a.name) === nameKey(b.name)

/** As menções que passam em `same` passam a apontar para a ficha. */
function linkedTo(content: PrepContent, kind: JournalEntryKind, entryId: string, same: (other: Mention) => boolean): PrepContent {
    const entry: PrepRef = { type: "entry", id: entryId }
    if (content.kind === kind && "ref" in content && same({ name: content.title, ref: content.ref })) return { ...content, ref: entry }
    if (kind === "npc" && content.kind === "encounter" && content.participants.some(same)) return { ...content, participants: content.participants.map((row) => (same(row) ? { ...row, ref: entry } : row)) }
    if ((kind === "item" || kind === "document") && content.kind === "reward") {
        const fits = (row: (typeof content.items)[number]) => row.type !== "narrative" && (row.type === "document") === (kind === "document") && same(row)
        if (content.items.some(fits)) return { ...content, items: content.items.map((row) => (fits(row) ? { ...row, ref: entry } : row)) }
    }
    return content
}

/** Documento fica fora da análise: a conferência de nome repetido é aqui. Dois com o mesmo nome não dizem de qual se trata. */
async function documentNamed(campaignId: string, name: string, session: ClientSession): Promise<string | undefined> {
    const rows = await JournalEntries.find({ campaignId, kind: "document", deletedAt: null }).select({ "draft.title": 1 }).session(session).lean<{ _id: unknown; draft: { title: string } }[]>()
    const same = rows.filter((row) => nameKey(row.draft.title) === nameKey(name))
    return same.length === 1 ? String(same[0]!._id) : undefined
}

export async function createRecords(master: Master, sessionId: string, { items }: RecordsInput) {
    const { viewer, created } = await editScript(master, sessionId, async ({ viewer, session, blocks }) => {
        const created: string[] = []
        let next = [...blocks]
        for (const { blockId, rowId } of items) {
            const block = next.find((row) => row.id === blockId && !row.removed)
            if (!block) throw blockMissing()
            const wanted = wantedIn(block, rowId)
            // Outra linha igual, criada um passo antes ou em outra janela.
            if (wanted.ref?.type === "entry" && (await existingEntries(viewer.campaignId, [wanted.ref.id], session)).size) continue
            const records = await loadRecords(viewer.campaignId, null, session)
            const people = wanted.kind === "npc"
            const known = records.filter((record) => record.kind === wanted.kind || (people && record.kind === "character"))
            const { target } = resolveTarget({ name: wanted.name, aliases: [], claimed: null }, known.map((record) => ({ id: record.id, names: record.names })))
            const record = target && target !== "new" ? recordOf(records, target) : undefined
            let entryId = record?.entry?.id ?? (wanted.kind === "document" ? await documentNamed(viewer.campaignId, wanted.name, session) : undefined)
            if (!entryId) {
                const catalog = wanted.ref?.type === "catalog" && catalogKindOf(wanted.kind) === wanted.ref.kind ? { kind: wanted.ref.kind, id: wanted.ref.id } : null
                const input = journalEntryInputSchema.parse({ kind: record?.kind ?? wanted.kind, title: wanted.name.slice(0, J.title), subject: record?.subject ?? null, catalog, ...wanted.fill })
                entryId = (await createEntryIn(viewer, session, `session-prep:${randomUUID()}`, input)).id
                created.push(entryId)
            }
            // A mesma pessoa, criatura ou coisa em todo o roteiro.
            const same = (other: Mention) => sameName(other, wanted) && (other.ref?.id ?? null) === (wanted.ref?.id ?? null)
            next = next.map((row) => ({ ...row, content: linkedTo(row.content, wanted.kind, entryId, same) }))
        }
        await storePrepBlocks(viewer.campaignId, blocks, next, session)
        return { viewer, created }
    })
    for (const id of created) await entryCreated(viewer, id)
    await announce(master, sessionId, "criar-fichas", { asked: items.length, created: created.length })
}

/**
 * Dá um registro a quem o elenco prepara (DND-135), na transação do roteiro: o escolhido pelo mestre ou um novo, "Só mestre", e o
 * roteiro passa a apontar para ele só em `places`, onde o elenco já sabe que é esta pessoa: outra linha com o mesmo nome pode ser um
 * homônimo. `ref`: o vínculo que ela tinha no roteiro; quem já aponta para outro lugar fica como está. `subject`: a ficha que a
 * pessoa já tem na mesa.
 */
export async function bindRecord({ viewer, session }: Editing, blocks: PrepBlock[], places: readonly { blockId: string; rowId: string | null }[], { entryId, ref, subject, operation }: { entryId: string | null; ref: PrepRef | null; subject: { kind: "npc"; id: string } | null; operation: string }) {
    const place = places[0]
    const block = blocks.find((row) => row.id === place?.blockId && !row.removed)
    if (!place || !block) throw blockMissing()
    const wanted = wantedIn(block, place.rowId)
    const catalog = wanted.ref?.type === "catalog" && wanted.ref.kind === "monster" ? { kind: wanted.ref.kind, id: wanted.ref.id } : null
    const id = entryId ?? (await createEntryIn(viewer, session, operation, journalEntryInputSchema.parse({ kind: "npc", title: wanted.name.slice(0, J.title), subject, catalog, ...wanted.fill }))).id
    const at = new Set(places.map(({ blockId, rowId }) => `${blockId}:${rowId ?? ""}`))
    const free = (other: Mention) => !other.ref || other.ref.id === ref?.id
    return { entryId: id, created: !entryId, blocks: blocks.map((row) => ({ ...row, content: linkedTo(row.content, "npc", id, (other) => at.has(`${row.id}:${other.id ?? ""}`) && free(other)) })) }
}
