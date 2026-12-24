import type { ClientSession } from "mongoose"
import type { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { JOURNAL_LIMITS } from "../../journal/constants"
import { relationKey, relationOf, type JournalRelation } from "../../journal/relations"
import type { JournalEntryInput } from "../../journal/schema"
import { JournalEntries, type JournalEntryDoc, type JournalSource } from "../../models/journal"
import type { linkChangesSchema, linkInputSchema, linkTurnSchema } from "../../network/schema"
import type { NetworkSavedDto } from "../../network/types"
import { conflict, entryUpdated, ownerTransaction, updateEntryIn } from "../journal/entries"
import type { JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { inputOf, readersInput } from "../structure/sheets"
import { loadNights, type NetworkNight, type Nights } from "./sessions"

/**
 * Escritas da rede (DND-139). A relação mora na entrada de origem: toda gravação passa pelo serviço do diário, que faz a versão, a cópia dos
 * jogadores e as épocas. Numa entrada pendente, só a relação alterada chega a eles.
 */
type Parsed<T extends z.ZodType> = z.output<T>
const badLink = (message: string) => new DomainError(400, message, "INVALID_REFERENCE")
const linkMissing = () => new DomainError(404, "Este vínculo não existe mais.", "LINK_NOT_FOUND")
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

interface Edit {
    relations: JournalRelation[]
    /** A relação criada ou alterada, para a auditoria e a resposta. */
    key: string
    action: string
}
type Editor = (doc: JournalEntryDoc, nights: Nights) => Edit | { done: string }

async function write({ campaignId, userId }: Master, from: string, revision: number, edit: Editor): Promise<NetworkSavedDto> {
    const result = await ownerTransaction(campaignId, userId, async (viewer: JournalViewer, session: ClientSession) => {
        const doc = await JournalEntries.findOne({ campaignId: viewer.campaignId, _id: from, deletedAt: null }).session(session).lean<JournalEntryDoc>()
        if (!doc) throw linkMissing()
        const next = edit(doc, await loadNights(viewer, session))
        // O pedido já tinha sido gravado.
        if ("done" in next) return { viewer, change: null, key: next.done, action: "", revision: doc.revision }
        if (doc.revision !== revision) throw conflict()
        if (next.relations.length > JOURNAL_LIMITS.relations) throw new DomainError(409, `Cada registro aceita até ${JOURNAL_LIMITS.relations} relações, contando as encerradas.`, "RELATIONS_FULL")
        const withLinks = (input: JournalEntryInput): JournalEntryInput => ({ ...input, relations: next.relations })
        const change = await updateEntryIn(viewer, session, from, revision, withLinks(inputOf(doc)), { review: withLinks(readersInput(doc)) })
        return { viewer, change, key: next.key, action: next.action, revision: doc.revision + 1 }
    })
    if (result.change) await entryUpdated(result.viewer, from, result.change, result.action, { relation: result.key })
    return { link: result.action === "vinculo-excluir" ? null : `${from}:${result.key}`, revision: result.revision }
}

const nightOf = (nights: Nights, id: string): NetworkNight => {
    const night = nights.byId(id)
    if (!night) throw badLink("A sessão escolhida não está mais na campanha.")
    return night
}
/** `undefined` mantém a origem que já estava; a mesma sessão também, com o instante dela. */
function momentOf(nights: Nights, id: string | null | undefined, before: JournalSource | undefined): JournalSource | undefined {
    if (id === undefined) return before
    if (id === null) return undefined
    const night = nightOf(nights, id)
    return before && nights.of(before) === night ? before : night.source
}
function checkOrder(nights: Nights, { since, until }: JournalRelation) {
    const [start, end] = [nights.of(since), nights.of(until)]
    if (start && end && end.startedAt < start.startedAt) throw badLink("O fim do vínculo não pode vir antes do começo.")
}
const relationIn = (doc: JournalEntryDoc, key: string) => doc.draft.relations.map(relationOf).find((relation) => same(relationKey(relation), key))
const replaced = (doc: JournalEntryDoc, key: string, next: JournalRelation | null) => doc.draft.relations.map(relationOf).flatMap((relation) => (same(relationKey(relation), key) ? (next ? [next] : []) : [relation]))

export function createLink(master: Master, revision: number, { from, to, since, until, ...fields }: Parsed<typeof linkInputSchema>): Promise<NetworkSavedDto> {
    return write(master, from, revision, (doc, nights) => {
        if (relationIn(doc, fields.id)) return { done: fields.id }
        const relation = relationOf({ ...fields, entryId: to, since: momentOf(nights, since, undefined), until: momentOf(nights, until, undefined) })
        checkOrder(nights, relation)
        return { relations: [...doc.draft.relations.map(relationOf), relation], key: fields.id, action: "vinculo-criar" }
    })
}

export function updateLink(master: Master, from: string, key: string, revision: number, { since, until, ...fields }: Parsed<typeof linkChangesSchema>): Promise<NetworkSavedDto> {
    return write(master, from, revision, (doc, nights) => {
        const before = relationIn(doc, key)
        if (!before) throw linkMissing()
        const given = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
        const relation = relationOf({ ...before, ...given, since: momentOf(nights, since, before.since), until: momentOf(nights, until, before.until) })
        checkOrder(nights, relation)
        return { relations: replaced(doc, key, relation), key: relationKey(before), action: until && !before.until ? "vinculo-encerrar" : "vinculo-editar" }
    })
}

/** O vínculo atual termina e o novo começa na mesma sessão, numa gravação só. */
export function turnLink(master: Master, from: string, key: string, revision: number, { id, session, to, ...fields }: Parsed<typeof linkTurnSchema>): Promise<NetworkSavedDto> {
    return write(master, from, revision, (doc, nights) => {
        if (relationIn(doc, id)) return { done: id }
        const before = relationIn(doc, key)
        if (!before) throw linkMissing()
        if (before.until) throw new DomainError(409, "Este vínculo já terminou. Crie outro ou reabra este.", "LINK_ENDED")
        const target = to ?? before.entryId
        if (target === from) throw badLink("Escolha duas entradas diferentes.")
        const { source } = nightOf(nights, session)
        const ended: JournalRelation = { ...before, until: source }
        checkOrder(nights, ended)
        return { relations: [...replaced(doc, key, relationOf(ended)), relationOf({ ...fields, id, entryId: target, since: source })], key: id, action: "vinculo-mudar" }
    })
}

/** Excluir é correção: o vínculo nunca existiu. O que acabou é encerrado. */
export function removeLink(master: Master, from: string, key: string, revision: number): Promise<NetworkSavedDto> {
    return write(master, from, revision, (doc) => {
        if (!relationIn(doc, key)) throw linkMissing()
        return { relations: replaced(doc, key, null), key, action: "vinculo-excluir" }
    })
}
