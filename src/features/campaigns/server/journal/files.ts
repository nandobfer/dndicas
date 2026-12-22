import mongoose from "mongoose"
import { getFileObject } from "@/lib/storage/s3"
import { Assets } from "../../models/media"
import { JournalEntries } from "../../models/journal"
import { Characters, Npcs } from "../../models/preparation"
import type { JournalSubjectOption } from "../../journal/types"
import { missing } from "../access"
import { assetsOf } from "./dto"
import { findVisibleEntry } from "./entries"
import { subjectKey } from "./subjects"
import { contentOf, type JournalViewer } from "./visibility"

/**
 * Arquivos do diário (DND-102): anexo e retrato do personagem/NPC vinculado só saem pela entrada que o leitor vê. Depois de
 * abrir o objeto, confere de novo (vínculo, permissão e a entrada), como a biblioteca: revogado no meio = 404.
 */

const fileHeaders = (type: string) => ({ "Content-Type": type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" })

async function attachmentOf(viewer: JournalViewer, entryId: string, assetId: string) {
    const doc = await findVisibleEntry(viewer, entryId)
    const content = contentOf(doc, viewer)
    if (!content || !assetsOf(content).includes(assetId) || !mongoose.isObjectIdOrHexString(assetId)) throw missing()
    const asset = await Assets.findOne({ _id: assetId, campaignId: viewer.campaignId, status: "ready" }).lean()
    if (!asset) throw missing()
    return asset
}

export async function attachmentFile(viewer: JournalViewer, entryId: string, assetId: string, thumbnail: boolean, recheck: () => Promise<JournalViewer>) {
    const asset = await attachmentOf(viewer, entryId, assetId)
    const key = thumbnail ? asset.thumbnail : asset.key
    if (!key) throw missing()
    const object = await getFileObject(key)
    try {
        const current = await recheck()
        if (current.memberId !== viewer.memberId || current.owner !== viewer.owner) throw missing()
        await attachmentOf(current, entryId, assetId)
    } catch (error) {
        await object.body?.cancel().catch(() => undefined)
        throw error
    }
    return new Response(object.body, { headers: fileHeaders(thumbnail ? "image/png" : asset.mime) })
}

async function portraitKeyOf(viewer: JournalViewer, entryId: string) {
    const content = contentOf(await findVisibleEntry(viewer, entryId), viewer)
    const subject = content?.subject
    if (!subject) throw missing()
    // O jogador só recebe a cópia feita na publicação; o retrato atual da preparação é do mestre.
    if (!viewer.owner) {
        if (!subject.portraitKey) throw missing()
        return subject.portraitKey
    }
    const model = (subject.kind === "character" ? Characters : Npcs) as typeof Npcs
    const row = await model.findOne({ _id: subject.id, campaignId: viewer.campaignId, active: true }).select({ portraitKey: 1 }).lean()
    if (!row?.portraitKey) throw missing()
    return row.portraitKey
}

/** Só a imagem do retrato: a ficha, o bloco de estatísticas e as notas do mestre nunca saem por aqui. */
export async function portraitFile(viewer: JournalViewer, entryId: string, recheck: () => Promise<JournalViewer>) {
    const key = await portraitKeyOf(viewer, entryId)
    const object = await getFileObject(key)
    try {
        const current = await recheck()
        if (current.memberId !== viewer.memberId || current.owner !== viewer.owner || (await portraitKeyOf(current, entryId)) !== key) throw missing()
    } catch (error) {
        await object.body?.cancel().catch(() => undefined)
        throw error
    }
    return new Response(object.body, { headers: fileHeaders(object.contentType ?? "image/png") })
}

/** Personagens e NPCs da campanha para vincular a uma entrada (mestre; só id, nome e tipo). */
export async function subjects(viewer: JournalViewer): Promise<JournalSubjectOption[]> {
    if (!viewer.owner) throw missing()
    const [linked, characters, npcs] = await Promise.all([
        JournalEntries.find({ campaignId: viewer.campaignId, deletedAt: null, "draft.subject": { $ne: null } }).select({ "draft.subject": 1, "draft.title": 1 }).lean(),
        Characters.find({ campaignId: viewer.campaignId, active: true }).select({ "sheet.name": 1 }).limit(200).lean(),
        Npcs.find({ campaignId: viewer.campaignId, active: true }).select({ "statBlock.name": 1, instanceNumber: 1 }).limit(300).lean(),
    ])
    const entries = new Map(linked.map((row) => [subjectKey(row.draft.subject!), { id: String(row._id), title: row.draft.title }]))
    const entryOf = (kind: string, id: unknown) => entries.get(`${kind}:${String(id)}`) ?? null
    return [
        ...characters.map((row) => ({ kind: "character" as const, id: String(row._id), entry: entryOf("character", row._id), name: String((row.sheet as { name?: string } | undefined)?.name || "Personagem") })),
        ...npcs.map((row) => ({ kind: "npc" as const, id: String(row._id), entry: entryOf("npc", row._id), name: `${String((row.statBlock as { name?: string } | undefined)?.name || "NPC")}${row.instanceNumber > 1 ? ` ${row.instanceNumber}` : ""}` })),
    ]
}
