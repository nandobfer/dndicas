import mongoose from "mongoose"
import { dbConnect, recordAudit } from "@/lib/db"
import { DomainError } from "@/lib/api/route"
import { EXTERNAL_APP_TEXTS } from "../constants"
import { ExternalAppModel, type IExternalApp } from "../models/external-app"
import type { CreateExternalAppInput, UpdateExternalAppInput } from "../schemas"
import { loggerFor } from "@/lib/logger"
import { generateAppSecret, hashAppSecret, isAppVaultConfigured, openAppSecret, sealAppSecret, secretDisplay } from "./credentials"
import { recordAuditStrict } from "./strict-audit"

/**
 * Cadastro dos apps externos (DND-82), usado pelo editor da integração "Apps externos". A credencial é gravada em
 * hash (autenticação) e cifrada (revelação). Nenhuma auditoria, log ou resposta de listagem leva o segredo, o hash
 * ou a caixa cifrada. SOMENTE servidor.
 */

const AUDIT_ENTITY = "AppExterno"

export interface ExternalAppDto {
    id: string
    clientId: string
    name: string
    allowedOrigins: string[]
    active: boolean
    secretPrefix: string
    secretSuffix: string
    secretCreatedAt: string
    lastUsedAt: string | null
    createdAt: string
    updatedAt: string
    version: number
}

/** Resposta das ações que devolvem a credencial (criar, regenerar, revelar). */
export interface ExternalAppWithSecret {
    app: ExternalAppDto
    secret: string
}

export interface PublicExternalApp {
    clientId: string
    name: string
}

type AppDoc = Omit<IExternalApp, "secretHash" | "secretEncrypted">

const iso = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString() : null)

export function toExternalAppDto(doc: AppDoc): ExternalAppDto {
    return {
        id: String(doc._id),
        clientId: doc.clientId,
        name: doc.name,
        allowedOrigins: [...(doc.allowedOrigins ?? [])],
        active: doc.active,
        secretPrefix: doc.secretPrefix,
        secretSuffix: doc.secretSuffix,
        secretCreatedAt: iso(doc.secretCreatedAt) ?? new Date(0).toISOString(),
        lastUsedAt: iso(doc.lastUsedAt),
        createdAt: iso(doc.createdAt) ?? new Date(0).toISOString(),
        updatedAt: iso(doc.updatedAt) ?? new Date(0).toISOString(),
        version: doc.version,
    }
}

/** Campos auditáveis de um app (nunca a credencial). */
function auditView(app: ExternalAppDto) {
    return { clientId: app.clientId, nome: app.name, origens: app.allowedOrigins, ativo: app.active }
}

function assertVault() {
    if (!isAppVaultConfigured()) throw new DomainError(409, EXTERNAL_APP_TEXTS.vaultMissing, "VAULT_NOT_CONFIGURED")
}

function assertObjectId(id: string) {
    if (!mongoose.isValidObjectId(id)) throw new DomainError(404, "App externo não encontrado", "NOT_FOUND")
}

function isDuplicateKey(error: unknown): boolean {
    return typeof error === "object" && error !== null && (error as { code?: number }).code === 11000
}

function newCredential() {
    const secret = generateAppSecret()
    const { prefix, suffix } = secretDisplay(secret)
    return { secret, fields: { secretHash: hashAppSecret(secret), secretEncrypted: sealAppSecret(secret), secretPrefix: prefix, secretSuffix: suffix, secretCreatedAt: new Date() } }
}

export async function listExternalApps(): Promise<ExternalAppDto[]> {
    await dbConnect()
    const docs = await ExternalAppModel.find({}).sort({ name: 1 }).lean<AppDoc[]>()
    return docs.map(toExternalAppDto)
}

export async function countActiveExternalApps(): Promise<number> {
    await dbConnect()
    return ExternalAppModel.countDocuments({ active: true })
}

export async function createExternalApp(input: CreateExternalAppInput, actorId: string): Promise<ExternalAppWithSecret> {
    assertVault()
    await dbConnect()
    const { secret, fields } = newCredential()
    let created
    try {
        created = await ExternalAppModel.create({ clientId: input.clientId, name: input.name, allowedOrigins: input.allowedOrigins, active: true, createdBy: actorId, version: 1, ...fields })
    } catch (error) {
        if (isDuplicateKey(error)) throw new DomainError(409, `Já existe um app com o identificador "${input.clientId}".`, "CLIENT_ID_TAKEN")
        throw error
    }
    const app = toExternalAppDto(created.toObject())
    await recordAudit({ userId: actorId, entidade: AUDIT_ENTITY, entidadeId: app.id, acao: "CRIAR", depois: { ...auditView(app), sufixo: app.secretSuffix } })
    return { app, secret }
}

async function loadOrFail(id: string): Promise<AppDoc> {
    assertObjectId(id)
    const doc = await ExternalAppModel.findById(id).lean<AppDoc>()
    if (!doc) throw new DomainError(404, "App externo não encontrado", "NOT_FOUND")
    return doc
}

export async function updateExternalApp(id: string, input: UpdateExternalAppInput, actorId: string): Promise<ExternalAppDto> {
    await dbConnect()
    const before = toExternalAppDto(await loadOrFail(id))
    const $set: Partial<Pick<IExternalApp, "name" | "allowedOrigins" | "active">> = {}
    if (input.name !== undefined) $set.name = input.name
    if (input.allowedOrigins !== undefined) $set.allowedOrigins = input.allowedOrigins
    if (input.active !== undefined) $set.active = input.active
    const updated = await ExternalAppModel.findOneAndUpdate({ _id: id, version: input.version }, { $set, $inc: { version: 1 } }, { returnDocument: "after" }).lean<AppDoc>()
    if (!updated) throw new DomainError(409, "Este app foi alterado por outra pessoa. Recarregue e tente de novo.", "VERSION_CONFLICT")
    const after = toExternalAppDto(updated)
    await recordAudit({ userId: actorId, entidade: AUDIT_ENTITY, entidadeId: after.id, acao: "ATUALIZAR", antes: auditView(before), depois: auditView(after) })
    return after
}

/** Nova credencial: o hash e a caixa antigos são substituídos, e a credencial anterior deixa de valer. */
export async function regenerateExternalAppSecret(id: string, actorId: string): Promise<ExternalAppWithSecret> {
    assertVault()
    await dbConnect()
    await loadOrFail(id)
    const { secret, fields } = newCredential()
    const updated = await ExternalAppModel.findOneAndUpdate({ _id: id }, { $set: fields, $inc: { version: 1 } }, { returnDocument: "after" }).lean<AppDoc>()
    if (!updated) throw new DomainError(404, "App externo não encontrado", "NOT_FOUND")
    const app = toExternalAppDto(updated)
    await recordAudit({ userId: actorId, entidade: AUDIT_ENTITY, entidadeId: app.id, acao: "ATUALIZAR", depois: { clientId: app.clientId, credencialRegenerada: true, sufixo: app.secretSuffix } })
    return { app, secret }
}

/**
 * Revela a credencial guardada (exige permissão de edição na rota). A auditoria `REVELAR_SEGREDO` é estrita e
 * vem antes da entrega: se não puder ser gravada, a credencial não sai.
 */
export async function revealExternalAppSecret(id: string, actor: { id: string; realUserId?: string }): Promise<ExternalAppWithSecret> {
    await dbConnect()
    assertObjectId(id)
    const doc = await ExternalAppModel.findById(id).select("+secretEncrypted").lean<IExternalApp>()
    if (!doc) throw new DomainError(404, "App externo não encontrado", "NOT_FOUND")
    const secret = openAppSecret(doc.secretEncrypted)
    if (!secret) throw new DomainError(409, EXTERNAL_APP_TEXTS.revealUnavailable, "SECRET_UNAVAILABLE")
    const { secretEncrypted: _box, secretHash: _hash, ...rest } = doc
    const app = toExternalAppDto(rest)
    try {
        await recordAuditStrict({
            userId: actor.id,
            entidade: AUDIT_ENTITY,
            entidadeId: app.id,
            acao: "REVELAR_SEGREDO",
            depois: { clientId: app.clientId, sufixo: app.secretSuffix },
            simulation: actor.realUserId && actor.realUserId !== actor.id ? { realActorId: actor.realUserId, effectiveUserId: actor.id, marker: null } : null,
        })
    } catch (error) {
        loggerFor({ module: "external-apps", userId: actor.id }).error({ err: error, clientId: app.clientId }, "Falha ao auditar a revelação da credencial")
        throw new DomainError(503, "Não foi possível registrar a revelação na auditoria, então a credencial não foi exibida. Tente de novo.", "AUDIT_UNAVAILABLE")
    }
    return { app, secret }
}

/** App ativo pelo identificador público, ou `null` (inexistente e inativo dão a mesma resposta). */
export async function findActiveExternalApp(clientId: string): Promise<AppDoc | null> {
    await dbConnect()
    return ExternalAppModel.findOne({ clientId, active: true }).lean<AppDoc>()
}

export async function getPublicExternalApp(clientId: string): Promise<PublicExternalApp | null> {
    const app = await findActiveExternalApp(clientId)
    return app ? { clientId: app.clientId, name: app.name } : null
}

export function isOriginAllowed(app: Pick<IExternalApp, "allowedOrigins">, origin: string | null | undefined): boolean {
    if (!origin) return false
    return (app.allowedOrigins ?? []).includes(origin)
}
