import { readFileSync, writeFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

/** Canais do Dndicas Desktop. As mesmas identidades e endereços de `desktop/src-tauri/src/update/channel.rs`. */
export const CHANNELS = {
    estavel: { product: "Dndicas Desktop", identifier: "br.com.dndicas.desktop", description: "Dndicas Desktop" },
    beta: { product: "Dndicas Desktop Beta", identifier: "br.com.dndicas.desktop.beta", description: "Dndicas Desktop (Beta)" },
    teste: { product: "Dndicas Desktop Teste", identifier: "br.com.dndicas.desktop.teste", description: "Dndicas Desktop (versão de teste)" },
}
export const RELEASES = "https://github.com/nandobfer/dndicas/releases/download"
export const MANIFEST = "atualizacao.json"

const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-beta\.(0|[1-9]\d{0,5}))?$/
const ACCEPTS = { estavel: (beta) => beta === undefined, beta: (beta) => beta !== undefined, teste: () => true }

/** Recusa canal desconhecido e versão que não pertence a ele: Estável só `X.Y.Z`, Beta só `X.Y.Z-beta.N`. */
export function assertDistribution(channel, version) {
    if (!Object.hasOwn(CHANNELS, channel)) throw new Error("O canal precisa ser estavel, beta ou teste.")
    const match = VERSION.exec(version)
    if (!match || !ACCEPTS[channel](match[4])) throw new Error(`A versão ${version} não vale para o canal ${channel}.`)
}

/** Negativo quando `a` é anterior a `b`. A versão final vem depois das Betas dela. */
export function compareVersions(a, b) {
    const [left, right] = [a, b].map((text) => {
        const match = VERSION.exec(text)
        if (!match) throw new Error(`Versão inválida: ${text}.`)
        return [match[1], match[2], match[3], match[4] ?? Infinity].map(Number)
    })
    const at = left.findIndex((part, index) => part !== right[index])
    return at < 0 ? 0 : left[at] < right[at] ? -1 : 1
}

/** Versão superior à do `Cargo.toml`, só para o teste de atualização. É Beta para conferir também o empacotamento desse formato. */
export function nextTestVersion(version) {
    const [major, minor, patch] = version.split("-")[0].split(".").map(Number)
    return `${major}.${minor}.${patch + 1}-beta.1`
}

export const releaseTag = (channel, version) => `desktop-${channel}-v${version}`
export const channelTag = (channel) => `desktop-canal-${channel}`
export const packageName = (channel, version) => `dndicas-desktop-${channel}-${version}-x64-setup.exe`
/** `manifest`: endereço do manifesto do canal de teste. Os canais públicos têm endereço fixo. */
export const packageAddress = (channel, version, manifest) =>
    channel === "teste" ? new URL(packageName(channel, version), manifest).href : `${RELEASES}/${releaseTag(channel, version)}/${packageName(channel, version)}`

/** Configuração que o `tauri build --config` sobrepõe à padrão, que é a de teste. */
export function tauriOverlay(channel, version) {
    assertDistribution(channel, version)
    const { product, identifier, description } = CHANNELS[channel]
    return { productName: product, version, identifier, bundle: { shortDescription: description } }
}

export function cargoVersion(cargo = readFileSync("desktop/src-tauri/Cargo.toml", "utf8")) {
    const version = /^\[package\][^[]*?^version = "([^"]+)"/ms.exec(cargo)?.[1]
    if (!version) throw new Error("Versão ausente no Cargo.toml.")
    return version
}

/** Uso: node scripts/desktop/distribution.mjs <canal> <versão|proxima> <saída.json> */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [channel, asked, output] = process.argv.slice(2)
    const version = asked === "proxima" && channel === "teste" ? nextTestVersion(cargoVersion()) : asked
    writeFileSync(output, `${JSON.stringify(tauriOverlay(channel, version), null, 4)}\n`)
    console.log(version)
}
