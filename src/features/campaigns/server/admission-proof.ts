import { createHmac, timingSafeEqual } from "node:crypto"

/**
 * Prova de que a sala da mesa admitiu esta pessoa (DND-108) — SOMENTE servidor. Serve só à medição: continua verificável depois de a
 * pessoa perder o acesso e não abre nada. `usuário.validade.assinatura`, HMAC-SHA256 com o `AUTH_SECRET`; a campanha entra só na assinatura.
 */

/** A sala renova a prova a cada entrada ou saída de alguém. */
const TTL_MS = 24 * 60 * 60_000

function sign(campaignId: string, payload: string) {
    const secret = process.env.AUTH_SECRET?.trim() || process.env.NEXTAUTH_SECRET?.trim()
    return secret ? createHmac("sha256", secret).update(`campaign-table:${campaignId.toLowerCase()}:${payload}`).digest("base64url") : undefined
}

export function admissionProof(campaignId: string, userId: string, now = Date.now()): string | undefined {
    const payload = `${userId}.${now + TTL_MS}`,
        signature = sign(campaignId, payload)
    return signature && `${payload}.${signature}`
}

/** Quem a sala desta campanha admitiu, ou `undefined` sem uma prova válida. */
export function admittedUser(campaignId: string, proof: string | null, now = Date.now()): string | undefined {
    const [userId, until, signature, rest] = proof?.split(".") ?? []
    if (!userId || !until || !signature || rest !== undefined || !(Number(until) > now)) return
    const expected = Buffer.from(sign(campaignId, `${userId}.${until}`) ?? ""),
        received = Buffer.from(signature)
    if (expected.length === received.length && timingSafeEqual(expected, received)) return userId
}
