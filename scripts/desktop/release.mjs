import { existsSync, readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
import { assertDistribution, cargoVersion, channelTag, compareVersions, MANIFEST, RELEASES } from "./distribution.mjs"

/** Versão oferecida hoje no canal, ou `null` se ele nunca publicou. Qualquer outra falha interrompe a release. */
export async function currentVersion(channel, get = fetch) {
    const response = await get(`${RELEASES}/${channelTag(channel)}/${MANIFEST}`, { signal: AbortSignal.timeout(30_000) })
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`O canal ${channel} respondeu ${response.status}.`)
    const manifest = await response.json()
    const signed = JSON.parse(manifest.dndicas.signed)
    if (signed.channel !== channel) throw new Error("O manifesto publicado é de outro canal.")
    return signed.version
}

/** Condições para uma release real. Publicar por cima ou voltar de versão nunca é aceito. */
export function assertRelease({ channel, version, cargo, notes, current }) {
    if (channel === "teste") throw new Error("O canal de teste não é publicado.")
    assertDistribution(channel, version)
    if (cargo !== version) throw new Error(`O Cargo.toml está na versão ${cargo}, não na ${version}.`)
    if (!notes?.trim()) throw new Error(`Escreva as novidades em desktop/novidades/${version}.md.`)
    if (current !== null && compareVersions(version, current) <= 0) throw new Error(`O canal já oferece a versão ${current}.`)
}

/** Uso: node scripts/desktop/release.mjs <canal> <versão> */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [channel, version] = process.argv.slice(2)
    assertDistribution(channel, version)
    const file = `desktop/novidades/${version}.md`
    assertRelease({ channel, version, cargo: cargoVersion(), notes: existsSync(file) ? readFileSync(file, "utf8") : "", current: await currentVersion(channel) })
    console.log(`Pode publicar: ${channel} ${version}`)
}
