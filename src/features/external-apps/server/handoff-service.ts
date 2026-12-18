import mongoose from "mongoose"
import AuditLog from "@/core/database/audit-log"
import { PusherService } from "@/core/realtime/pusher-service"
import { DomainError } from "@/lib/api/route"
import { dbConnect, recordAudit } from "@/lib/db"
import { loggerFor } from "@/lib/logger"
import { User } from "@/features/users/models/user"
import { APP_SECRET_PREFIX, EXTERNAL_APP_AUTH_COMPLETED_EVENT, EXTERNAL_APP_AUTH_READY_EVENT, EXTERNAL_APP_TEXTS, externalAppAuthChannel } from "../constants"
import { ExternalAppModel, type IExternalApp } from "../models/external-app"
import { ExternalAppHandoffUseModel } from "../models/handoff-use"
import { findActiveExternalApp } from "./apps-service"
import { hashAppSecret } from "./credentials"
import { createExternalAppHandoffToken, newHandoffJti, verifyExternalAppHandoffToken } from "./handoff-token"
import { recordAuditStrict } from "./strict-audit"

/**
 * Handoff do login de apps externos (DND-82): a página `/conectar` publica o token no canal do app depois da
 * confirmação, e o servidor do app troca o token pela identidade mínima do usuário. O token, a credencial e o
 * corpo das trocas nunca vão para log, auditoria ou evento. SOMENTE servidor.
 */

export interface ExternalAppIdentity {
    userId: string
    name: string
    email: string
    image: string | null
}

export type ExchangeErrorCode = "INVALID_CREDENTIAL" | "APP_INACTIVE" | "INVALID_TOKEN" | "WRONG_APP" | "TOKEN_ALREADY_USED" | "USER_INACTIVE"

const EXCHANGE_ERRORS: Record<ExchangeErrorCode, { status: number; message: string }> = {
    INVALID_CREDENTIAL: { status: 401, message: "Credencial do app inválida." },
    APP_INACTIVE: { status: 403, message: "Este app está desativado no Dungeons & Dicas." },
    INVALID_TOKEN: { status: 400, message: "Token de conexão inválido ou expirado. Peça para a pessoa conectar a conta de novo." },
    WRONG_APP: { status: 403, message: "Este token de conexão foi emitido para outro app." },
    TOKEN_ALREADY_USED: { status: 409, message: "Este token de conexão já foi usado. Peça para a pessoa conectar a conta de novo." },
    USER_INACTIVE: { status: 403, message: "A conta deste usuário não está ativa no Dungeons & Dicas." },
}

function exchangeError(code: ExchangeErrorCode): DomainError {
    const { status, message } = EXCHANGE_ERRORS[code]
    return new DomainError(status, message, code)
}

const log = () => loggerFor({ module: "external-apps" })

/** Quem autorizou: a identidade efetiva e, em "Visualizar como", o administrador real e o marcador da simulação. */
export interface HandoffAuthorizer {
    userId: string
    realUserId?: string
    simulation?: unknown
}

const AUDIT_ENTITY = "AppExterno"

/**
 * Publica o token no canal do app, depois da confirmação na página de conexão. A autorização é auditada antes
 * (estrita: sem registro, nada é publicado), na requisição que conhece o ator real, com o `jti` (`conexao`) que
 * liga este registro ao `LOGIN` da troca. Nunca com o token.
 */
export async function publishExternalAppHandoff(input: { authorizer: HandoffAuthorizer; clientId: string; channelId: string; nonce: string }): Promise<{ appName: string }> {
    const app = await findActiveExternalApp(input.clientId)
    if (!app) throw new DomainError(404, EXTERNAL_APP_TEXTS.unauthorizedDescription, "APP_NOT_AUTHORIZED")

    const { userId, realUserId } = input.authorizer
    const simulated = Boolean(input.authorizer.simulation) || (Boolean(realUserId) && realUserId !== userId)
    const jti = newHandoffJti()
    try {
        await recordAuditStrict({
            userId,
            entidade: AUDIT_ENTITY,
            entidadeId: String(app._id),
            acao: "APROVAR",
            depois: { app: app.clientId, conexao: jti },
            simulation: simulated ? { realActorId: realUserId ?? userId, effectiveUserId: userId, marker: input.authorizer.simulation ?? null } : null,
        })
    } catch (error) {
        log().error({ err: error, clientId: app.clientId }, "Falha ao auditar a autorização de app externo")
        throw new DomainError(503, "Não foi possível registrar a autorização. Tente de novo.", "AUDIT_UNAVAILABLE")
    }

    const handoffToken = createExternalAppHandoffToken({ userId, appId: String(app._id), channelId: input.channelId, nonce: input.nonce, jti })
    await PusherService.getInstance().trigger(externalAppAuthChannel(input.channelId), EXTERNAL_APP_AUTH_READY_EVENT, { handoffToken, nonce: input.nonce })
    log().info({ clientId: app.clientId, channelId: input.channelId }, "Handoff de app externo publicado")
    return { appName: app.name }
}

/** Administrador real que autorizou a conexão em simulação (registro `APROVAR` com o mesmo `jti`), se houver. */
async function authorizerOf(jti: string): Promise<{ autorizadoPor?: string }> {
    try {
        const approval = await AuditLog.findOne({ action: "APROVAR", collectionName: AUDIT_ENTITY, "details.depois.conexao": jti }).select("details.realActorId").lean<{ details?: { realActorId?: string } }>()
        return approval?.details?.realActorId ? { autorizadoPor: approval.details.realActorId } : {}
    } catch {
        return {}
    }
}

function bearerOf(authorization: string | null | undefined): string | null {
    const match = authorization?.match(/^Bearer\s+(\S+)$/i)
    const token = match?.[1]
    return token?.startsWith(APP_SECRET_PREFIX) ? token : null
}

function isDuplicateKey(error: unknown): boolean {
    return typeof error === "object" && error !== null && (error as { code?: number }).code === 11000
}

type AppForExchange = Pick<IExternalApp, "_id" | "clientId" | "active">

/**
 * Troca servidor a servidor. Ordem: credencial → app ativo → assinatura e validade → app de destino → uso único →
 * usuário ativo. O `jti` é consumido antes da checagem do usuário: um token de usuário inativo também não volta.
 */
export async function exchangeExternalAppHandoff(input: { authorization: string | null | undefined; handoffToken: string }): Promise<ExternalAppIdentity> {
    const secret = bearerOf(input.authorization)
    if (!secret) throw exchangeError("INVALID_CREDENTIAL")

    await dbConnect()
    const app = await ExternalAppModel.findOne({ secretHash: hashAppSecret(secret) }).select("_id clientId active").lean<AppForExchange>()
    if (!app) throw exchangeError("INVALID_CREDENTIAL")
    if (!app.active) throw exchangeError("APP_INACTIVE")

    const claims = verifyExternalAppHandoffToken(input.handoffToken)
    if (!claims) throw exchangeError("INVALID_TOKEN")
    if (claims.appId !== String(app._id)) throw exchangeError("WRONG_APP")

    try {
        await ExternalAppHandoffUseModel.create({ _id: claims.jti, appId: claims.appId, usedAt: new Date(), expiresAt: claims.expiresAt })
    } catch (error) {
        if (isDuplicateKey(error)) throw exchangeError("TOKEN_ALREADY_USED")
        throw error
    }

    const user = mongoose.isValidObjectId(claims.userId)
        ? await User.findById(claims.userId).select("_id name username email avatarUrl status deleted").lean<{ _id: unknown; name?: string; username: string; email: string; avatarUrl?: string; status: string; deleted?: boolean }>()
        : null
    if (!user || user.status !== "active" || user.deleted) throw exchangeError("USER_INACTIVE")

    const identity: ExternalAppIdentity = {
        userId: String(user._id),
        name: user.name?.trim() || user.username,
        email: user.email,
        image: user.avatarUrl || null,
    }

    await ExternalAppModel.updateOne({ _id: app._id }, { $set: { lastUsedAt: new Date() } })
    await recordAudit({ userId: identity.userId, entidade: AUDIT_ENTITY, entidadeId: String(app._id), acao: "LOGIN", depois: { app: app.clientId, conexao: claims.jti, ...(await authorizerOf(claims.jti)) } })
    try {
        await PusherService.getInstance().trigger(externalAppAuthChannel(claims.channelId), EXTERNAL_APP_AUTH_COMPLETED_EVENT, { nonce: claims.nonce, ok: true })
    } catch (error) {
        log().warn({ err: error, clientId: app.clientId }, "Falha ao confirmar a conexão do app externo no canal")
    }
    log().info({ clientId: app.clientId }, "Conta conectada a app externo")
    return identity
}
