import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { MonsterModel } from "@/features/monsters/models/monster"
import { nameScore, type WikiRecord } from "../../analysis/matching"
import { fitSlots, matchSeed, pairSeeds, seedsOf, type CastCreature, type CastRecord } from "../../cast/match"
import type { CastImage, CastSeed } from "../../cast/types"
import { castMembers, type CastMemberDoc } from "../../models/cast"
import { Assets } from "../../models/media"
import { Npcs } from "../../models/preparation"
import type { PlanContent } from "../../plan/types"
import type { PrepBlock } from "../../session-prep/types"
import { loadIdentities } from "../analysis/records"
import { planDocOf } from "../chapters/round"
import { instance } from "../materials/uploads"
import type { Master } from "../materials/access"
import { contentOf } from "../plan/plan"
import { sourceKey } from "../preparation"
import { requireSession } from "../session-prep/access"
import { readScript } from "../session-prep/versions"
import { pairPlayed, playedScript } from "./played"
import { countItems } from "../preparation-telemetry"

/** O elenco acompanha o roteiro (DND-135): quem entrou aparece, quem saiu some, e o que o mestre decidiu fica. Sem IA e sem custo. */

export interface CastStock {
    records: CastRecord[]
    creatures: CastCreature[]
    /** Criaturas do catálogo que têm retrato. */
    portraits: ReadonlySet<string>
    /** Imagens da biblioteca e anexos dos registros, para sugerir o retrato. */
    images: { id: string; name: string }[]
    attachments: ReadonlyMap<string, readonly string[]>
}
const PICTURE = ["image/png", "image/jpeg", "image/webp"]

async function peopleOf(campaignId: string, session: ClientSession | null) {
    const records = await loadIdentities(campaignId, session)
    const active = new Set((await Npcs.find({ campaignId, active: true }).session(session).distinct("_id")).map(String))
    const sheetOf = (record: Pick<WikiRecord, "subject" | "same">) => {
        const own = record.subject?.kind === "npc" ? record.subject.id : record.same?.startsWith("npc:") ? record.same.slice(4) : null
        return own && active.has(own) ? own : null
    }
    return records
        .filter((record) => record.kind === "npc" || record.kind === "character")
        .map((record) => ({ attachments: record.entry?.attachments ?? [], person: { id: record.id, names: record.names, entryId: record.entry?.id ?? null, npcId: sheetOf(record), guessed: !record.subject, character: record.kind === "character" || record.subject?.kind === "character" } satisfies CastRecord }))
}
/** Quem está no mundo agora, lido na transação de quem vai decidir. */
export const castRecords = async (campaignId: string, session: ClientSession): Promise<CastRecord[]> => (await peopleOf(campaignId, session)).map((row) => row.person)

const hasPortrait = (url?: string | null) => {
    try {
        return Boolean(sourceKey(url, "npcs"))
    } catch {
        return false
    }
}

export async function castStock(campaignId: string): Promise<CastStock> {
    const [people, monsters, assets] = await Promise.all([
        peopleOf(campaignId, null),
        MonsterModel.find({ status: "active" }).select({ name: 1, originalName: 1, image: 1 }).lean<{ _id: unknown; name: string; originalName?: string; image?: string }[]>(),
        Assets.find({ campaignId, status: "ready", mime: { $in: PICTURE }, size: { $lte: 5 * 1024 * 1024 } }).select({ name: 1 }).sort({ _id: -1 }).limit(500).lean(),
    ])
    const usable = new Set(assets.map((asset) => String(asset._id)))
    return {
        records: people.map((row) => row.person),
        creatures: monsters.map((row) => ({ id: String(row._id), names: [row.name, ...(row.originalName ? [row.originalName] : [])] })),
        portraits: new Set(monsters.flatMap((row) => (hasPortrait(row.image) ? [String(row._id)] : []))),
        images: assets.map((asset) => ({ id: String(asset._id), name: asset.name.replace(/\.[a-z0-9]{2,5}$/i, "") })),
        attachments: new Map(people.flatMap(({ person, attachments }) => (person.entryId ? [[person.entryId, attachments.filter((id) => usable.has(id))] as const] : []))),
    }
}

/** A criatura do catálogo de onde a ficha sai tem retrato para copiar? */
export const catalogPortrait = ({ sheet: { choice } }: Pick<CastMemberDoc, "sheet">, stock: Pick<CastStock, "portraits">) => Boolean(choice && "id" in choice && stock.portraits.has(choice.id))

function suggestedImage(doc: Pick<CastMemberDoc, "name" | "entryId" | "sheet">, stock: CastStock): Pick<CastImage, "kind" | "assetId"> {
    const attachment = doc.entryId ? stock.attachments.get(doc.entryId)?.[0] : undefined
    if (doc.sheet.choice?.kind === "linked") return { kind: "current", assetId: null }
    if (attachment) return { kind: "attachment", assetId: attachment }
    const named = stock.images.filter((image) => nameScore(doc.name, { names: [image.name] }) === 1)
    if (named.length === 1) return { kind: "library", assetId: named[0]!.id }
    return { kind: doc.sheet.choice?.kind === "catalog" && catalogPortrait(doc, stock) ? "catalog" : "none", assetId: null }
}

export const uncontrolled = (): CastMemberDoc["control"] => ({ memberId: null, permissions: { read: false, edit: false, move: false } })
/** Imagem, token e controle antes de qualquer decisão do mestre. */
const undecided = (attempt = 1): Pick<CastMemberDoc, "image" | "token" | "control"> => ({
    image: { kind: "none", chosen: false, assetId: null, prompt: "", attempt, state: "idle", failure: null },
    token: { name: null, side: null, hidden: true },
    control: uncontrolled(),
})
/** Sem ficha escrita, nada do que se sabia dela vale. */
export const unwritten = (): Pick<CastMemberDoc, "written" | "trace" | "warnings" | "issues" | "resolved" | "fix" | "suggestion" | "review"> => ({ written: null, trace: [], warnings: [], issues: [], resolved: [], fix: { allowed: false }, suggestion: null, review: false })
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
    among: seed.among,
    places: seed.places,
    order: 0,
    listed: true,
    scripted: seed.count,
    count: null,
    entryId: null,
    keep: false,
    doubt: null,
    chosen: false,
    other: false,
    slots: [],
    issued: 0,
    hp: "average",
    sheet: { choice: null, guidance: "", task: null, state: "idle", failure: null },
    ...undecided(),
    ...unwritten(),
    revision: 1,
    round: 1,
    asked: [],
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
export const seedOf = (doc: CastMemberDoc) => ({ name: doc.name, ref: doc.ref, count: countOf(doc), person: doc.person || doc.keep, among: doc.among })

/** Fichas que a linha usa agora, próprias ou de alguém que já existia. */
const heldSheets = ({ sheet: { choice }, slots }: Pick<CastMemberDoc, "slots" | "sheet">) => (choice?.kind === "linked" ? [choice.npcId] : slots.flatMap((slot) => (slot.state === "ready" && slot.npcId ? [slot.npcId] : [])))

/** A ficha da linha é de outra pessoa: o registro já tem a sua, ou ela pertence a outro registro. */
export function foreignSheet(doc: CastMemberDoc, records: readonly CastRecord[]): boolean {
    const held = heldSheets(doc)
    const record = doc.entryId === null ? undefined : records.find((row) => row.entryId === doc.entryId)
    if (!record || !held.length || countOf(doc) !== 1 || (record.npcId && held.includes(record.npcId))) return false
    return record.character || record.npcId !== null || records.some((row) => row.entryId !== null && row.npcId !== null && held.includes(row.npcId))
}

/** Ligado no roteiro depois da escolha: a pessoa é aquele registro, e não um novo com o mesmo nome. */
function cited(before: CastMemberDoc, seed: CastSeed, records: readonly CastRecord[]): CastMemberDoc {
    const doc = { ...before, scripted: seed.count }
    const { ref } = seed
    if (ref?.type !== "entry" || ref.id === before.ref?.id) return doc
    const held = heldSheets(before)
    const loose = (row: CastRecord) => row.npcId === null || (Boolean(row.guessed) && held.includes(row.npcId))
    return { ...doc, entryId: ref.id, other: false, owes: held.length > 0 && records.some((row) => row.entryId === ref.id && loose(row)) }
}

/**
 * Quem esta pessoa é no mundo de agora, sem mudar de onde vem a ficha: outra sessão pode ter criado o registro ou a ficha dela depois
 * que o mestre abriu o elenco. Quem ele disse ser outra pessoa não é procurado pelo nome. Nulo: é personagem de jogador.
 */
export function recognize(before: CastMemberDoc, stock: Pick<CastStock, "records" | "creatures">): CastMemberDoc | null {
    const { choice } = before.sheet
    if (choice?.kind === "linked" && foreignSheet(before, stock.records)) {
        // A ficha escolhida antes continua em NPCs; aqui vale a do registro, ou a que falta criar para ele. O que o mestre ajustou era
        // para a outra pessoa: o nome, a visibilidade e o acesso dela não passam para esta.
        const match = matchSeed({ ...seedOf(before), ref: { type: "entry", id: before.entryId! } }, stock.records, stock.creatures)
        return match && { ...before, ...undecided(before.image.attempt + 1), ...match, chosen: false, owes: false, slots: [], ...unwritten(), sheet: { ...before.sheet, guidance: "", choice: match.choice, state: "idle", failure: null, task: null } }
    }
    if (choice?.kind === "linked") {
        const record = before.entryId ? undefined : stock.records.find((row) => row.npcId === choice.npcId && row.entryId)
        return record ? { ...before, entryId: record.entryId } : before
    }
    if (countOf(before) !== 1 || before.slots.some((slot) => slot.state !== "pending")) return before
    if (!before.entryId && (before.other || !needsRecord(before))) return before
    const known = stock.records.some((row) => row.entryId !== null && row.entryId === before.entryId)
    const match = matchSeed({ ...seedOf(before), ref: known ? { type: "entry", id: before.entryId! } : null }, stock.records, stock.creatures)
    if (!match) return null
    if (match.choice?.kind === "linked") return { ...before, entryId: match.entryId, doubt: null, ...unwritten(), sheet: { ...before.sheet, choice: match.choice, state: "idle", failure: null, task: null } }
    const rivals = match.doubt?.entries ?? []
    // Sobre uma escolha do mestre, só um homônimo de verdade volta a ser pergunta.
    const namesake = (id: string) => before.among.includes(id) || stock.records.some((row) => row.entryId === id && nameScore(before.name, row) === 1)
    if (rivals.length && (!before.chosen || rivals.some(namesake))) return { ...before, chosen: false, entryId: null, doubt: match.doubt, sheet: { ...before.sheet, choice: null, state: "idle", failure: null, task: null } }
    return rivals.length ? before : { ...before, entryId: match.entryId }
}

/** Vagas, ficha ligada e retrato sugerido depois de qualquer mudança. */
export function settleMember(before: CastMemberDoc, stock: CastStock): CastMemberDoc {
    const doc = structuredClone(before)
    const { choice } = doc.sheet
    if (choice?.kind === "linked") {
        if (doc.slots[0]?.npcId !== choice.npcId || doc.slots.length !== 1) doc.slots = [{ n: 1, attempt: 1, npcId: choice.npcId, state: "ready", pictured: null, base: 0 }]
        doc.sheet.state = "ready"
    } else {
        doc.slots = fitSlots(doc.slots, countOf(doc), doc.issued).slots
        const pending = doc.slots.some((slot) => slot.state === "pending")
        if (doc.sheet.state === "ready" && pending) doc.sheet.state = "idle"
        if (doc.sheet.state === "idle" && !pending && ownSheets(doc)) doc.sheet.state = "ready"
    }
    // Sem retrato para copiar, a imagem está faltando: pode ser gerada, em vez de falhar.
    if (doc.image.kind === "catalog" && (doc.image.state === "idle" || doc.image.state === "failed") && !catalogPortrait(doc, stock)) Object.assign(doc.image, { chosen: false, state: "idle", failure: null })
    if (!doc.image.chosen && doc.image.state === "idle") Object.assign(doc.image, suggestedImage(doc, stock))
    return doc
}

function follow(before: CastMemberDoc, seed: CastSeed, sessionId: string, order: number, active: ReadonlySet<string>, stock: CastStock): CastMemberDoc | null {
    const doc = structuredClone({ ...cited(before, seed, stock.records), sessionId, key: seed.key, name: seed.name, ref: seed.ref, person: seed.person, among: seed.among, places: seed.places, scripted: seed.count, order, listed: true, ...(before.played ? { played: null } : {}) })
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
        doc.owes = false
        return settleMember(doc, stock)
    }
    const known = recognize(doc, stock)
    // Ligada a um personagem de jogador: ele já tem a própria ficha.
    if (!known && foreignSheet(doc, stock.records)) return null
    return settleMember(known ?? doc, stock)
}

const plain = ({ updatedAt: _updated, revision: _revision, ...doc }: CastMemberDoc) => JSON.stringify(doc, (_key, value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value))

/** As linhas guardadas do elenco da sessão, com o das cenas que vieram de outra. */
async function castRows(campaignId: string, sessionId: string, blocks: readonly PrepBlock[], session?: ClientSession): Promise<CastMemberDoc[]> {
    const here = new Set(blocks.map((block) => block.id))
    const rows = await castMembers().find({ campaignId, $or: [{ sessionId }, { "places.blockId": { $in: [...here] } }] }, { session }).sort({ order: 1, _id: 1 }).toArray()
    // A cena que mudou de sessão traz o seu elenco.
    return rows.filter((doc) => doc.sessionId === sessionId || doc.places.every((place) => here.has(place.blockId)))
}
/** Como o roteiro de agora deixa o elenco, sem gravar: quem fica (`next`) e as linhas que saem (`gone`). */
async function followScript({ campaignId, userId }: Pick<Master, "campaignId" | "userId">, sessionId: string, blocks: readonly PrepBlock[], before: readonly CastMemberDoc[], stock: CastStock, session?: ClientSession): Promise<{ next: CastMemberDoc[]; gone: CastMemberDoc[] }> {
    const seeds = seedsOf(blocks)
    const active = new Set((await Npcs.find({ campaignId, active: true, _id: { $in: before.flatMap((doc) => doc.slots.flatMap((slot) => slot.npcId ?? [])) } }).session(session ?? null).distinct("_id")).map(String))
    for (const record of stock.records) if (record.npcId) active.add(record.npcId)
    const kept = new Map(before.map((doc) => [doc._id, doc]))
    // Quem o encontro em jogo cita não sai nem troca de ficha com o roteiro de agora.
    const played = await playedScript(campaignId, session)
    const blocksInPlay = new Set(played?.seeds.flatMap((seed) => seed.places.map((place) => place.blockId)))
    const inPlay = new Map((played ? pairPlayed(played.id, played.seeds, before.filter((doc) => doc.sessionId === played.sessionId || doc.played?.play === played.id || doc.places.some((place) => blocksInPlay.has(place.blockId)))) : []).map(({ seed, member }) => [member._id, { play: played!.id, key: seed.key }]))
    const next: CastMemberDoc[] = []
    pairSeeds(seeds, before.map((doc) => ({ id: doc._id, key: doc.key, name: doc.name, entryId: doc.entryId, places: doc.places }))).forEach(({ seed, member }, order) => {
        const paired = member && kept.get(member.id)
        // As fichas feitas para esta linha não são da pessoa que ela cita agora: ficam guardadas, fora da lista.
        let old = paired && !paired.busy && ownSheets(paired) && foreignSheet(cited(paired, seed, stock.records), stock.records) ? null : paired
        const followed = (row: CastMemberDoc | null | undefined) => follow(row ?? fresh(campaignId, userId, sessionId, seed), seed, sessionId, order, active, stock)
        // Em preparo, o participante só acompanha o roteiro quando terminar.
        let doc = old?.busy ? old : followed(old)
        const linked = old && inPlay.has(old._id) && old.sheet.choice?.kind === "linked" ? old.sheet.choice.npcId : null
        if (linked && active.has(linked) && doc && !(doc.sheet.choice?.kind === "linked" && doc.sheet.choice.npcId === linked)) {
            // A linha agora é de outra pessoa; a que está em jogo fica guardada para a partida.
            old = null
            doc = followed(null)
        }
        if (old) kept.delete(old._id)
        if (doc) next.push(doc)
        else if (old) kept.set(old._id, old)
    })
    const gone: CastMemberDoc[] = []
    const keys = new Set(seeds.map((seed) => seed.key))
    for (const doc of kept.values()) {
        const slots = doc.slots.map((slot) => (slot.npcId && !active.has(slot.npcId) ? { ...slot, npcId: null, state: "gone" as const, pictured: null } : slot))
        if (doc.busy) next.push(doc)
        else if (inPlay.has(doc._id) || ownSheets({ ...doc, slots })) next.push({ ...doc, slots, listed: false, key: keys.has(doc.key) ? `gone:${doc._id}` : doc.key, ...(inPlay.has(doc._id) ? { played: inPlay.get(doc._id) } : doc.played ? { played: null } : {}) })
        else gone.push(doc)
    }
    return { next, gone }
}
/**
 * O elenco destas sessões como o roteiro de agora o deixa, lido na transação de quem vai decidir e sem gravar (DND-137): editar o roteiro
 * não mexe nas linhas guardadas, que só acompanham quando o elenco é aberto. Só quem é e que fichas tem; a criatura do catálogo não conta.
 * O leitor vale por uma transação: os registros e cada sessão do roteiro são lidos uma vez, mesmo que um lugar publique vários andares.
 */
export type CurrentCast = (sessionIds: readonly string[], content: PlanContent) => Promise<CastMemberDoc[]>
export function currentCast(campaignId: string, session: ClientSession): CurrentCast {
    let stock: CastStock | undefined
    const known = new Map<string, CastMemberDoc[]>()
    return async (sessionIds, content) => {
        for (const sessionId of sessionIds) {
            if (known.has(sessionId)) continue
            stock ??= { records: await castRecords(campaignId, session), creatures: [], portraits: new Set(), images: [], attachments: new Map() }
            const { blocks } = await readScript(campaignId, sessionId, content, session)
            // O participante em preparo só é gravado quando terminar, mas quem ele é no roteiro já mudou.
            const rows = (await castRows(campaignId, sessionId, blocks, session)).map((doc) => ({ ...doc, busy: false }))
            known.set(sessionId, (await followScript({ campaignId, userId: "" }, sessionId, blocks, rows, stock, session)).next)
        }
        return sessionIds.flatMap((sessionId) => known.get(sessionId)!)
    }
}

const linkedSheet = (doc: CastMemberDoc | undefined) => (doc?.sheet.choice?.kind === "linked" ? doc.sheet.choice.npcId : null)
/** O participante passou a usar uma ficha que já existia na campanha. */
export const reusesSheet = (before: CastMemberDoc | undefined, after: CastMemberDoc) => ![null, linkedSheet(before)].includes(linkedSheet(after))

/** Confere o elenco com o roteiro de agora. Sem `save`, como na campanha arquivada, só lê: nada é gravado. */
export async function syncCast(master: Master, sessionId: string, save = true): Promise<{ members: CastMemberDoc[]; content: PlanContent; stock: CastStock; scenes: Awaited<ReturnType<typeof readScript>>["scenes"] }> {
    const { campaignId } = master
    const content = contentOf(await planDocOf(campaignId))
    requireSession(content, sessionId)
    const [{ scenes, blocks }, stock] = await Promise.all([readScript(campaignId, sessionId, content), castStock(campaignId)])
    const before = await castRows(campaignId, sessionId, blocks)
    const { next, gone } = await followScript(master, sessionId, blocks, before, stock)
    if (!save || master.status !== "active") return { members: next, content, stock, scenes }
    const known = new Map(before.map((doc) => [doc._id, doc]))
    // Primeiro quem saiu: a chave dele pode ser de outro agora.
    if (gone.length) await castMembers().deleteMany({ campaignId, busy: false, $or: gone.map((doc) => ({ _id: doc._id, revision: doc.revision })) })
    for (const doc of [...next].sort((a, b) => Number(a.listed) - Number(b.listed))) {
        const old = known.get(doc._id)
        if (old && plain(old) === plain(doc)) continue
        const { _id, revision, ...set } = { ...doc, updatedAt: Date.now() }
        // Outra aba pode ter gravado antes, ou a chave estar com quem ainda não mudou: a próxima leitura acerta.
        const saved = await (old ? castMembers().updateOne({ _id, revision, busy: false }, { $set: set, $inc: { revision: 1 } }) : castMembers().insertOne(doc)).catch((error: { code?: number }) => {
            if (error.code !== 11000) throw error
        })
        if (saved && (!("modifiedCount" in saved) || saved.modifiedCount) && reusesSheet(old, doc)) countItems("cast", "reused", 1)
    }
    return { members: await castMembers().find({ campaignId, sessionId }).sort({ listed: -1, order: 1, _id: 1 }).toArray(), content, stock, scenes }
}
