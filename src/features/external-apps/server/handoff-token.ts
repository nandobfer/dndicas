import crypto from "node:crypto"

/**
 * Token de handoff dos apps externos (DND-82): a mesma assinatura (HMAC-SHA256 do `AUTH_SECRET`) e a mesma
 * validade (5 min) do token do Owlbear, com o app de destino (`aud`) e um id único (`jti`) para o uso único.
 * O `purpose` é próprio: o verificador do Owlbear não aceita este token, nem este aceita o do Owlbear.
 * SOMENTE servidor.
 */

export const EXTERNAL_APP_HANDOFF_TOKEN_TTL_SECONDS = 60 * 5
const EXTERNAL_APP_HANDOFF_TOKEN_PURPOSE = "external-app-auth-handoff"

interface ExternalAppHandoffPayload {
    purpose: typeof EXTERNAL_APP_HANDOFF_TOKEN_PURPOSE
    sub: string
    aud: string
    jti: string
    channelId: string
    nonce: string
    iat: number
    exp: number
}

export interface ExternalAppHandoffClaims {
    userId: string
    appId: string
    jti: string
    channelId: string
    nonce: string
    expiresAt: Date
}

function getHandoffSecret() {
    const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET
    if (!secret) throw new Error("AUTH_SECRET não configurado para o login de apps externos")
    return secret
}

function signTokenPayload(encodedPayload: string) {
    return crypto.createHmac("sha256", getHandoffSecret()).update(encodedPayload).digest("base64url")
}

function safeEqual(left: string, right: string) {
    const leftBuffer = Buffer.from(left)
    const rightBuffer = Buffer.from(right)
    return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer)
}

const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0

/** Novo `jti` aleatório (128 bits). */
export function newHandoffJti(): string {
    return crypto.randomBytes(16).toString("base64url")
}

export function createExternalAppHandoffToken(input: { userId: string; appId: string; channelId: string; nonce: string; jti?: string }): string {
    const now = Math.floor(Date.now() / 1000)
    const payload: ExternalAppHandoffPayload = {
        purpose: EXTERNAL_APP_HANDOFF_TOKEN_PURPOSE,
        sub: input.userId,
        aud: input.appId,
        jti: input.jti ?? newHandoffJti(),
        channelId: input.channelId,
        nonce: input.nonce,
        iat: now,
        exp: now + EXTERNAL_APP_HANDOFF_TOKEN_TTL_SECONDS,
    }
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url")
    return `${encodedPayload}.${signTokenPayload(encodedPayload)}`
}

/** Claims do token válido (assinatura, propósito e validade), ou `null`. */
export function verifyExternalAppHandoffToken(token: string | null | undefined): ExternalAppHandoffClaims | null {
    if (!token) return null

    const [encodedPayload, signature, extra] = token.split(".")
    if (!encodedPayload || !signature || extra !== undefined) return null
    if (!safeEqual(signature, signTokenPayload(encodedPayload))) return null

    try {
        const payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8")) as Partial<ExternalAppHandoffPayload>
        const now = Math.floor(Date.now() / 1000)
        if (payload.purpose !== EXTERNAL_APP_HANDOFF_TOKEN_PURPOSE) return null
        if (!isText(payload.sub) || !isText(payload.aud) || !isText(payload.jti) || !isText(payload.channelId) || !isText(payload.nonce)) return null
        if (typeof payload.exp !== "number" || payload.exp <= now) return null
        return { userId: payload.sub, appId: payload.aud, jti: payload.jti, channelId: payload.channelId, nonce: payload.nonce, expiresAt: new Date(payload.exp * 1000) }
    } catch {
        return null
    }
}
