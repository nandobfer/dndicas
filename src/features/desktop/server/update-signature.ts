import { createHash, createPublicKey, verify } from "node:crypto"

/** Assinatura das atualizações, no formato do `tauri signer`: o texto do minisign em base64. SOMENTE servidor. */

/** Cabeçalho DER de uma chave pública Ed25519 crua. */
const SPKI = Buffer.from("302a300506032b6570032100", "hex")
const TRUSTED = "trusted comment: "
const decode = (text: string) => Buffer.from(text, "base64")
const linesOf = (text: string) => decode(text.trim()).toString("utf8").split(/\r?\n/)

/** `true` só se `text` foi assinado por `key`. Confere também o comentário assinado, como o aplicativo faz. */
export function verifyUpdateSignature(text: string, signature: string, key: string): boolean {
    const publicKey = decode(linesOf(key)[1] ?? "")
    const [, body = "", comment = "", seal = ""] = linesOf(signature)
    const signed = decode(body)
    const global = decode(seal)
    if (publicKey.length !== 42 || signed.length !== 74 || global.length !== 64 || !comment.startsWith(TRUSTED)) return false
    // `ED`: assinatura sobre o resumo, a única que o aplicativo aceita. Os 8 bytes seguintes identificam a chave.
    if (publicKey.toString("latin1", 0, 2) !== "Ed" || signed.toString("latin1", 0, 2) !== "ED") return false
    if (!publicKey.subarray(2, 10).equals(signed.subarray(2, 10))) return false
    const verifier = createPublicKey({ key: Buffer.concat([SPKI, publicKey.subarray(10)]), format: "der", type: "spki" })
    const proof = signed.subarray(10)
    const digest = createHash("blake2b512").update(text, "utf8").digest()
    return verify(null, digest, verifier, proof) && verify(null, Buffer.concat([proof, Buffer.from(comment.slice(TRUSTED.length))]), verifier, global)
}
