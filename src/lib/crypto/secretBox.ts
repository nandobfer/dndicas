import { createSecretBox, type EncryptedSecret } from "@nandobfer/integracoes/server"

/**
 * Criptografia dos campos privados das integrações — fachada sobre o cofre da biblioteca
 * `@nandobfer/integracoes` (DND-79). Mesmo algoritmo (AES-256-GCM `{ v, iv, tag, ct }`), mesma chave
 * (`INTEGRATIONS_ENCRYPTION_KEY`) e mesma derivação de antes: os segredos já gravados continuam valendo, e
 * `deriveSubkey` gera as mesmas subchaves (tokens HMAC do Maddox, cookie do Agente Opex).
 *
 * Fail-closed: sem chave, `encryptSecret` e `decryptSecret` lançam `SecretBoxKeyError`.
 */

export { SECRET_BOX_VERSION, SecretBoxKeyError, SecretBoxDecryptError, isEncryptedSecret, type EncryptedSecret } from "@nandobfer/integracoes/server"

/** Cofre único do app, injetado na central de integrações. */
export const secretBox = createSecretBox()

export function isSecretBoxConfigured(): boolean {
    return secretBox.isConfigured()
}

/** Impressão digital curta da chave, para diagnosticar divergência entre instâncias sem expô-la. */
export function secretBoxKeyFingerprint(): string | null {
    return secretBox.fingerprint()
}

/** Subchave derivada da chave das integrações para outro uso (ex.: assinar tokens HMAC); `null` sem chave. */
export function deriveSubkey(purpose: string): Buffer | null {
    return secretBox.deriveSubkey(purpose)
}

export function encryptSecret(plain: string): EncryptedSecret {
    return secretBox.encrypt(plain)
}

export function decryptSecret(box: EncryptedSecret): string {
    return secretBox.decrypt(box)
}
