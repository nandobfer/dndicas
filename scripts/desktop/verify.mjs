import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expectedInstall, machineOf } from "./installer.mjs"
import { assertInstalled, runInstaller, uninstall, until } from "./windows.mjs"

/**
 * Confere o instalador gerado: instala em silêncio numa pasta isolada, confere o executável e desinstala.
 * Só para o Windows do GitHub Actions. Uso: node scripts/desktop/verify.mjs [configuração do canal]
 */
if (process.platform !== "win32") throw new Error("A verificação do instalador roda só no Windows.")

const ROOT = "desktop/src-tauri"
const REPORT = "desktop-report"
const json = (file) => JSON.parse(readFileSync(file, "utf8"))
const expected = expectedInstall(json(`${ROOT}/tauri.conf.json`), readFileSync(`${ROOT}/Cargo.toml`, "utf8"), process.argv[2] ? json(process.argv[2]) : undefined)
const folder = `${ROOT}/target/x86_64-pc-windows-msvc/release/bundle/nsis`
const found = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith(".exe")) : []
if (found.length !== 1 || found[0] !== expected.installer) throw new Error(`Esperado só ${expected.installer}; encontrado: ${found.join(", ") || "nada"}.`)

const installer = join(folder, expected.installer)
const bytes = readFileSync(installer)
if (bytes.length < 1024 * 1024) throw new Error("O instalador está vazio ou incompleto.")
// O NSIS é um programa de 32 bits: a arquitetura que importa é a do executável instalado.
machineOf(bytes)

const target = join(mkdtempSync(join(tmpdir(), "dndicas-")), "app")
const executable = join(target, expected.executable)
runInstaller(installer, ["/S"], target)
await until(() => existsSync(executable), `A instalação não criou ${expected.executable}.`)
assertInstalled(executable, expected)
await uninstall(target, executable)

const checksum = createHash("sha256").update(bytes).digest("hex")
mkdirSync(REPORT, { recursive: true })
writeFileSync(join(REPORT, "SHA256SUMS"), `${checksum}  ${expected.installer}\n`)
writeFileSync(
    join(REPORT, "relatorio.json"),
    `${JSON.stringify({ ...expected, arquitetura: "x64", bytes: bytes.length, sha256: checksum, commit: process.env.GITHUB_SHA ?? null, verificado: ["identidade", "instalação silenciosa", "executável", "desinstalação"] }, null, 4)}\n`,
)
console.log(`Instalador verificado: ${expected.installer} (${checksum})`)
