import { randomUUID } from "node:crypto"
import { MonsterModel } from "@/features/monsters/models/monster"
import { nameScore, type WikiRecord } from "../../analysis/matching"
import { fitSlots, matchSeed, pairSeeds, seedsOf, type CastCreature, type CastRecord } from "../../cast/match"
import type { CastImage, CastSeed } from "../../cast/types"
import { castMembers, type CastMemberDoc } from "../../models/cast"
import { Assets } from "../../models/media"
import { Npcs } from "../../models/preparation"
import type { PlanContent } from "../../plan/types"
import { loadRecords } from "../analysis/records"
import { planDocOf } from "../chapters/round"
import { instance } from "../materials/uploads"
import type { Master } from "../materials/access"
import { contentOf } from "../plan/plan"
import { requireSession } from "../session-prep/access"
import { readScript } from "../session-prep/versions"

/** O elenco acompanha o roteiro (DND-135): quem entrou aparece, quem saiu some, e o que o mestre decidiu fica. Sem IA e sem custo. */

export interface CastStock {
    records: CastRecord[]
    creatures: CastCreature[]
    /** Imagens da biblioteca e anexos dos registros, para sugerir o retrato. */
    images: { id: string; name: string }[]
    attachments: ReadonlyMap<string, readonly string[]>
}
const PICTURE = ["image/png", "image/jpeg", "image/webp"]

export async function castStock(campaignId: string): Promise<CastStock> {
    const [records, monsters, sheets, assets] = await Promise.all([
        loadRecords(campaignId, null),
        MonsterModel.find({ status: "active" }).select({ name: 1, originalName: 1 }).lean<{ _id: unknown; name: string; originalName?: string }[]>(),
        Npcs.find({ campaignId, active: true }).distinct("_id"),
        Assets.find({ campaignId, status: "ready", mime: { $in: PICTURE }, size: { $lte: 5 * 1024 * 1024 } }).select({ name: 1 }).sort({ _id: -1 }).limit(500).lean(),
    ])
    const active = new Set(sheets.map(String))
    const sheetOf = (record: WikiRecord) => {
        const own = record.subject?.kind === "npc" ? record.subject.id : record.same?.startsWith("npc:") ? record.same.slice(4) : null
        return own && active.has(own) ? own : null
    }
    const usable = new Set(assets.map((asset) => String(asset._id)))
    const people = records.filter((record) => record.kind === "npc" || record.kind === "character")
    return {
        records: people.map((record) => ({ id: record.id, names: record.names, entryId: record.entry?.id ?? null, npcId: sheetOf(record), character: record.kind === "character" || record.subject?.kind === "character" })),
        creatures: monsters.map((row) => ({ id: String(row._id), names: [row.name, ...(row.originalName ? [row.originalName] : [])] })),
        images: assets.map((asset) => ({ id: String(asset._id), name: asset.name.replace(/\.[a-z0-9]{2,5}$/i, "") })),
        attachments: new Map(people.flatMap((record) => (record.entry ? [[record.entry.id, record.entry.attachments.filter((id) => usable.has(id))] as const] : []))),
    }
}

function suggestedImage(doc: Pick<CastMemberDoc, "name" | "entryId" | "sheet">, stock: CastStock): Pick<CastImage, "kind" | "assetId"> {
    const attachment = doc.entryId ? stock.attachments.get(doc.entryId)?.[0] : undefined
    if (doc.sheet.choice?.kind === "linked") return { kind: "current", assetId: null }
    if (attachment) return { kind: "attachment", assetId: attachment }
    const named = stock.images.filter((image) => nameScore(doc.name, { names: [image.name] }) === 1)
    if (named.length === 1) return { kind: "library", assetId: named[0]!.id }
    return { kind: doc.sheet.choice?.kind === "catalog" ? "catalog" : "none", assetId: null }
}

const fresh = (campaignId: string, ownerId: string, sessionId: string, seed: CastSeed): CastMemberDoc => ({
    _id: randomUUID(),
    campaignId,
    instance: instance(),
    ownerId,
    sessionId,
    key: seed.key,
    name: seed.name,
    ref: seed.ref,
    person: seed.person,
    places: seed.places,
    order: 0,
    listed: true,
    scripted: seed.count,
    count: null,
    entryId: null,
    keep: false,
    doubt: null,
    chosen: false,
    slots: [],
    hp: "average",
    sheet: { choice: null, guidance: "", task: null, state: "idle", failure: null },
    image: { kind: "none", chosen: false, assetId: null, prompt: "", attempt: 1, retryAt: null, state: "idle", failure: null },
    token: { name: null, side: null, hidden: true },
    control: { memberId: null, permissions: { read: false, edit: false, move: false } },
    written: null,
    trace: [],
    warnings: [],
    suggestion: null,
    review: false,
    revision: 1,
    round: 1,
    busy: false,
    attempts: 0,
    next: 0,
    updatedAt: Date.now(),
})

export const countOf = (doc: Pick<CastMemberDoc, "count" | "scripted">) => doc.count ?? doc.scripted
/** Alguém único da história ganha registro; grupo nunca, porque o registro só aceita uma ficha. */
export const needsRecord = (doc: Pick<CastMemberDoc, "person" | "keep" | "count" | "scripted">) => (doc.person || doc.keep) && countOf(doc) === 1
/** O roteiro já aponta para o registro escolhido. */
export const isBound = (doc: Pick<CastMemberDoc, "ref" | "entryId">) => doc.entryId !== null && doc.ref?.type === "entry" && doc.ref.id === doc.entryId
export const ownSheets = (doc: Pick<CastMemberDoc, "slots" | "sheet">) => doc.sheet.choice?.kind !== "linked" && doc.slots.some((slot) => slot.state === "ready")
export const seedOf = (doc: CastMemberDoc) => ({ name: doc.name, ref: doc.ref, count: countOf(doc), person: doc.person })

/** Vagas, ficha ligada e retrato sugerido depois de qualquer mudança. */
export function settleMember(before: CastMemberDoc, stock: CastStock): CastMemberDoc {
    const doc = structuredClone(before)
    const { choice } = doc.sheet
    if (choice?.kind === "linked") {
        if (doc.slots[0]?.npcId !== choice.npcId || doc.slots.length !== 1) doc.slots = [{ n: 1, attempt: 1, npcId: choice.npcId, state: "ready", pictured: null, base: 0 }]
        doc.sheet.state = "ready"
    } else {
        doc.slots = fitSlots(doc.slots, countOf(doc)).slots
        const pending = doc.slots.some((slot) => slot.state === "pending")
        if (doc.sheet.state === "ready" && pending) doc.sheet.state = "idle"
        if (doc.sheet.state === "idle" && !pending && ownSheets(doc)) doc.sheet.state = "ready"
    }
    if (!doc.image.chosen && doc.image.state === "idle") Object.assign(doc.image, suggestedImage(doc, stock))
    return doc
}

function follow(before: CastMemberDoc, seed: CastSeed, sessionId: string, order: number, active: ReadonlySet<string>, stock: CastStock): CastMemberDoc | null {
    const doc = structuredClone({ ...before, sessionId, key: seed.key, name: seed.name, ref: seed.ref, person: seed.person, places: seed.places, scripted: seed.count, order, listed: true })
    // A ficha removida pelo mestre não volta sozinha; a ligada que sumiu volta a ser uma pergunta.
    if (doc.sheet.choice?.kind === "linked" && !active.has(doc.sheet.choice.npcId)) Object.assign(doc, { chosen: false, slots: [], sheet: { ...doc.sheet, choice: null, state: "idle", failure: null } })
    doc.slots = doc.slots.map((slot) => (slot.npcId && !active.has(slot.npcId) ? { ...slot, npcId: null, state: "gone" as const, pictured: null } : slot))
    if (!doc.chosen && !ownSheets(doc) && !doc.slots.some((slot) => slot.state === "gone")) {
        const match = matchSeed(seedOf(doc), stock.records, stock.creatures)
        if (!match) return null
        if (JSON.stringify(match.choice) !== JSON.stringify(doc.sheet.choice)) doc.sheet = { ...doc.sheet, choice: match.choice, state: "idle", failure: null }
        if (doc.sheet.choice?.kind !== "linked") doc.slots = doc.slots.filter((slot) => slot.state !== "ready")
        doc.entryId = match.entryId
        doc.doubt = match.doubt
    }
    return settleMember(doc, stock)
}

const plain = ({ updatedAt: _updated, revision: _revision, ...doc }: CastMemberDoc) => JSON.stringify(doc, (_key, value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value))

/** Confere o elenco com o roteiro de agora. Campanha arquivada só lê: nada é gravado. */
export async function syncCast(master: Master, sessionId: string): Promise<{ members: CastMemberDoc[]; content: PlanContent; stock: CastStock; scenes: Awaited<ReturnType<typeof readScript>>["scenes"] }> {
    const { campaignId } = master
    const content = contentOf(await planDocOf(campaignId))
    requireSession(content, sessionId)
    const [{ scenes, blocks }, stock] = await Promise.all([readScript(campaignId, sessionId, content), castStock(campaignId)])
    const seeds = seedsOf(blocks)
    const here = new Set(blocks.map((block) => block.id))
    const rows = await castMembers().find({ campaignId, $or: [{ sessionId }, { "places.blockId": { $in: [...here] } }] }).sort({ order: 1, _id: 1 }).toArray()
    // A cena que mudou de sessão traz o seu elenco.
    const before = rows.filter((doc) => doc.sessionId === sessionId || doc.places.every((place) => here.has(place.blockId)))
    const active = new Set((await Npcs.find({ campaignId, active: true, _id: { $in: before.flatMap((doc) => doc.slots.flatMap((slot) => slot.npcId ?? [])) } }).distinct("_id")).map(String))
    for (const record of stock.records) if (record.npcId) active.add(record.npcId)
    const kept = new Map(before.map((doc) => [doc._id, doc]))
    const next: CastMemberDoc[] = []
    pairSeeds(seeds, before.map((doc) => ({ id: doc._id, key: doc.key, name: doc.name, places: doc.places }))).forEach(({ seed, member }, order) => {
        const old = member && kept.get(member.id)
        // Em preparo, o participante só acompanha o roteiro quando terminar.
        const doc = old?.busy ? old : follow(old ?? fresh(campaignId, master.userId, sessionId, seed), seed, sessionId, order, active, stock)
        if (old) kept.delete(old._id)
        if (doc) next.push(doc)
        else if (old) kept.set(old._id, old)
    })
    const gone: CastMemberDoc[] = []
    for (const doc of kept.values()) {
        const slots = doc.slots.map((slot) => (slot.npcId && !active.has(slot.npcId) ? { ...slot, npcId: null, state: "gone" as const, pictured: null } : slot))
        if (doc.busy) next.push(doc)
        else if (ownSheets({ ...doc, slots })) next.push({ ...doc, slots, listed: false })
        else gone.push(doc)
    }
    if (master.status !== "active") return { members: next, content, stock, scenes }
    const known = new Map(before.map((doc) => [doc._id, doc]))
    // Primeiro quem saiu: a chave dele pode ser de outro agora.
    if (gone.length) await castMembers().deleteMany({ campaignId, busy: false, $or: gone.map((doc) => ({ _id: doc._id, revision: doc.revision })) })
    for (const doc of next) {
        const old = known.get(doc._id)
        if (old && plain(old) === plain(doc)) continue
        const { _id, revision, ...set } = { ...doc, updatedAt: Date.now() }
        // Outra aba pode ter gravado antes, ou a chave estar com quem ainda não mudou: a próxima leitura acerta.
        await (old ? castMembers().updateOne({ _id, revision, busy: false }, { $set: set, $inc: { revision: 1 } }) : castMembers().insertOne(doc)).catch((error: { code?: number }) => {
            if (error.code !== 11000) throw error
        })
    }
    return { members: await castMembers().find({ campaignId, sessionId }).sort({ listed: -1, order: 1, _id: 1 }).toArray(), content, stock, scenes }
}
