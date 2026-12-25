import type { PartState } from "../../../cast/constants"
import type { SheetChoice } from "../../../cast/types"
import type { CastMemberDoc } from "../../../models/cast"
import type { OccurrenceDoc } from "../../../models/cast-distribution"
import type { Npcs } from "../../../models/preparation"
import { kept, keptIn, without, type CleanContext, type DocOf } from "./common"
import { cleanText, cleanTexts } from "./text"

/** Elenco e fichas de NPC: a ficha volta com a vida cheia e sem quem a controlava. */

/** O que estava na fila não continua sozinho no destino: o mestre pede de novo. */
const settled = (state: PartState): PartState => (state === "queued" || state === "running" ? "idle" : state)

function choice(value: SheetChoice | null, ctx: CleanContext): SheetChoice | null {
    return value?.kind === "linked" && !ctx.has(value.npcId) ? null : value
}

export function cleanMember(doc: CastMemberDoc, ctx: CleanContext): CastMemberDoc | null {
    if (!ctx.has(doc.sessionId)) return null
    const slots = doc.slots.flatMap((slot) => (slot.npcId && !ctx.has(slot.npcId) ? [] : [slot]))
    const places = doc.places.filter((place) => ctx.has(place.blockId))
    // Fora do roteiro e sem ficha, não há o que guardar.
    if (!places.length && !slots.some((slot) => slot.npcId)) return null
    const known = doc.ref?.type !== "entry" || ctx.has(doc.ref.id)
    const { played: _played, claim: _claim, until: _until, owes: _owes, metered: _metered, ...rest } = doc
    const sheet = { ...doc.sheet, choice: choice(doc.sheet.choice, ctx), task: null, state: settled(doc.sheet.state) }
    return {
        ...cleanTexts({ ...rest, written: doc.written, suggestion: doc.suggestion }, ctx),
        instance: ctx.instance,
        ownerId: ctx.ownerId,
        // Sem o registro, a próxima leitura do roteiro casa a linha pelo lugar e pelo nome (`pairSeeds`).
        key: known ? doc.key : `row:${doc._id}`,
        ref: known ? doc.ref : null,
        among: keptIn(doc.among, ctx),
        places: places.map((place) => ({ ...place, sceneId: kept(place.sceneId, ctx) })),
        listed: doc.listed && places.length > 0,
        entryId: kept(doc.entryId, ctx),
        doubt: doc.doubt && { ...doc.doubt, entries: keptIn(doc.doubt.entries, ctx) },
        slots,
        sheet: sheet.choice || !doc.sheet.choice ? sheet : { ...sheet, state: "idle", failure: null },
        image: { ...doc.image, assetId: kept(doc.image.assetId, ctx), state: settled(doc.image.state) },
        control: { memberId: null, permissions: { read: false, edit: false, move: false } },
        revision: 1,
        asked: [],
        busy: false,
        attempts: 0,
        next: 0,
        updatedAt: ctx.now,
    }
}

/**
 * Onde a distribuição pôs cada um. A proposta da IA leu o roteiro e o mapa da origem e não decide mais nada; a posição que ela deu fica como
 * escolha do mestre (`imprint` vazio), para a próxima distribuição não a desfazer.
 */
export function cleanOccurrence(doc: OccurrenceDoc, ctx: CleanContext, goes: (tokenId: string) => boolean): OccurrenceDoc | null {
    const [castId, , placeId] = doc._id.split(":")
    if (!ctx.has(castId) || !ctx.has(doc.sessionId) || (placeId && !ctx.has(placeId))) return null
    const placed = doc.placed.filter((row) => ctx.has(row.sceneId) && ctx.has(row.npcId) && goes(row.tokenId)).map((row) => ({ ...row, imprint: row.proposal ? "" : row.imprint, proposal: null }))
    if (!doc.decision && !placed.length) return null
    return { ...doc, proposal: null, placed, left: [], revision: 1, updatedAt: ctx.now }
}

export type NpcRow = DocOf<typeof Npcs> & { _id: unknown }
export function cleanNpc(doc: NpcRow, ctx: CleanContext): NpcRow | null {
    if (!doc.active) return null
    return {
        ...without(doc, "controllerMemberId", "focus", "portraitAsset"),
        ...(doc.portraitAsset && ctx.has(doc.portraitAsset) ? { portraitAsset: doc.portraitAsset } : {}),
        statBlock: cleanTexts(doc.statBlock, ctx),
        masterNotes: doc.masterNotes && cleanText(doc.masterNotes, ctx),
        conditions: [],
        hpCurrent: doc.hpMax,
        hpTemp: 0,
        permissions: { read: false, edit: false, move: false },
        createdBy: ctx.ownerId,
        updatedBy: ctx.ownerId,
        operation: `copy:${String(doc._id)}`,
        revision: 1,
    } as NpcRow
}
