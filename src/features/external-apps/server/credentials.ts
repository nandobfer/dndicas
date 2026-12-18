import crypto from "node:crypto"
import { decryptSecret, encryptSecret, isEncryptedSecret, isSecretBoxConfigured, type EncryptedSecret } from "@/lib/crypto/secretBox"
import { APP_SECRET_PREFIX } from "../constants"

/**
 * Credencial dos apps externos (DND-82): `dndicas_app_<32 bytes base64url>`. A troca autentica só pelo SHA-256
 * (`secretHash`); a cópia cifrada (`secretEncrypted`, cofre AES-256-GCM das integrações) existe apenas para a
 * revelação no editor. SOMENTE servidor.
 */

export function generateAppSecret(): string {
    return `${APP_SECRET_PREFIX}${crypto.randomBytes(32).toString("base64url")}`
}

export function hashAppSecret(secret: string): string {
    return crypto.createHash("sha256").update(secret).digest("hex")
}

/** Prefixo e sufixo visíveis para identificar a credencial sem expô-la. */
export function secretDisplay(secret: string): { prefix: string; suffix: string } {
    return { prefix: secret.slice(0, APP_SECRET_PREFIX.length + 4), suffix: secret.slice(-4) }
}

export function isAppVaultConfigured(): boolean {
    return isSecretBoxConfigured()
}

export function sealAppSecret(secret: string): EncryptedSecret {
    return encryptSecret(secret)
}

/** Decifra a cópia guardada; `null` quando não há caixa válida ou ela não abre (chave trocada). */
export function openAppSecret(box: unknown): string | null {
    if (!isEncryptedSecret(box)) return null
    try {
        return decryptSecret(box)
    } catch {
        return null
    }
}
