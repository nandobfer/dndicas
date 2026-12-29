/** Conferências puras do instalador do Dndicas Desktop, usadas por `verify.mjs` no Windows do GitHub Actions. */

import { assertDistribution, cargoVersion, CHANNELS } from "./distribution.mjs"

export const X64 = 0x8664

/** Arquitetura (`Machine`) de um executável do Windows. Lança se o arquivo não for um PE. */
export function machineOf(bytes) {
    if (bytes.length < 0x40 || bytes.toString("latin1", 0, 2) !== "MZ") throw new Error("O arquivo não é um executável do Windows.")
    const header = bytes.readUInt32LE(0x3c)
    if (header + 6 > bytes.length || bytes.toString("latin1", header, header + 4) !== "PE\0\0") throw new Error("O cabeçalho do executável está corrompido.")
    return bytes.readUInt16LE(header + 4)
}

/**
 * Identidade esperada do instalador. A configuração padrão é a de teste; `overlay` é a de outro canal ou versão, de
 * `distribution.mjs`.
 */
export function expectedInstall(tauri, cargo, overlay = {}) {
    const declared = cargoVersion(cargo)
    const binary = /^\[\[bin\]\][^[]*?^name = "([^"]+)"/ms.exec(cargo)?.[1]
    if (!binary) throw new Error("Executável ausente no Cargo.toml.")
    if (tauri.version && tauri.version !== declared) throw new Error("A versão do tauri.conf.json diverge do Cargo.toml.")
    if (tauri.identifier !== CHANNELS.teste.identifier || tauri.productName !== CHANNELS.teste.product) throw new Error("A configuração padrão precisa ser a de teste.")
    const { pubkey, requireSignedVersion, ...rest } = tauri.plugins?.updater ?? {}
    if (pubkey !== "" || requireSignedVersion !== true || Object.keys(rest).length) throw new Error("O atualizador precisa exigir a versão assinada, sem chave nem endereço na configuração.")
    // A assinatura é um passo separado, depois do instalador pronto: a chave nunca entra na compilação.
    if (tauri.bundle.createUpdaterArtifacts) throw new Error("O empacotamento não assina atualizações.")
    if (tauri.bundle.windows.allowDowngrades !== false) throw new Error("O instalador precisa recusar versões anteriores.")
    const { version = declared, productName: product = tauri.productName, identifier = tauri.identifier } = overlay
    const channel = Object.keys(CHANNELS).find((code) => CHANNELS[code].identifier === identifier && CHANNELS[code].product === product)
    if (!channel) throw new Error("Nome e identificador não são de um mesmo canal.")
    assertDistribution(channel, version)
    return { channel, version, product, executable: `${binary}.exe`, installer: `${product}_${version}_x64-setup.exe` }
}
