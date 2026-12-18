import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createExternalAppHandoffToken, verifyExternalAppHandoffToken } from "@/features/external-apps/server/handoff-token"
import { createOwlbearAuthHandoffToken, verifyOwlbearAuthHandoffToken } from "@/features/owlbear/server/auth-handoff-token"
import { generateAppSecret, hashAppSecret, openAppSecret, sealAppSecret, secretDisplay } from "@/features/external-apps/server/credentials"

const INPUT = { userId: "665f1c2a9b1e8a0012345678", appId: "665f1c2a9b1e8a00aaaaaaaa", channelId: "c".repeat(22), nonce: "n".repeat(16) }

describe("token de handoff dos apps externos (DND-82)", () => {
    beforeEach(() => {
        vi.stubEnv("AUTH_SECRET", "segredo-de-teste")
    })
    afterEach(() => {
        vi.useRealTimers()
        vi.unstubAllEnvs()
    })

    it("emite e verifica com o app de destino, o canal, o nonce e um jti", () => {
        const token = createExternalAppHandoffToken(INPUT)
        const claims = verifyExternalAppHandoffToken(token)
        expect(claims).toMatchObject({ userId: INPUT.userId, appId: INPUT.appId, channelId: INPUT.channelId, nonce: INPUT.nonce })
        expect(claims?.jti).toMatch(/^[A-Za-z0-9_-]{16,}$/)
        expect(verifyExternalAppHandoffToken(createExternalAppHandoffToken(INPUT))?.jti).not.toBe(claims?.jti)
    })

    it("recusa assinatura adulterada, formato inválido e outra chave", () => {
        const token = createExternalAppHandoffToken(INPUT)
        const [payload, signature] = token.split(".")
        const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload!, "base64url").toString()), aud: "outro" })).toString("base64url")
        expect(verifyExternalAppHandoffToken(`${forged}.${signature}`)).toBeNull()
        expect(verifyExternalAppHandoffToken(`${token}.extra`)).toBeNull()
        expect(verifyExternalAppHandoffToken("sem-ponto")).toBeNull()
        expect(verifyExternalAppHandoffToken("")).toBeNull()
        vi.stubEnv("AUTH_SECRET", "outra-chave")
        expect(verifyExternalAppHandoffToken(token)).toBeNull()
    })

    it("expira em 5 minutos", () => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date("2026-12-17T12:00:00.000Z"))
        const token = createExternalAppHandoffToken(INPUT)
        vi.setSystemTime(new Date("2026-12-17T12:04:59.000Z"))
        expect(verifyExternalAppHandoffToken(token)).not.toBeNull()
        vi.setSystemTime(new Date("2026-12-17T12:05:01.000Z"))
        expect(verifyExternalAppHandoffToken(token)).toBeNull()
    })

    it("o token do Owlbear e o dos apps externos não valem um no lugar do outro", () => {
        const owlbear = createOwlbearAuthHandoffToken({ userId: INPUT.userId, channelId: INPUT.channelId, nonce: INPUT.nonce })
        const external = createExternalAppHandoffToken(INPUT)
        expect(verifyExternalAppHandoffToken(owlbear)).toBeNull()
        expect(verifyOwlbearAuthHandoffToken(external)).toBeNull()
        expect(verifyOwlbearAuthHandoffToken(owlbear)).not.toBeNull()
    })
})

describe("credencial dos apps externos (DND-82)", () => {
    afterEach(() => vi.unstubAllEnvs())

    it("tem o prefixo dndicas_app_, hash determinístico e prefixo/sufixo visíveis", () => {
        const secret = generateAppSecret()
        expect(secret).toMatch(/^dndicas_app_[A-Za-z0-9_-]{43}$/)
        expect(hashAppSecret(secret)).toBe(hashAppSecret(secret))
        expect(hashAppSecret(secret)).not.toBe(hashAppSecret(generateAppSecret()))
        expect(secretDisplay(secret)).toEqual({ prefix: secret.slice(0, 16), suffix: secret.slice(-4) })
    })

    it("a cópia cifrada abre com a mesma chave, não contém o texto e não abre com outra chave", () => {
        vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"))
        const secret = generateAppSecret()
        const box = sealAppSecret(secret)
        expect(JSON.stringify(box)).not.toContain(secret)
        expect(openAppSecret(box)).toBe(secret)
        vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", Buffer.alloc(32, 8).toString("base64"))
        expect(openAppSecret(box)).toBeNull()
        expect(openAppSecret(null)).toBeNull()
    })
})
