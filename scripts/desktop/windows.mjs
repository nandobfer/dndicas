import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { machineOf, X64 } from "./installer.mjs"

/** Passos de instalação usados por `verify.mjs` e `verify-update.mjs`, no Windows do GitHub Actions. */

export async function until(done, message) {
    for (let turn = 0; turn < 120; turn++) {
        if (done()) return
        await wait(500)
    }
    throw new Error(message)
}

/** O NSIS exige `/D=` por último e sem aspas. */
export function runInstaller(installer, options, folder) {
    execFileSync(installer, [...options, ...(folder ? [`/D=${folder}`] : [])], { stdio: "inherit", timeout: 300_000, windowsVerbatimArguments: true })
}

export function installedVersion(executable) {
    const details = JSON.parse(
        execFileSync("powershell", ["-NoProfile", "-Command", "(Get-Item -LiteralPath $env:TARGET_EXE).VersionInfo | Select-Object ProductName, ProductVersion | ConvertTo-Json"], {
            encoding: "utf8",
            env: { ...process.env, TARGET_EXE: executable },
        }),
    )
    return { product: details.ProductName, version: String(details.ProductVersion).trim() }
}

/** A versão numérica do Windows não guarda o `-beta.N`: compara só `X.Y.Z`. */
export function assertInstalled(executable, expected) {
    if (machineOf(readFileSync(executable)) !== X64) throw new Error("O executável instalado não é x64.")
    const found = installedVersion(executable)
    if (found.product !== expected.product || !found.version.startsWith(expected.version.split("-")[0])) throw new Error(`Identidade inesperada: ${JSON.stringify(found)}.`)
}

export async function uninstall(folder, executable) {
    const uninstaller = join(folder, "uninstall.exe")
    if (!existsSync(uninstaller)) throw new Error("O desinstalador não foi criado.")
    execFileSync(uninstaller, ["/S"], { stdio: "inherit", timeout: 300_000 })
    await until(() => !existsSync(executable), "A desinstalação não removeu o executável.")
}
