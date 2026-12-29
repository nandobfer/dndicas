import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { expectedInstall, machineOf, X64 } from "./installer.mjs"

/**
 * Confere o instalador gerado: instala em silêncio numa pasta isolada, confere o executável e desinstala.
 * Só para o Windows do GitHub Actions. Uso: node scripts/desktop/verify.mjs
 */
if (process.platform !== "win32") throw new Error("A verificação do instalador roda só no Windows.")

const ROOT = "desktop/src-tauri"
const REPORT = "desktop-report"
const expected = expectedInstall(JSON.parse(readFileSync(`${ROOT}/tauri.conf.json`, "utf8")), readFileSync(`${ROOT}/Cargo.toml`, "utf8"))
const folder = `${ROOT}/target/x86_64-pc-windows-msvc/release/bundle/nsis`
const found = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith(".exe")) : []
if (found.length !== 1 || found[0] !== expected.installer) throw new Error(`Esperado só ${expected.installer}; encontrado: ${found.join(", ") || "nada"}.`)

const installer = join(folder, expected.installer)
const bytes = readFileSync(installer)
if (bytes.length < 1024 * 1024) throw new Error("O instalador está vazio ou incompleto.")
// O NSIS é um programa de 32 bits: a arquitetura que importa é a do executável instalado.
machineOf(bytes)

async function until(done, message) {
    for (let turn = 0; turn < 120; turn++) {
        if (done()) return
        await wait(500)
    }
    throw new Error(message)
}

const target = join(mkdtempSync(join(tmpdir(), "dndicas-")), "app")
const executable = join(target, expected.executable)
// O NSIS exige `/D=` por último e sem aspas.
execFileSync(installer, ["/S", `/D=${target}`], { stdio: "inherit", timeout: 300_000, windowsVerbatimArguments: true })
await until(() => existsSync(executable), `A instalação não criou ${expected.executable}.`)

if (machineOf(readFileSync(executable)) !== X64) throw new Error("O executável instalado não é x64.")
const details = JSON.parse(
    execFileSync("powershell", ["-NoProfile", "-Command", "(Get-Item -LiteralPath $env:TARGET_EXE).VersionInfo | Select-Object ProductName, ProductVersion | ConvertTo-Json"], {
        encoding: "utf8",
        env: { ...process.env, TARGET_EXE: executable },
    }),
)
if (details.ProductName !== expected.product || !String(details.ProductVersion).startsWith(expected.version)) throw new Error(`Identidade inesperada: ${JSON.stringify(details)}.`)

const uninstaller = join(target, "uninstall.exe")
if (!existsSync(uninstaller)) throw new Error("O desinstalador não foi criado.")
execFileSync(uninstaller, ["/S"], { stdio: "inherit", timeout: 300_000 })
await until(() => !existsSync(executable), "A desinstalação não removeu o executável.")

const checksum = createHash("sha256").update(bytes).digest("hex")
mkdirSync(REPORT, { recursive: true })
writeFileSync(join(REPORT, "SHA256SUMS"), `${checksum}  ${expected.installer}\n`)
writeFileSync(
    join(REPORT, "relatorio.json"),
    `${JSON.stringify({ ...expected, arquitetura: "x64", bytes: bytes.length, sha256: checksum, commit: process.env.GITHUB_SHA ?? null, verificado: ["identidade", "instalação silenciosa", "executável", "desinstalação"] }, null, 4)}\n`,
)
console.log(`Instalador verificado: ${expected.installer} (${checksum})`)
