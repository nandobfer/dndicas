import type { JournalEntryContent, JournalEntryDoc } from "../../../models/journal"
import type { JournalEntryKind } from "../../../journal/constants"
import type { JournalDetails } from "../../../journal/details"
import { relationOf } from "../../../journal/relations"
import { bodyIndex } from "../../journal/dto"
import { kept, keptIn, type CleanContext } from "./common"
import { cleanText, cleanTexts, unplayedText } from "./text"

/** Diário: a entrada nasce "Só mestre", como se ninguém a tivesse lido nem ela tivesse acontecido. */

/** Com quem o item estava antes da primeira entrega, e quem a entrega pôs no lugar (DND-138). */
export type HolderBefore = { before: string | null; set: string | null }

function details(value: JournalDetails, ctx: CleanContext, holder: HolderBefore | undefined): JournalDetails {
    // Se o mestre trocou "com quem está" depois da entrega, a escolha dele fica.
    const owner = holder && value.holder === holder.set ? holder.before : value.holder
    return {
        ...value,
        location: kept(value.location, ctx),
        holder: kept(owner, ctx),
        map: kept(value.map, ctx),
        steps: value.steps.map((step) => ({ ...step, done: false })),
        participants: value.participants.filter((row) => row.kind === "monster" || ctx.has(row.id)),
        shared: [],
    }
}

export interface EntryText {
    kind: JournalEntryKind
    content: JournalEntryContent
}

/** `text`: o conteúdo escolhido, que pode ser o de antes do jogo. */
export function cleanEntry(doc: JournalEntryDoc, { kind, content }: EntryText, ctx: CleanContext, holder?: HolderBefore): JournalEntryDoc | null {
    if (doc.deletedAt || content.subject?.kind === "character") return null
    const base = {
        status: content.status,
        title: cleanText(content.title, ctx),
        body: unplayedText(cleanText(content.body, ctx)),
        tags: content.tags,
        aliases: (content.aliases ?? []).map(({ name, secret }) => ({ name, secret })),
        relations: content.relations
            .filter((row) => ctx.has(row.entryId))
            .map((row) => {
                // "Desde" e "até" apontam para uma gravação ou uma partida: a relação volta a valer sem data.
                const { since: _since, until: _until, ...relation } = relationOf(row)
                return cleanTexts(relation, ctx)
            }),
        attachments: keptIn(content.attachments, ctx),
        details: content.details ? cleanTexts(details(content.details, ctx, holder), ctx) : null,
    }
    const npc = content.subject && ctx.has(content.subject.id) ? { kind: "npc" as const, id: content.subject.id } : null
    const { _id, campaignId } = doc
    return {
        _id,
        campaignId,
        kind,
        draft: { ...base, subject: npc, catalog: content.catalog ?? null, sources: [], timeline: content.timeline ?? null, ...bodyIndex(base) },
        publication: null,
        visibility: { mode: "master", memberIds: [] },
        happened: false,
        revision: 1,
        dirty: false,
        createdBy: ctx.ownerId,
        updatedBy: ctx.ownerId,
        operation: `copy:${String(_id)}`,
        deletedAt: null,
        createdAt: new Date(ctx.now),
        updatedAt: new Date(ctx.now),
    }
}
