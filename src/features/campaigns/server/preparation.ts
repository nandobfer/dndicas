import mongoose, { type ClientSession } from "mongoose"
import { randomUUID } from "node:crypto"
import { z } from "zod"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { dbConnect, recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { publishToChannels } from "@/lib/pusher/channels"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { getFileObject } from "@/lib/storage/s3"
import { isPrivateUploadKey, publicProxyContentType } from "@/lib/storage/public-proxy"
import { CAMPAIGNS_PLAY_PERMISSION, CAMPAIGN_EVENTS } from "../constants"
import { MemberModel } from "../models"
import { missing, requireActiveCampaign, requireCampaignMember } from "./access"
import { cleanup, uploadCampaignImage } from "./covers"
import { copyPortrait } from "./npc-create"
import type { EntryChange } from "./journal/publication"
import { LevelUpError } from "@/features/character-sheets/level-up/level-up-context"
import { requirePlayable } from "./adventures/playable"
import { campaignFailure, countCampaign, countReadinessEnded, measureCampaign } from "./telemetry"
import { notifyReadiness } from "./realtime"
import { characterOptionsOf, type CharacterOptions } from "../character-options"

type Kind = "characters" | "npcs" | "pregens"
const ENTITIES = { characters: "PersonagemCampanha", npcs: "NpcCampanha", pregens: "PersonagemPreparado" } as const
/** O banco mudou. O aviso não diz o quê: cada pessoa relê o que pode ver. */
export async function notifyPregens(id: string, ownerId: string, audience: "all" | "owner") {
    try {
        const users = audience === "all" ? await MemberModel.distinct("userId", { campaignId: id, status: "joined" }) : [ownerId]
        await publishToChannels(users.map(campaignsUserChannel), CAMPAIGN_EVENTS.pregens, { campaignId: id })
    } catch (err) {
        logger.warn({ err, campaignId: id }, "Falha ao notificar o banco de personagens")
    }
}
export async function notifySheet(id: string, ownerId: string, event: Exclude<Kind, "pregens"> | "control", members: Effect["members"]) {
    try {
        const users = await MemberModel.distinct("userId", { campaignId: id, status: "joined", _id: { $in: members.filter(Boolean) } })
        await publishToChannels([...new Set([ownerId, ...users])].map(campaignsUserChannel), CAMPAIGN_EVENTS[event], { campaignId: id })
    } catch (err) {
        logger.warn({ err, campaignId: id }, "Falha ao notificar alterações no lobby")
    }
}
export const objectId = z.string().regex(/^[a-f\d]{24}$/)
export const operation = z.string().uuid()
export const forbidden = () => new DomainError(403, "Sem permissão para esta ação.")
export const conflict = () => new DomainError(409, "A ficha mudou. Guarde seu rascunho e reabra a ficha antes de continuar.")
/** O preparado nunca fica com a imagem da ficha original: ou ganha um arquivo próprio, ou não é criado. */
export const portraitLost = () =>
    new DomainError(502, "Não foi possível copiar o retrato desta ficha. Tente de novo. Se continuar, troque ou remova a imagem da ficha original, em Minhas Fichas.", "PORTRAIT_UNAVAILABLE")
export const invalid = () => new DomainError(400, "Dados inválidos. Confira os campos.")
export interface Context {
    preflight: boolean
    originalKey?: string
    id: string
    userId: string
    owner: boolean
    memberId: string
    editable: boolean
    options: CharacterOptions
    /** O pedido devolve um personagem preparado: conta também quando é recusado. */
    releasing: () => void
    /** O pedido já foi atendido e contado: a recusa da repetição não é outra tentativa. */
    repeating: () => void
    session: ClientSession
    req: Request
    body: unknown
    resource?: string
    action?: string
    row?: string
    write: boolean
    version: number
    portraitKey?: string
}
interface Effect {
    id: string
    revision: number
    members: (string | null | undefined)[]
    previous?: string | null
    before?: Record<string, unknown>
    after?: object
    event?: "control"
    /** Quem precisa reler o banco de personagens preparados. */
    pregens?: "all" | "owner"
    /** O pedido devolveu a vaga de um preparado. */
    released?: boolean
    /** A pessoa estava pronta com a ficha que saiu da mesa. */
    unready?: boolean
    /** Personagem que saiu da mesa para este entrar (troca). */
    left?: { id: string; revision: number; pregenId?: string | null }
}
export interface Result {
    preview?: boolean
    data: unknown
    revision?: number
    effect?: Effect
    key?: string | null
    sourceImage?: string | null
    /** Arquivo privado da própria campanha a copiar, no lugar de `sourceImage`. */
    sourceKey?: string | null
    /** Registros do mundo que mudaram junto com a ficha (vínculo, nome ou retrato): auditoria, retrato e avisos depois do commit. */
    records?: { changes: EntryChange[]; action: "vincular" | "acompanhar" }
}
export function sourceKey(url?: string | null, kind?: Kind) {
    if (kind === "npcs" && url && /^https?:\/\//i.test(url)) return url
    if (!url?.startsWith("/api/upload?")) return
    const key = new URL(url, "https://local.invalid").searchParams.get("key")
    if (!key || isPrivateUploadKey(key) || !/^[-\w./]+$/.test(key)) throw invalid()
    return key
}
export function checkVersion(ctx: Context, revision: number) {
    if (ctx.version !== revision) throw conflict()
}
export function preparationRoute(kind: Kind, run: (ctx: Context) => Promise<Result>) {
    return withRoute<{ id: string }>(async ({ req, params }) => {
        const { id: userId, realUserId } = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
        const path = (params as { path?: string[] }).path ?? []
        const [resource, action, row] = path
        if (path.length > 3 || (resource && !objectId.safeParse(resource).success) || (row && !objectId.safeParse(row).success)) throw missing()
        const write = req.method !== "GET",
            portrait = action === "portrait"
        const body = write && !portrait && req.method !== "DELETE" ? await req.json().catch(() => null) : null
        let portraitKey: string | undefined, originalKey: string | undefined, releasing = false, repeating = false
        const choice =
            portrait && req.method === "POST" && req.headers.get("content-type")?.includes("application/json")
                ? (await import("../media/schema")).selection.safeParse(await req.json().catch(() => null))
                : undefined
        if (choice && realUserId && realUserId !== userId) throw missing()
        if (choice && !choice.success) throw invalid()
        await dbConnect()
        async function execute(session: ClientSession, preflight = false) {
            const { campaign, member } = await requireCampaignMember(params.id, userId, session)
            const id = String(campaign._id)
            const owner = campaign.ownerId === userId && member.role === "owner"
            if (choice?.data) {
                if (kind !== "characters" && !owner) throw forbidden()
                await (
                    await import("./media/access")
                ).asset({ campaignId: id, owner, memberId: String(member._id) }, choice.data.assetId, session)
            }
            if (write) {
                requireActiveCampaign(campaign.status)
                // Uma aventura guarda e edita personagens preparados (DND-179); oferecê-los a jogadores é da campanha.
                if (kind === "characters" || (kind === "pregens" && action === "available")) requirePlayable(campaign)
                if (!preflight) {
                    campaign.revision++
                    await campaign.save({ session })
                }
            }
            const result = await run({
                id,
                userId,
                owner,
                memberId: String(member._id),
                editable: campaign.status === "active",
                options: characterOptionsOf(campaign.characterOptions),
                releasing: () => {
                    releasing = true
                },
                repeating: () => {
                    repeating = true
                },
                session,
                req,
                body: choice?.data ?? body,
                resource,
                action,
                row,
                write,
                version: Number(req.headers.get("If-Match")),
                portraitKey,
                preflight,
                originalKey,
            })
            const gone = kind === "pregens" ? undefined : !action && req.method === "DELETE" ? resource : result.effect?.left?.id
            if (result.effect && gone)
                await (await import("./combat")).detach(id, `${kind === "characters" ? "character" : "npc"}:${gone}`, userId, session)
            if (!preflight && result.effect && (action === "control" || gone))
                await (await import("./exploration")).exploreFloors(campaign, session)
            return { ...result, id, ownerId: campaign.ownerId, owner, memberId: String(member._id) }
        }
        async function prepare() {
            // Primeiro autoriza a origem. O storage fica fora dos retries e a transação final revalida o acesso.
            if (req.method === "POST" && (portrait || !resource)) {
                const check = await mongoose.connection.transaction((session) => execute(session, true))
                if (check.revision !== undefined || check.preview) return check
                originalKey = check.sourceKey ?? sourceKey(check.sourceImage, kind)
                if (portrait || originalKey) {
                    portraitKey = choice?.data
                        ? `campaigns/${check.id}/media/${choice.data.assetId}/variants/${randomUUID()}`
                        : `campaigns/${check.id}/${randomUUID()}`
                    if (choice?.data) await (await import("./media/files")).crop({ ...check, campaignId: check.id }, choice.data, portraitKey)
                    else if (originalKey)
                        await copyPortrait(originalKey, portraitKey).catch((err: unknown) => {
                            if (kind !== "pregens") throw err
                            logger.warn({ err, campaignId: check.id }, "Falha ao copiar o retrato de um personagem preparado")
                            throw portraitLost()
                        })
                    else await uploadCampaignImage(req, portraitKey)
                }
            }
            return mongoose.connection.transaction((session) => execute(session))
        }
        const attempt = () => prepare().catch(async (err) => {
            if (portraitKey) await cleanup(portraitKey)
            if (err instanceof LevelUpError) throw new DomainError(err.status, err.message)
            if (err instanceof z.ZodError || err instanceof mongoose.Error.ValidationError || err instanceof mongoose.Error.CastError)
                throw invalid()
            throw err
        })
        const signal = !write || kind === "pregens" || (action && action !== "control") ? null : kind === "npcs" ? "npc.save" : resource ? null : "sheet.link"
        // Sem `effect`, nada foi gravado: prévia de PV ou repetição do mesmo pedido.
        const result = await (signal ? measureCampaign(signal, attempt, { skip: (value) => !value.effect, ignore: async () => repeating }) : attempt()).catch((error: unknown) => {
            if (releasing) countCampaign("pregen.release", campaignFailure(error))
            throw error
        })
        if (result.effect?.released || result.effect?.left) countCampaign("pregen.release", "ok")
        if (result.effect?.unready) countReadinessEnded("character")
        if (portraitKey && !result.effect) await cleanup(portraitKey)
        if (portrait && !write) {
            if (!result.key) throw missing()
            const file = await getFileObject(result.key)
            try {
                if ((await mongoose.connection.transaction((s) => execute(s))).key !== result.key) throw missing()
            } catch (error) {
                await file.body?.cancel().catch(() => undefined)
                throw error
            }
            return new Response(file.body, {
                headers: {
                    "Cache-Control": "private, no-store",
                    "Content-Type": publicProxyContentType(file.contentType).contentType,
                    "X-Content-Type-Options": "nosniff",
                },
            })
        }
        const { effect, id } = result
        if (effect) {
            const { left } = effect
            if (kind !== "pregens" && (action === "control" || left || (req.method === "DELETE" && !action)))
                (await import("@/features/hocuspocus/server/lifecycle")).invalidateRooms(id, undefined, "administration")
            else if (kind !== "pregens") (await import("./combat-refresh")).refreshCombat(id)
            if (effect.previous) await cleanup(effect.previous)
            await recordAudit({
                userId,
                entidade: ENTITIES[kind],
                entidadeId: effect.id,
                acao: !resource && effect.revision === 1 ? "CRIAR" : "ATUALIZAR",
                antes: effect.before,
                depois: {
                    campaignId: id,
                    operation: `${req.method} ${action ?? (resource ? "ficha" : "criação")}`,
                    revision: effect.revision,
                    ...effect.after,
                },
            })
            if (left)
                await recordAudit({
                    userId,
                    entidade: ENTITIES.characters,
                    entidadeId: left.id,
                    acao: "ATUALIZAR",
                    antes: { active: true },
                    depois: { campaignId: id, operation: "troca", revision: left.revision, pregenId: left.pregenId, active: false, replacedBy: effect.id },
                })
            if (effect.pregens) await notifyPregens(id, result.ownerId, effect.pregens)
            if (result.records?.changes.length) await (await import("./world/links")).recordsChanged({ campaignId: id, ownerId: result.ownerId, userId }, result.records)
            if (kind !== "pregens") try {
                if (action === "control" || portrait || req.method === "DELETE" || (!resource && kind === "characters")) {
                    const { notifyLink } = await import("./token-realtime")
                    await notifyLink(id, kind, effect.id)
                    if (left) await notifyLink(id, kind, left.id)
                }
                await notifySheet(id, result.ownerId, effect.event ?? kind, effect.members)
                if (effect.unready) await notifyReadiness(id)
            } catch (err) {
                logger.warn({ err, campaignId: id }, "Falha ao notificar alterações no lobby")
            }
        }
        return ok(result.data, {
            headers: { "Cache-Control": "private, no-store", "X-Revision": String(effect?.revision ?? result.revision ?? 0) },
        })
    })
}
