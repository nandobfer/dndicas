import { execFile, execFileSync, spawn } from "node:child_process"
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { promisify } from "node:util"
import { cargoVersion, CHANNELS, nextTestVersion } from "./distribution.mjs"
import { startTestSite } from "./test-site.mjs"
import { assertInstalled, runInstaller, uninstall, until } from "./windows.mjs"

/**
 * Atualiza pelo próprio aplicativo: ele acha a versão, baixa, confere, pergunta, chama o instalador e confirma ao reabrir.
 * O site e o endereço de atualização são de mentira, nesta máquina: por isso mexe no arquivo de hosts e nos certificados
 * confiáveis, e só roda na máquina descartável do GitHub Actions.
 * No fim, destaca uma janela auxiliar (DND-198) e confere que o conteúdo vai e volta vivo, e guarda um mapa de mentira (DND-202),
 * que precisa estar cifrado no disco e continuar lá depois de o aplicativo fechar e abrir.
 * Antes, com um site que não confirma o bloqueio da página, exige que nada seja instalado. Roda depois de `verify-update.mjs`,
 * que diz se esta máquina deixa o instalador reabrir o aplicativo.
 * Uso: node scripts/desktop/verify-app-update.mjs <instalador anterior> <pasta gerada por manifest.mjs>
 */
if (process.platform !== "win32" || process.env.GITHUB_ACTIONS !== "true") throw new Error("Esta verificação roda só no Windows do GitHub Actions.")

const [previous, signed] = process.argv.slice(2)
const EXECUTABLE = "dndicas-desktop.exe"
/** `Channel::title` e o botão `PROCEED` de `platform/updater.rs`. */
const TITLE = "Dndicas Desktop (teste)"
const PROCEED = 101
/** O mesmo padrão de `build.rs`. */
const site = new URL(process.env.DNDICAS_DESKTOP_URL?.trim() || "https://dndicas.com.br")
const manifest = new URL(process.env.DNDICAS_DESKTOP_UPDATE_URL)
const hosts = [...new Set([site.hostname, manifest.hostname])]
const version = cargoVersion()
const next = nextTestVersion(version)
const work = mkdtempSync(join(tmpdir(), "dndicas-"))
const folder = join(work, "app")
const executable = join(folder, EXECUTABLE)

const [key, cert] = ["chave.pem", "certificado.pem"].map((name) => join(work, name))
execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=Dndicas Desktop teste", "-keyout", key, "-out", cert,
    "-addext", `subjectAltName=${hosts.map((host) => `DNS:${host}`).join()}`, "-addext", "extendedKeyUsage=serverAuth",
], { stdio: "inherit" })
execFileSync("certutil", ["-f", "-addstore", "Root", cert], { stdio: "inherit" })
const HOSTS = join(process.env.SystemRoot, "System32", "drivers", "etc", "hosts")
const original = readFileSync(HOSTS)
appendFileSync(HOSTS, `\r\n${hosts.map((host) => `127.0.0.1 ${host}\r\n`).join("")}`)

const lab = startTestSite({ prefix: site.pathname.replace(/\/$/, ""), manifest, folder: signed, key: readFileSync(key), cert: readFileSync(cert), ports: [site, manifest].map((url) => Number(url.port || 443)) })
const last = () => lab.reports.at(-1)
const from = (wanted) => lab.reports.find((report) => report.version === wanted)
const running = () => execFileSync("tasklist", ["/FI", `IMAGENAME eq ${EXECUTABLE}`, "/NH"], { encoding: "utf8" }).includes(EXECUTABLE)
const open = () => spawn(executable, [], { detached: true, stdio: "ignore" }).unref()
async function close() {
    if (running()) execFileSync("taskkill", ["/F", "/T", "/IM", EXECUTABLE], { stdio: "ignore" })
    await until(() => !running(), "O aplicativo não fechou.")
    await wait(2_000)
}
function check(condition, message) {
    if (!condition) throw new Error(`${message} Último estado: ${JSON.stringify(last())}`)
}

/** Aperta o botão da pergunta nativa (`TDM_CLICK_BUTTON`). Assíncrono: o site precisa continuar respondendo. */
const PRESS = `
Add-Type -Namespace Dndicas -Name Native -MemberDefinition '[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string kind, string title); [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr button, IntPtr zero);'
for ($turn = 0; $turn -lt 120; $turn++) {
    $window = [Dndicas.Native]::FindWindow('#32770', $env:DIALOG_TITLE)
    if ($window -ne [IntPtr]::Zero) {
        Start-Sleep -Seconds 1
        [void][Dndicas.Native]::PostMessage($window, 0x466, [IntPtr][int]$env:DIALOG_BUTTON, [IntPtr]::Zero)
        exit 0
    }
    Start-Sleep -Milliseconds 500
}
exit 1`
const press = () => promisify(execFile)("powershell", ["-NoProfile", "-Command", PRESS], { env: { ...process.env, DIALOG_TITLE: TITLE, DIALOG_BUTTON: String(PROCEED) } })

/** Linha de comando do instalador que o atualizador abriu, ou vazia. */
const WATCH = `
for ($turn = 0; $turn -lt 600; $turn++) {
    $found = Get-CimInstance Win32_Process -Filter "Name LIKE '%-installer.exe'" | Select-Object -First 1
    if ($found.CommandLine) { $found.CommandLine; exit 0 }
    Start-Sleep -Milliseconds 100
}`
const watch = () => promisify(execFile)("powershell", ["-NoProfile", "-Command", WATCH]).then(({ stdout }) => stdout.trim(), () => "")

/** O mesmo instalador, chamado direto com `/R`, reabriu o aplicativo nesta máquina. */
const reopens = JSON.parse(readFileSync("desktop-report/atualizacao.json", "utf8")).reabertura === "observada"
let reopened = false
let installMs = null
let windows = null
let cache = null
/** Os arquivos do cache deste aplicativo: a pasta de dados locais da identidade de teste. */
const { identifier } = JSON.parse(readFileSync("desktop/src-tauri/tauri.conf.json", "utf8"))
const storedFiles = () => {
    const root = join(process.env.LOCALAPPDATA, identifier, "mapas")
    return existsSync(root) ? readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)) : []
}
async function store(action, expected) {
    lab.reports.length = 0
    lab.ask(action)
    await until(() => last()?.stored, "").catch(() => check(false, "O cache de mapas não respondeu."))
    const { stored } = last()
    for (const [name, value] of Object.entries(expected)) check(stored[name] === value, `Cache de mapas: "${name}" deveria ser ${value}.`)
    return stored
}
try {
    runInstaller(previous, ["/S"], folder)
    await until(() => existsSync(executable), "A instalação inicial não terminou.")
    open()
    await until(() => last()?.version === version && last().status?.phase === "ready", "O aplicativo não baixou a atualização.").catch((error) => check(false, error.message))
    check(last().status.release.version === next, "A versão oferecida não é a seguinte.")

    const { deferrals } = last().status.report
    lab.ask("install-sem-bloqueio")
    await press()
    await until(() => last().status?.phase === "ready" && last().status.report.deferrals > deferrals, "").catch(() => check(false, "O bloqueio não confirmado não adiou a instalação."))
    check(last().version === version && last().status.report.installsRequested === 0, "Instalou sem a página confirmar que parou.")

    const command = watch()
    lab.ask("install")
    await press()
    // O instalador só roda depois que este processo termina, e reabre o aplicativo.
    reopened = await until(() => from(next), "").then(() => true, () => false)
    if (!reopened) {
        check(!reopens, "Atualizar agora não reabriu o aplicativo.")
        // Exceção: nem chamado direto o instalador reabre nesta máquina. Confere que a reabertura foi pedida e abre daqui.
        const asked = await command
        check(/ \/UPDATE( |$)/.test(asked) && / \/R( |$)/.test(asked), `Atualizar agora não pediu a reabertura ao instalador: ${asked || "não observado"}.`)
        await close()
        open()
        await until(() => from(next), "").catch(() => check(false, "A versão nova não abriu."))
    }
    assertInstalled(executable, { product: CHANNELS.teste.product, version: next })
    const { outcome, report } = from(next).status
    check(outcome?.ending === "confirmed" && outcome.version === next, "A atualização não foi confirmada.")
    check(report.installsRequested === 1 && report.installsConfirmed === 1 && report.installMs > 0, "A instalação não foi contada e medida.")
    installMs = report.installMs

    lab.ask("acknowledge")
    await until(() => last().version === next && last().status?.outcome === null, "").catch(() => check(false, "O aviso continuou depois de apresentado."))
    await close()
    lab.reports.length = 0
    open()
    await until(() => from(next), "").catch(() => check(false, "O aplicativo não abriu de novo."))
    check(from(next).status.outcome === null && from(next).status.report.installsConfirmed === 0, "A confirmação se repetiu.")

    lab.ask("windows")
    await until(() => last()?.windows, "").catch(() => check(false, "A janela auxiliar não respondeu."))
    windows = last().windows
    const expected = { unauthorized: 0, moved: true, frame: true, afterReuse: 1, native: false, returned: true, detached: 1, failed: 0 }
    for (const [name, value] of Object.entries(expected)) check(windows[name] === value, `Janela auxiliar: "${name}" deveria ser ${value}.`)
    check(windows.saved.length === 1 && windows.saved[0].key === "sheet:teste", "A organização das janelas não foi guardada.")

    const first = await store("cache", { empty: true, read: true, planned: true })
    await close()
    const files = storedFiles()
    check(files.length > 1, "O mapa não foi guardado no disco.")
    for (const file of files) check(!/MAPA-DE-TESTE|conta-teste|campanha-teste/.test(readFileSync(file, "latin1")), "O cache guardou conteúdo ou identificador em claro.")
    open()
    await until(() => last()?.version === next, "").catch(() => check(false, "O aplicativo não abriu depois de guardar o mapa."))
    const second = await store("cache-again", { kept: true, switched: true, refused: true, late: true, forgotten: true, files: 0, pending: 0 })
    cache = { ...first, ...second }
    await close()
    await uninstall(folder, executable)
} finally {
    if (running()) execFileSync("taskkill", ["/F", "/T", "/IM", EXECUTABLE], { stdio: "ignore" })
    lab.close()
    writeFileSync(HOSTS, original)
}

mkdirSync("desktop-report", { recursive: true })
writeFileSync(
    "desktop-report/atualizacao-pelo-aplicativo.json",
    `${JSON.stringify({ de: version, para: next, commit: process.env.GITHUB_SHA ?? null, reabertura: reopened ? "pelo instalador" : "pedida ao instalador; esta máquina não a permite", confirmacao: "uma vez", duracaoMs: installMs, janelas: windows, cache }, null, 4)}\n`,
)
console.log(`Atualização pelo aplicativo verificada: ${version} -> ${next}`)
