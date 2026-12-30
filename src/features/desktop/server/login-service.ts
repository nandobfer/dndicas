import { createHash, randomBytes, randomInt } from "node:crypto"
import mongoose from "mongoose"
import { currentSessionVersion, getGoogleOAuthCredentials } from "@/features/auth/auth-options"
import { recordAuditStrict } from "@/features/external-apps/server/strict-audit"
import { User } from "@/features/users/models/user"
import { DomainError } from "@/lib/api/route"
import { dbConnect, recordAudit } from "@/lib/db"
import { loggerFor } from "@/lib/logger"
import { LOGIN_LIFETIME_MS, REFERENCE_PATTERN, type LoginStatus, type StartedLogin } from "../login-contract"
import { DesktopLoginAttemptModel } from "../models/login-attempt"

/**
 * Login externo do Dndicas Desktop (DND-193): o aplicativo abre a tentativa, a pessoa autoriza no navegador e o
 * aplicativo troca a autorização pela sessão, uma vez. A prova nunca vai para log, auditoria ou URL. SOMENTE servidor.
 */

const AUDIT_ENTITY = "LoginDesktop"
/** Sem letras e números que se confundem na leitura. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

const log = () => loggerFor({ module: "desktop-auth" })
const digest = (proof: string) => createHash("sha256").update(proof).digest("base64url")
const gone = () => new DomainError(409, "Este pedido de login não vale mais. Volte ao Dndicas Desktop e comece de novo.", "LOGIN_ATTEMPT_GONE")
const live = () => ({ expiresAt: { $gt: new Date() } })

function newCode() {
    const letters = Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("")
    return `${letters.slice(0, 3)}-${letters.slice(3)}`
}

async function requireGoogle() {
    if (!(await getGoogleOAuthCredentials())) throw new DomainError(503, "A entrada com Google está desligada no momento.", "GOOGLE_UNAVAILABLE")
}

export async function startLogin(challenge: string): Promise<StartedLogin> {
    await requireGoogle()
    await dbConnect()
    const createdAt = new Date()
    const attempt = { _id: randomBytes(24).toString("base64url"), challenge, code: newCode(), createdAt, expiresAt: new Date(createdAt.getTime() + LOGIN_LIFETIME_MS) }
    await DesktopLoginAttemptModel.create({ ...attempt, status: "pending" })
    return { reference: attempt._id, code: attempt.code, expiresAt: attempt.expiresAt.toISOString() }
}

/** O que a página do navegador pode mostrar de uma tentativa aberta. */
export async function pendingLogin(reference: unknown): Promise<{ reference: string; code: string } | null> {
    if (typeof reference !== "string" || !REFERENCE_PATTERN.test(reference)) return null
    await dbConnect()
    const attempt = await DesktopLoginAttemptModel.findOne({ _id: reference, status: "pending", ...live() }).lean()
    return attempt && { reference, code: attempt.code }
}

/** Vincula a tentativa à conta confirmada no navegador. A autorização é auditada antes: sem registro, nada é liberado. */
export async function approveLogin(reference: string, userId: string): Promise<void> {
    if (!(await pendingLogin(reference))) throw gone()
    const sessionVersion = await currentSessionVersion(userId)
    try {
        await recordAuditStrict({ userId, entidade: AUDIT_ENTITY, entidadeId: reference, acao: "APROVAR", depois: { metodo: "google" } })
    } catch (error) {
        log().error({ err: error }, "Falha ao auditar a autorização de login do desktop")
        throw new DomainError(503, "Não foi possível registrar a autorização. Tente de novo.", "AUDIT_UNAVAILABLE")
    }
    const approved = await DesktopLoginAttemptModel.updateOne({ _id: reference, status: "pending", ...live() }, { $set: { status: "approved", userId, sessionVersion } })
    if (!approved.modifiedCount) throw gone()
}

export async function denyLogin(reference: string, userId: string): Promise<void> {
    await dbConnect()
    const denied = await DesktopLoginAttemptModel.updateOne({ _id: reference, status: "pending", ...live() }, { $set: { status: "denied" } })
    if (denied.modifiedCount) await recordAudit({ userId, entidade: AUDIT_ENTITY, entidadeId: reference, acao: "ABORTAR", depois: { motivo: "recusado" } })
}

/** Estado para quem tem a prova. Referência desconhecida e prova errada respondem igual. */
export async function loginStatus(reference: string, proof: string): Promise<LoginStatus> {
    await dbConnect()
    const attempt = await DesktopLoginAttemptModel.findOne({ _id: reference, challenge: digest(proof) }).lean()
    if (!attempt || attempt.expiresAt.getTime() <= Date.now()) return "expired"
    return attempt.status
}

export async function cancelLogin(reference: string, proof: string): Promise<void> {
    await dbConnect()
    await DesktopLoginAttemptModel.updateOne({ _id: reference, challenge: digest(proof), status: { $in: ["pending", "approved"] } }, { $set: { status: "cancelled" } })
}

/**
 * Troca final, chamada pelo Auth.js. A autorização é consumida antes de conferir a conta: a de uma conta bloqueada
 * também não volta a valer. `null` em qualquer recusa, sem dizer o motivo a quem chamou.
 */
export async function exchangeLogin(reference: string, proof: string) {
    if (!(await getGoogleOAuthCredentials())) return null
    await dbConnect()
    const attempt = await DesktopLoginAttemptModel.findOneAndUpdate(
        { _id: reference, challenge: digest(proof), status: "approved", ...live() },
        { $set: { status: "consumed" } },
    ).lean()
    if (!attempt?.userId || !mongoose.isObjectIdOrHexString(attempt.userId)) return null
    const user = await User.findOne({ _id: attempt.userId, status: "active", deleted: { $ne: true } }).lean()
    if (!user || (user.sessionVersion ?? 0) !== (attempt.sessionVersion ?? 0)) {
        log().warn({ reason: user ? "session-version" : "inactive" }, "Troca de login do desktop recusada")
        return null
    }
    const id = String(user._id)
    await recordAudit({ userId: id, entidade: AUDIT_ENTITY, entidadeId: reference, acao: "LOGIN", depois: { metodo: "google" } })
    return { id, email: user.email, name: user.name || user.username, image: user.avatarUrl, username: user.username, status: user.status }
}
