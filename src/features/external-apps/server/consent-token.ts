import crypto from "node:crypto"

/**
 * Prova de consentimento da página `/conectar` (DND-82, CSRF): token HMAC do `AUTH_SECRET` ligado à sessão (usuário
 * efetivo e ator real), ao app e à tentativa de conexão (`channelId` + `nonce`), com validade curta. Só a própria
 * página consegue lê-lo (`GET /api/external-apps/consent`, sem CORS), e o `POST /api/external-apps/handoff` o exige.
 * SOMENTE servidor.
 */

export const EXTERNAL_APP_CONSENT_TTL_SECONDS = 60 * 10
const PURPOSE = "external-app-consent"

export interface ConsentBinding {
    userId: string
    realUserId: string
    clientId: string
    channelId: string
    nonce: string
}

function secret() {
    const value = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET
    if (!value) throw new Error("AUTH_SECRET não configurado para o login de apps externos")
    return value
}

const sign = (encoded: string) => crypto.createHmac("sha256", secret()).update(encoded).digest("base64url")

function safeEqual(left: string, right: string) {
    const a = Buffer.from(left)
    const b = Buffer.from(right)
    return a.length === b.length && crypto.timingSafeEqual(a, b)
}

export function createConsentToken(binding: ConsentBinding): string {
    const exp = Math.floor(Date.now() / 1000) + EXTERNAL_APP_CONSENT_TTL_SECONDS
    const encoded = Buffer.from(JSON.stringify({ purpose: PURPOSE, ...binding, exp })).toString("base64url")
    return `${encoded}.${sign(encoded)}`
}

/** `true` só se o token for válido, estiver no prazo e pertencer exatamente a esta sessão e a esta tentativa. */
export function verifyConsentToken(token: string | null | undefined, expected: ConsentBinding): boolean {
    if (!token) return false
    const [encoded, signature, extra] = token.split(".")
    if (!encoded || !signature || extra !== undefined) return false
    if (!safeEqual(signature, sign(encoded))) return false
    try {
        const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<ConsentBinding> & { purpose?: string; exp?: number }
        if (payload.purpose !== PURPOSE) return false
        if (typeof payload.exp !== "number" || payload.exp <= Math.floor(Date.now() / 1000)) return false
        return (
            payload.userId === expected.userId &&
            payload.realUserId === expected.realUserId &&
            payload.clientId === expected.clientId &&
            payload.channelId === expected.channelId &&
            payload.nonce === expected.nonce
        )
    } catch {
        return false
    }
}
