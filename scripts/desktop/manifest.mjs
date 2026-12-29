import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { assertDistribution, CHANNELS, MANIFEST, packageAddress, packageName } from "./distribution.mjs"

export const PLATFORM = "windows-x86_64"
const MAX_NOTES = 8_000

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex")

/** Texto assinado: é o que amarra canal, versão, plataforma e pacote. O aplicativo só confia nele. */
export function signedText({ channel, version, notes, published, bytes, signature, address }) {
    assertDistribution(channel, version)
    const text = notes.replaceAll("\r\n", "\n").trim()
    if (!text || [...text].length > MAX_NOTES) throw new Error("As novidades precisam ter entre 1 e 8.000 caracteres.")
    if (!signature?.trim()) throw new Error("O pacote não foi assinado.")
    if (!bytes.length) throw new Error("O pacote está vazio.")
    return JSON.stringify({
        schema: 1,
        channel,
        identifier: CHANNELS[channel].identifier,
        platform: PLATFORM,
        version,
        notes: text,
        published,
        url: packageAddress(channel, version, address),
        signature: signature.trim(),
        size: bytes.length,
        sha256: sha256(bytes),
    })
}

/** Manifesto no formato do Tauri Updater, com o texto assinado e a prova dele em `dndicas`. */
export function sealManifest(signed, proof) {
    if (!proof?.trim()) throw new Error("O manifesto não foi assinado.")
    const { version, notes, published, url, signature } = JSON.parse(signed)
    return { version, notes, pub_date: published, platforms: { [PLATFORM]: { url, signature } }, dndicas: { signed, proof: proof.trim() } }
}

/** Assina com `TAURI_SIGNING_PRIVATE_KEY` (ou `_PATH`) e a versão no comentário assinado. A chave só passa pelo ambiente. */
function sign(file, version) {
    const cli = createRequire(import.meta.url).resolve("@tauri-apps/cli/tauri.js")
    execFileSync(process.execPath, [cli, "signer", "sign", "--app-version", version, file], {
        stdio: ["ignore", "ignore", "inherit"],
        env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "" },
    })
    const signature = readFileSync(`${file}.sig`, "utf8")
    rmSync(`${file}.sig`)
    return signature
}

/** Uso: node scripts/desktop/manifest.mjs <canal> <versão> <instalador> <novidades.md> <pasta> [endereço do manifesto de teste] */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [channel, version, installer, notes, folder, address] = process.argv.slice(2)
    assertDistribution(channel, version)
    mkdirSync(folder, { recursive: true })
    const target = join(folder, packageName(channel, version))
    copyFileSync(installer, target)
    const signed = signedText({
        channel,
        version,
        notes: readFileSync(notes, "utf8"),
        published: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
        bytes: readFileSync(target),
        signature: sign(target, version),
        address,
    })
    const draft = mkdtempSync(join(tmpdir(), "dndicas-manifesto-"))
    try {
        writeFileSync(join(draft, "manifesto.json"), signed)
        writeFileSync(join(folder, MANIFEST), `${JSON.stringify(sealManifest(signed, sign(join(draft, "manifesto.json"), version)), null, 4)}\n`)
    } finally {
        rmSync(draft, { recursive: true, force: true })
    }
    writeFileSync(join(folder, "SHA256SUMS"), `${sha256(readFileSync(target))}  ${packageName(channel, version)}\n`)
    console.log(`Assinado: ${packageName(channel, version)}`)
}
