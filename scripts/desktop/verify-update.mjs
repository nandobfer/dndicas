import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { cargoVersion, CHANNELS, nextTestVersion } from "./distribution.mjs"
import { assertInstalled, installedVersion, runInstaller, uninstall, until } from "./windows.mjs"

/**
 * Atualiza de uma versão de teste para a seguinte com os argumentos que o atualizador usa, e confere que a volta é recusada.
 * Confere só o instalador: o caminho pelo aplicativo está em `verify-app-update.mjs`.
 * Uso, só no Windows do GitHub Actions: node scripts/desktop/verify-update.mjs <instalador anterior> <instalador novo>
 */
if (process.platform !== "win32") throw new Error("A verificação da atualização roda só no Windows.")

const [previous, next] = process.argv.slice(2)
const version = cargoVersion()
const before = { product: CHANNELS.teste.product, version }
const after = { product: CHANNELS.teste.product, version: nextTestVersion(version) }
const folder = join(mkdtempSync(join(tmpdir(), "dndicas-")), "app")
const executable = join(folder, "dndicas-desktop.exe")
const numbers = (text) => text.split("-")[0]

runInstaller(previous, ["/S"], folder)
await until(() => existsSync(executable), "A instalação inicial não terminou.")
assertInstalled(executable, before)

// Sem a pasta: a atualização precisa achar sozinha onde o aplicativo está.
const started = Date.now()
runInstaller(next, ["/P", "/UPDATE", `/INICIO=${started}`])
await until(() => installedVersion(executable).version.startsWith(numbers(after.version)), "A atualização não trocou a versão instalada.")
assertInstalled(executable, after)
// `FILETIME`: centenas de nanossegundos desde 1601.
const mark = join(folder, "instalacao.txt")
await until(() => existsSync(mark), "O instalador não registrou o término.")
const [attempt, finished] = readFileSync(mark, "utf8").split(" ")
const took = Number(BigInt(finished) / 10_000n - 11_644_473_600_000n) - started
if (attempt !== String(started) || took <= 0 || took > 600_000) throw new Error(`Marca de término inesperada: ${attempt} ${finished}.`)

let refused = false
try {
    runInstaller(previous, ["/S", "/UPDATE"])
} catch {
    refused = true
}
await wait(5_000)
assertInstalled(executable, after)

// O runner pode não ter a sessão de usuário que o instalador usa para reabrir: o resultado é registrado, não exigido.
const running = () => execFileSync("tasklist", ["/FI", "IMAGENAME eq dndicas-desktop.exe", "/NH"], { encoding: "utf8" }).includes("dndicas-desktop.exe")
const appears = async () => {
    for (let turn = 0; turn < 40 && !running(); turn++) await wait(500)
    return running()
}
const reopenedOnExit = running()
runInstaller(next, ["/P", "/UPDATE", "/R"])
const reopened = await appears()
if (reopened) execFileSync("taskkill", ["/F", "/T", "/IM", "dndicas-desktop.exe"], { stdio: "ignore" })
if (reopenedOnExit) throw new Error("A atualização ao sair abriu o aplicativo.")
await wait(3_000)
await uninstall(folder, executable)
await until(() => !existsSync(mark), "A desinstalação deixou a marca de término.")

mkdirSync("desktop-report", { recursive: true })
writeFileSync(
    "desktop-report/atualizacao.json",
    `${JSON.stringify({ de: before.version, para: after.version, commit: process.env.GITHUB_SHA ?? null, regressao: refused ? "recusada pelo instalador" : "ignorada pelo instalador", reabertura: reopened ? "observada" : "não observada no runner", assinatura: "conferida por cargo test --test update_package", bytes: readFileSync(next).length }, null, 4)}\n`,
)
console.log(`Atualização verificada: ${before.version} -> ${after.version}`)
