import { Types, type ClientSession } from "mongoose"
import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { Characters } from "../models/preparation"
import { Pregens, type PregenAggregate } from "../models/pregens"
import { Assets } from "../models/media"
import { missing } from "./access"
import { pregenDrafts } from "../models/pregen-drafts"
import { briefFor, editBrief } from "./pregen-brief"
import { type Context, type Result, checkVersion, conflict, forbidden, portraitLost, sourceKey } from "./preparation"
import { SUMMARY_FIELDS, changedFields, copyRows, editSheet, freshSheet, personalRows, sheetCreation, sheetDto, sheetOrigin, sheetSummary, type SheetDoc, type SheetRows } from "./sheet-aggregate"

type Pregen = InstanceType<typeof Pregens>
type Character = InstanceType<typeof Characters>
const availability = z.strictObject({ available: z.boolean() })
const portraitUrl = (campaignId: string, id: unknown, version: number) => `/api/campaigns/${campaignId}/pregens/${id}/portrait?v=${version}`

/** De onde copiar o retrato de uma ficha: arquivo público do app ou endereço externo. `undefined`: não há como copiar. */
export function portraitSource(photo?: string | null) {
    if (photo && /^https?:\/\//i.test(photo)) return photo
    try {
        return sourceKey(photo)
    } catch {
        return undefined
    }
}

/** O jogador só alcança o que o mestre disponibilizou, e só enquanto a opção está ligada. */
const visible = (ctx: Context) => ({ campaignId: ctx.id, active: true, ...(ctx.owner ? {} : { available: true }) })

function slot(doc: Pick<PregenAggregate, "available" | "claimedBy" | "characterId">, ctx: Context) {
    const mine = doc.claimedBy === ctx.memberId
    return {
        available: doc.available,
        claimedBy: doc.claimedBy ?? null,
        ...(ctx.owner || mine ? { characterId: doc.characterId ?? null } : {}),
    }
}
/** Quem não é o mestre lê só o bloco público: o do titular chega na cópia de quem escolheu, e não antes. */
const dto = (doc: Pregen, ctx: Context) => ({ ...sheetDto(doc as SheetDoc), ...slot(doc, ctx), brief: briefFor(doc.brief, ctx.owner ? "master" : "public"), ...(ctx.owner ? { review: !!doc.review } : {}), canEdit: ctx.owner && ctx.editable, canMove: false })

const inReview = (next: string) => new DomainError(409, `Este personagem ainda está em revisão. ${next}`, "PREGEN_REVIEW")

/** Imagem "Só mestre" não chega aos jogadores sem o mestre confirmar. */
async function requireExposure(assetId: string | undefined, ctx: Context) {
    if (!assetId || ctx.req.headers.get("X-Confirm-Exposure") === "true") return
    const file = await Assets.findOne({ _id: assetId, campaignId: ctx.id, exposure: "master" }).select("name").session(ctx.session).lean()
    if (file) throw new DomainError(409, `O retrato “${file.name}” está marcado como “Só mestre”. Confirme para mostrar aos jogadores.`, "MASTER_ONLY")
}

async function list(ctx: Context): Promise<Result> {
    if (!ctx.owner && !ctx.options.pregens) return { data: [] }
    const docs = await Pregens.find(visible(ctx))
        .select(`available claimedBy characterId brief.public.concept brief.public.role ${ctx.owner ? "review " : ""}${SUMMARY_FIELDS}`)
        .sort({ createdAt: 1, _id: 1 })
        .session(ctx.session)
        .lean()
    // Quem já jogou com um deles retoma a própria cópia: a tela avisa antes da escolha.
    const kept = new Set(ctx.owner ? [] : await Characters.distinct("pregenId", { campaignId: ctx.id, memberId: ctx.memberId, active: false, pregenId: { $type: "string" } }).session(ctx.session))
    return { data: docs.map((doc) => ({ ...sheetSummary(doc), ...slot(doc, ctx), concept: doc.brief?.public?.concept || null, role: doc.brief?.public?.role ?? null, ...(ctx.owner ? { review: !!doc.review } : {}), ...(kept.has(String(doc._id)) ? { resumes: true } : {}) })) }
}

async function create(ctx: Context): Promise<Result> {
    const input = sheetCreation.parse(ctx.body),
        sourceSheetId = "sourceSheetId" in input ? input.sourceSheetId : undefined
    const existing = await Pregens.findOne({ campaignId: ctx.id, createdBy: ctx.userId, operation: input.operation }).session(ctx.session)
    if (existing) {
        if (!existing.active || existing.sourceSheetId !== sourceSheetId) throw conflict()
        return { data: dto(existing, ctx), revision: existing.revision }
    }
    const original = await sheetOrigin(ctx, input)
    const image = sourceSheetId ? portraitSource(original.photo) : undefined
    if (sourceSheetId && original.photo && !image) throw portraitLost()
    if (ctx.preflight) return { data: null, sourceKey: image }
    if (image !== ctx.originalKey) throw conflict()
    const _id = new Types.ObjectId()
    const photo = ctx.portraitKey ? portraitUrl(ctx.id, _id, 1) : null
    const doc = new Pregens({
        _id,
        campaignId: ctx.id,
        createdBy: ctx.userId,
        updatedBy: ctx.userId,
        operation: input.operation,
        sourceSheetId,
        portraitKey: ctx.portraitKey,
        sheet: freshSheet(original, { _id, slug: `preparado-${_id}`, userId: ctx.userId, photo }),
    })
    if (sourceSheetId) copyRows(doc as SheetDoc, await personalRows(sourceSheetId, ctx.session))
    await doc.save({ session: ctx.session })
    return { data: dto(doc, ctx), effect: { id: String(_id), members: [], revision: doc.revision, pregens: "owner", after: { sourceSheetId } } }
}

/** O banco do mestre. O jogador lê os disponíveis; a escolha é a criação de personagem, em `characters.ts`. */
export async function pregens(ctx: Context): Promise<Result> {
    const { resource, action, row, session } = ctx,
        { method } = ctx.req
    if (ctx.write && !ctx.owner) throw forbidden()
    if (!resource) return ctx.write ? create(ctx) : list(ctx)
    const doc = !ctx.owner && !ctx.options.pregens ? null : await Pregens.findOne({ ...visible(ctx), _id: resource }).session(session)
    if (!doc) throw missing()
    if (action === "portrait" && !row && !ctx.write) return { data: null, key: doc.portraitKey }
    if (!ctx.write) return { data: (await editSheet(doc as SheetDoc, ctx, String)).data ?? dto(doc, ctx), revision: doc.revision }
    checkVersion(ctx, doc.revision)
    if (action === "portrait" && doc.available) await requireExposure((ctx.body as { assetId?: string } | null)?.assetId, ctx)
    if (ctx.preflight) return { data: null }
    const wasAvailable = doc.available
    let data: unknown, recordId: string | undefined, previous: string | null | undefined
    if (method === "DELETE" && !action) {
        if (doc.claimedBy) throw new DomainError(409, "Este personagem já foi escolhido. Libere a vaga antes de removê-lo do banco.", "PREGEN_CLAIMED")
        if (doc.review) throw inReview("Descarte-o pela revisão.")
        doc.active = false
        doc.portraitAsset = undefined
        await pregenDrafts().updateMany({ campaignId: ctx.id, pregenId: resource }, { $set: { status: "discarded", busy: false }, $unset: { claim: 1, until: 1 }, $inc: { revision: 1 } }, { session })
        data = { success: true }
    } else if (action === "available" && !row && method === "PATCH") {
        const { available } = availability.parse(ctx.body)
        if (available && doc.review) throw inReview("Aprove-o antes de mostrar aos jogadores.")
        if (available && !wasAvailable) await requireExposure(doc.portraitAsset, ctx)
        doc.available = available
    } else if (action === "brief" && !row) editBrief(doc as SheetDoc, ctx, true)
    else ({ data, recordId, previous } = await editSheet(doc as SheetDoc, ctx, (version) => portraitUrl(ctx.id, resource, version)))
    doc.revision++
    doc.updatedBy = ctx.userId
    const fields = changedFields(doc as SheetDoc)
    await doc.save({ session })
    return {
        data: data ?? dto(doc, ctx),
        effect: {
            id: resource,
            members: [],
            revision: doc.revision,
            previous,
            // Mexer em rascunho não diz aos jogadores que ele existe.
            pregens: wasAvailable || doc.available ? "all" : "owner",
            before: { available: wasAvailable, active: true },
            after: { available: doc.available, active: doc.active, fields, recordId },
        },
    }
}

/** Guarda a cópia do jogador e solta a vaga. Vale para devolver, trocar, liberar, sair e ser removido. */
export async function shelve(doc: Character, userId: string, session: ClientSession) {
    doc.active = false
    doc.portraitAsset = undefined
    doc.updatedBy = userId
    await freeSlot(doc, session)
}
export async function freeSlot(doc: Pick<Character, "campaignId" | "memberId" | "pregenId">, session: ClientSession) {
    await Pregens.updateOne(
        { _id: doc.pregenId, campaignId: doc.campaignId, claimedBy: doc.memberId },
        { $unset: { claimedBy: 1, characterId: 1, claimedAt: 1 } },
        { session },
    )
}

/** Quem deixa a campanha devolve o personagem preparado: a cópia fica guardada para ele, e a vaga volta ao grupo. */
export async function releaseMember(campaignId: string, memberId: string, userId: string, session: ClientSession) {
    const doc = await Characters.findOne({ campaignId, memberId, active: true, pregenId: { $type: "string" } }).session(session)
    if (!doc) return
    await shelve(doc, userId, session)
    doc.revision++
    await doc.save({ session })
    const id = String(doc._id)
    await (await import("./combat")).detach(campaignId, `character:${id}`, userId, session)
    return id
}

const swapDenied = () => new DomainError(403, "Só o mestre pode trocar ou devolver um personagem preparado nesta campanha.", "OPTION_DISABLED")
export function requireSwap(ctx: Context) {
    if (!ctx.owner && !ctx.options.swap) throw swapDenied()
}

/** O preparado que este pedido pode ocupar, com o personagem que ele devolve na troca. A gravação fica em `claimSlot`. */
export async function claimable(ctx: Context, pregenId: string, replaces?: string) {
    const { id: campaignId, memberId, session } = ctx
    const pregen = await Pregens.findOne({ _id: pregenId, campaignId, active: true, available: true }).session(session).lean()
    if (!pregen) throw new DomainError(409, "Este personagem não está mais disponível. Escolha outro personagem.", "PREGEN_UNAVAILABLE")
    if (pregen.claimedBy && pregen.claimedBy !== memberId)
        throw new DomainError(409, `${pregen.sheet.name || "Este personagem"} acabou de ser escolhido. Escolha outro personagem.`, "PREGEN_TAKEN")
    const held = await Pregens.findOne({ campaignId, claimedBy: memberId, _id: { $ne: pregenId } }).session(session).lean()
    if (!held) {
        // A troca confirmada na tela já não existe: virar escolha simples seria decidir pela pessoa.
        if (replaces) throw new DomainError(409, "O personagem que você ia trocar já não está com você. Confira a lista e escolha de novo.", "PREGEN_CHANGED")
        return { pregen, current: null }
    }
    requireSwap(ctx)
    if (replaces !== held.characterId)
        throw new DomainError(409, `Você já está com ${held.sheet.name || "um personagem preparado"}. Confira a lista e use Trocar.`, "PREGEN_HELD")
    return { pregen, current: await Characters.findOne({ _id: replaces, campaignId, memberId, active: true }).session(session) }
}
export const pregenRows = (pregen: object) => pregen as SheetRows

/** Só ocupa a vaga livre, na mesma transação que cria a ficha. Não mexe na versão: o mestre pode estar editando o modelo. */
export async function claimSlot(ctx: Context, pregenId: string, characterId: string) {
    const { modifiedCount } = await Pregens.updateOne(
        { _id: pregenId, campaignId: ctx.id, active: true, available: true, claimedBy: { $exists: false } },
        { $set: { claimedBy: ctx.memberId, characterId, claimedAt: new Date() } },
        { session: ctx.session },
    )
    if (!modifiedCount) throw new DomainError(409, "Este personagem acabou de ser escolhido. Escolha outro personagem.", "PREGEN_TAKEN")
}
