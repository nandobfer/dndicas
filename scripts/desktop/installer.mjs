/** Conferências puras do instalador do Dndicas Desktop, usadas por `verify.mjs` no Windows do GitHub Actions. */

export const X64 = 0x8664

/** Arquitetura (`Machine`) de um executável do Windows. Lança se o arquivo não for um PE. */
export function machineOf(bytes) {
    if (bytes.length < 0x40 || bytes.toString("latin1", 0, 2) !== "MZ") throw new Error("O arquivo não é um executável do Windows.")
    const header = bytes.readUInt32LE(0x3c)
    if (header + 6 > bytes.length || bytes.toString("latin1", header, header + 4) !== "PE\0\0") throw new Error("O cabeçalho do executável está corrompido.")
    return bytes.readUInt16LE(header + 4)
}

/** Identidade da versão de teste e versão única entre o manifesto do Rust e o Tauri. */
export function expectedInstall(tauri, cargo) {
    const version = /^\[package\][^[]*?^version = "([^"]+)"/ms.exec(cargo)?.[1]
    const binary = /^\[\[bin\]\][^[]*?^name = "([^"]+)"/ms.exec(cargo)?.[1]
    if (!version || !binary) throw new Error("Versão ou executável ausente no Cargo.toml.")
    if (tauri.version && tauri.version !== version) throw new Error("A versão do tauri.conf.json diverge do Cargo.toml.")
    if (!/\.teste$/.test(tauri.identifier) || !/Teste$/.test(tauri.productName)) throw new Error("A versão de teste precisa de identificador e nome próprios.")
    if (tauri.bundle.createUpdaterArtifacts || tauri.plugins?.updater) throw new Error("O atualizador não faz parte desta versão.")
    return { version, product: tauri.productName, executable: `${binary}.exe`, installer: `${tauri.productName}_${version}_x64-setup.exe` }
}
