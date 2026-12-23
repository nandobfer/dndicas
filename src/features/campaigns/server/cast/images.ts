import { randomUUID } from "node:crypto"
import { DomainError } from "@/lib/api/route"
import { recordAudit } from "@/lib/db"
import type { ImageFailure } from "../../cast/constants"
import type { CastSlot } from "../../cast/types"
import { CampaignModel } from "../../models"
import { Npcs } from "../../models/preparation"
import { cleanup } from "../covers"
import { ownerTransaction } from "../journal/entries"
import type { EntryChange } from "../journal/publication"
import { actor, type Actor } from "../media/access"
import { copyPortrait, setPortrait, sourceBlock } from "../npc-create"
import { notifySheet, sourceKey } from "../preparation"
import { backoff, LostLease } from "../structure/job"
import { followSheet, recordsChanged } from "../world/links"
import { advance, commit, type CastJob } from "./job"

/** Retrato das fichas prontas (DND-135). É uma etapa à parte: falhar aqui nunca desfaz nem bloqueia a ficha. */

const POLL = 3000
const ATTEMPTS = 4
const FRAME = { scale: 1, offsetX: 0, offsetY: 0 }
class ImageError extends Error {
    constructor(readonly code: ImageFailure) {
        super(code)
    }
}
/** O que o mestre vê é a aparência; o que ele sabe ou esconde não entra no pedido. */
const promptOf = ({ doc }: CastJob) => {
    const description = typeof doc.written?.description === "string" ? doc.written.description : ""
    return (doc.image.prompt || [doc.name, description].filter(Boolean).join(". ")).slice(0, 4000)
}

/** Arquivo pronto da biblioteca, ou nulo enquanto a geração não termina. */
async function generated(job: CastJob, a: Actor): Promise<string | null> {
    const { doc } = job
    const { history, quota, requeueUnsent, reserve, settings } = await import("../media/generations")
    const config = await settings().catch(() => {
        throw new ImageError("unavailable")
    })
    const waitForQuota = async () => {
        const { next } = await quota(a, config)
        // Sem horário previsto, o limite do dia é zero: não há o que esperar.
        if (!next) throw new ImageError("unavailable")
        await commit(job, { image: { ...doc.image, state: "queued", retryAt: new Date(next) }, next: next + 1000 })
        return null
    }
    let row
    try {
        // Uma operação por tentativa: retomar devolve a mesma geração, sem pagar outra.
        row = await reserve(a, `cast:${doc._id}:${doc.image.attempt}`, { kind: "npcs", description: promptOf(job), references: [], ratio: "1:1" })
        if (row.status === "running" || row.status === "saving") row = (await history(a, row.id)) as typeof row
    } catch (error) {
        if (error instanceof DomainError && error.status === 429) return waitForQuota()
        if (error instanceof DomainError) throw new ImageError("rejected")
        throw error
    }
    if (row.status === "done" && row.assetId) return row.assetId
    if (row.status === "failed") {
        if (row.counts) throw new ImageError("unknown")
        if (doc.attempts + 1 >= ATTEMPTS) throw new ImageError("unavailable")
        try {
            await requeueUnsent(a, row.id)
        } catch (error) {
            if (error instanceof DomainError && error.status === 429) return waitForQuota()
            throw new ImageError("unavailable")
        }
        await commit(job, { attempts: doc.attempts + 1, next: Date.now() + backoff(doc.attempts + 1) })
        return null
    }
    await commit(job, { next: Date.now() + POLL })
    return null
}

/** Como copiar a imagem escolhida para uma chave da ficha. */
async function copier(job: CastJob): Promise<{ copy: (key: string) => Promise<void>; assetId?: string } | null> {
    const { campaignId, ownerId, image, sheet } = job.doc
    if (image.kind === "catalog") {
        const id = sheet.choice && "id" in sheet.choice ? sheet.choice.id : null
        const source = id ? sourceKey((await sourceBlock("monster", id, ownerId, null))?.image, "npcs") : undefined
        if (!source) throw new ImageError("source")
        return { copy: (key) => copyPortrait(source, key) }
    }
    const a = await actor(campaignId, ownerId, null, true)
    const assetId = image.kind === "generate" ? await generated(job, a) : image.assetId
    if (image.kind === "generate" && !assetId) return null
    if (!assetId) throw new ImageError("source")
    const { crop } = await import("../media/files")
    return { assetId, copy: (key) => crop(a, { assetId, framing: FRAME }, key) }
}

async function apply(job: CastJob, slot: CastSlot, { copy, assetId }: { copy: (key: string) => Promise<void>; assetId?: string }) {
    const { doc } = job
    const { campaignId, ownerId } = doc
    const { attempt } = doc.image
    const before = await Npcs.findOne({ _id: slot.npcId, campaignId, active: true }).select({ portraitKey: 1 }).lean()
    // Retrato trocado ou tirado pelo mestre fica como ele deixou.
    const theirs = (key: string | null | undefined) => (slot.pictured ? key !== slot.pictured.key : Boolean(key))
    const save = (next: CastSlot) => doc.slots.map((row) => (row.n === slot.n ? next : row))
    if (!before || theirs(before.portraitKey)) return commit(job, { slots: save({ ...slot, pictured: { attempt, key: slot.pictured?.key ?? "" } }) })
    const key = assetId ? `campaigns/${campaignId}/media/${assetId}/variants/${randomUUID()}` : `campaigns/${campaignId}/${randomUUID()}`
    try {
        await copy(key).catch((error: unknown) => {
            throw error instanceof DomainError ? new ImageError("source") : error
        })
        const done = await ownerTransaction(campaignId, ownerId, async (_viewer, session) => {
            await CampaignModel.updateOne({ _id: campaignId }, { $inc: { revision: 1 } }, { session, timestamps: false })
            const npc = await Npcs.findOne({ _id: slot.npcId, campaignId, active: true }).session(session)
            const skip = !npc || theirs(npc.portraitKey)
            let previous: string | null | undefined
            let base = slot.base
            let changes: EntryChange[] = []
            if (!skip) {
                const name = String(npc.statBlock.name ?? "")
                const old = npc.portraitKey
                previous = setPortrait(npc, { key, asset: assetId, frame: assetId ? FRAME : undefined })
                if (npc.revision === base) base++
                npc.updatedBy = ownerId
                npc.revision++
                await npc.save({ session })
                // Ninguém conferiu este retrato: os jogadores que leem o registro só o veem quando o mestre salvar a entrada.
                changes = await followSheet({ campaignId, userId: ownerId, owner: false }, { kind: "npc", id: slot.npcId! }, { name, portraitKey: old }, { name, portraitKey: key }, session)
            }
            const slots = save({ ...slot, base, pictured: { attempt, key: skip ? (slot.pictured?.key ?? "") : key } })
            await commit(job, { slots }, { session })
            return { skip, previous, slots, changes, members: [npc?.permissions?.read ? npc.controllerMemberId : null], revision: npc?.revision }
        })
        doc.slots = done.slots
        if (done.skip) return void (await cleanup(key))
        if (done.previous) await cleanup(done.previous)
        await recordAudit({ userId: ownerId, entidade: "NpcCampanha", entidadeId: slot.npcId!, acao: "ATUALIZAR", depois: { campaignId, operation: "elenco retrato", revision: done.revision } })
        await (await import("../token-realtime")).notifyLink(campaignId, "npcs", slot.npcId!).catch(() => undefined)
        if (done.changes.length) await recordsChanged({ campaignId, ownerId, userId: ownerId }, { changes: done.changes, action: "acompanhar" })
        await notifySheet(campaignId, ownerId, "npcs", done.members)
    } catch (error) {
        await cleanup(key)
        throw error
    }
}

/** Devolve `false` quando ainda espera a geração ou a cota. */
export async function runImage(job: CastJob): Promise<boolean> {
    const { doc } = job
    const targets = () => doc.slots.filter((slot) => slot.state === "ready" && slot.pictured?.attempt !== doc.image.attempt)
    try {
        if (doc.image.kind !== "none" && doc.image.kind !== "current" && targets().length) {
            if (doc.image.state !== "running") await advance(job, { image: { ...doc.image, state: "running", failure: null, retryAt: null } })
            const source = await copier(job)
            if (!source) return false
            for (const slot of targets()) await apply(job, slot, source)
        }
        await commit(job, { image: { ...doc.image, state: "ready", failure: null, retryAt: null } })
    } catch (error) {
        if (error instanceof LostLease || job.signal.aborted) throw error
        // Falha passageira (armazenamento, rede) tenta de novo sozinha; nada aqui chega a pagar.
        if (!(error instanceof ImageError) && !(error instanceof DomainError) && doc.attempts + 1 < ATTEMPTS) {
            await commit(job, { attempts: doc.attempts + 1, next: Date.now() + backoff(doc.attempts + 1) })
            return false
        }
        await commit(job, { image: { ...doc.image, state: "failed", failure: error instanceof ImageError ? error.code : "unavailable", retryAt: null } })
    }
    return true
}
