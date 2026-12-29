import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { tauriOverlay } from "../../scripts/desktop/distribution.mjs"
import { expectedInstall, machineOf, X64 } from "../../scripts/desktop/installer.mjs"

const workflow = readFileSync(".github/workflows/desktop-windows.yml", "utf8")
const tauri = JSON.parse(readFileSync("desktop/src-tauri/tauri.conf.json", "utf8"))
const cargo = readFileSync("desktop/src-tauri/Cargo.toml", "utf8")
const step = (name: string) => workflow.split("\n      - name: ").find((part) => part.startsWith(name))!

describe("workflow do instalador (DND-193)", () => {
    it("fica fora do deploy e só lê o repositório", () => {
        expect(readFileSync(".github/workflows/ci-cd.yml", "utf8")).not.toMatch(/desktop/i)
        expect(readFileSync(".dockerignore", "utf8").split("\n")).toContain("desktop")
        expect(workflow).toContain("permissions:\n  contents: read\n")
        expect(workflow).not.toMatch(/secrets\.|pull_request_target:|: write|docker|gh release|action-gh-release|self-hosted/i)
    })

    it("compila para Windows x64 e a verificação do instalador é obrigatória", () => {
        expect(workflow).toContain("runs-on: windows-latest")
        expect(JSON.parse(readFileSync("package.json", "utf8")).scripts["desktop:build"]).toBe("tauri build --target x86_64-pc-windows-msvc --bundles nsis -- --locked")
        expect(workflow).not.toContain("continue-on-error")
        expect(step("Instalar, conferir e desinstalar")).toContain("node scripts/desktop/verify.mjs")
        expect(workflow.indexOf("pnpm desktop:build")).toBeLessThan(workflow.indexOf("verify.mjs"))
    })

    it("a atualização usa chaves descartáveis, apagadas antes de os arquivos serem usados (DND-196)", () => {
        expect(step("Gerar chaves descartáveis")).toContain("signer generate")
        expect(step("Compilar o instalador")).not.toContain("PRIVATE_KEY")
        expect(step("Assinar a versão seguinte")).toContain('TAURI_SIGNING_PRIVATE_KEY_PATH="$RUNNER_TEMP/chaves/teste.key"')
        expect(step("Apagar as chaves")).toMatch(/if: always\(\)[\s\S]*rm -rf "\$RUNNER_TEMP\/chaves"/)
        const order = ["pnpm desktop:build", "Assinar a versão seguinte", "Apagar as chaves", "--test update_package", "verify-update.mjs", "verify-app-update.mjs", "upload-artifact"].map((text) => workflow.indexOf(text))
        expect(order).toEqual([...order].sort((a, b) => a - b))
        expect(order[0]).toBeGreaterThan(0)
        expect(step("Proteger o instalador")).not.toContain("chaves")
    })

    it("o instalador só sai criptografado", () => {
        const uploads = workflow.split("\n      - name: ").filter((part) => part.includes("upload-artifact"))
        expect(uploads.map((part) => /path: (.+)/.exec(part)![1])).toEqual(["desktop-report", "desktop-protected/instalador.cms"])
        expect(step("Guardar o instalador criptografado")).toContain("if: steps.protect.outputs.ready == 'true'")
        expect(readFileSync("scripts/desktop/verify.mjs", "utf8")).not.toMatch(/copyFile|cpSync/)
    })
})

describe("atualização pelo próprio aplicativo (DND-196)", () => {
    const script = readFileSync("scripts/desktop/verify-app-update.mjs", "utf8")
    const rust = readFileSync("desktop/src-tauri/src/platform/updater.rs", "utf8")

    it("só mexe na máquina descartável e desfaz o arquivo de hosts", () => {
        const guard = script.indexOf('process.env.GITHUB_ACTIONS !== "true"')
        expect(guard).toBeGreaterThan(0)
        expect(guard).toBeLessThan(script.indexOf("certutil"))
        expect(script.slice(script.indexOf("} finally {"))).toContain("writeFileSync(HOSTS, original)")
    })

    it("usa o título e o botão da pergunta nativa e o endereço padrão do aplicativo", () => {
        expect(readFileSync("desktop/src-tauri/src/update/channel.rs", "utf8")).toContain(`Channel::Test => "${/TITLE = "(.+)"/.exec(script)![1]}"`)
        expect(rust).toContain(`const PROCEED: i32 = ${/PROCEED = (\d+)/.exec(script)![1]};`)
        expect(readFileSync("desktop/src-tauri/build.rs", "utf8")).toContain(`DEFAULT_URL: &str = "${/\|\| "(https:[^"]+)"/.exec(script)![1]}"`)
    })

    it("sem reabertura automática só passa na máquina que não a permite, e com o pedido conferido", () => {
        const fallback = script.slice(script.indexOf("if (!reopened) {"), script.indexOf("assertInstalled(executable, {"))
        const order = ["check(!reopens", "\\/R( |$)", "open()"].map((text) => fallback.indexOf(text))
        expect(order).toEqual([...order].sort((a, b) => a - b))
        expect(order[0]).toBeGreaterThan(0)
        expect(rust).toContain("restart_after_install(mode == Mode::Now)")
    })

    it("o instalador marca o término com os nomes que o aplicativo lê", () => {
        const hooks = readFileSync(`desktop/src-tauri/${tauri.bundle.windows.nsis.installerHooks}`, "utf8")
        const [file, argument] = ["MARK_FILE", "MARK_ARGUMENT"].map((name) => new RegExp(`${name}: &str = "(.+)"`).exec(rust)![1])
        expect(hooks).toContain(`FileOpen $2 "$INSTDIR\\${file}" w`)
        expect(hooks).toContain(`Delete "$INSTDIR\\${file}"`)
        expect(hooks).toContain(`"${argument}"`)
    })

    it("a página de mentira usa só os comandos do contrato", () => {
        const commands = readFileSync("scripts/desktop/test-site.mjs", "utf8").match(/"desktop_\w+"/g)!
        const declared = readFileSync("desktop/src-tauri/build.rs", "utf8")
        expect(new Set(commands).size).toBe(15)
        for (const command of commands) expect(declared).toContain(command)
    })
})

describe("janelas auxiliares no Windows (DND-198)", () => {
    it("o aplicativo instalado leva o conteúdo vivo, recusa o que não autorizou e não dá comandos à auxiliar", () => {
        const script = readFileSync("scripts/desktop/verify-app-update.mjs", "utf8")
        expect(script).toContain('lab.ask("windows")')
        expect(script).toContain("unauthorized: 0, moved: true, frame: true, afterReuse: 1, native: false, returned: true")
        expect(script.indexOf('lab.ask("windows")')).toBeLessThan(script.indexOf("await uninstall("))
        expect(readFileSync("scripts/desktop/test-site.mjs", "utf8")).toContain('const SURFACE = "/desktop/janela"')
        expect(readFileSync("desktop/src-tauri/src/scope.rs", "utf8")).toContain("desktop/janela")
    })
})

describe("cache de mapas no Windows (DND-202)", () => {
    it("o aplicativo instalado guarda cifrado, relê depois de reabrir e recusa o que não vale", () => {
        const script = readFileSync("scripts/desktop/verify-app-update.mjs", "utf8")
        const order = ['store("cache",', "await close()\n    const files = storedFiles()", "em claro", 'store("cache-again",', "await uninstall("].map((text) => script.indexOf(text))
        expect(order).toEqual([...order].sort((a, b) => a - b))
        expect(order[0]).toBeGreaterThan(0)
        expect(script).toContain("kept: true, switched: true, refused: true, late: true, forgotten: true, files: 0, pending: 0")
        expect(readFileSync("desktop/src-tauri/src/cache/mod.rs", "utf8")).toContain('ROOT: &str = "mapas"')
        expect(readFileSync("desktop/src-tauri/src/platform/windows.rs", "utf8")).toContain("app_local_data_dir()")
    })
    it("a troca de conta, que apaga o mapa, só é testada depois da reabertura", () => {
        const site = readFileSync("scripts/desktop/test-site.mjs", "utf8")
        const [saved, kept, other] = ["return { empty:", "const kept =", "outra-conta"].map((text) => site.indexOf(text))
        expect(saved).toBeGreaterThan(0)
        expect(kept).toBeGreaterThan(saved)
        expect(other).toBeGreaterThan(kept)
    })
    it("mudar o planejamento compartilhado também confere o aplicativo", () => {
        expect(cargo).toMatch(/meridiano-core = \{ path = "[^"]*engine\/crates\/meridiano-core"/)
        expect(workflow).toContain('- "engine/crates/meridiano-core/**"')
        expect(step("Testar as políticas nativas")).toContain("cargo test --locked")
    })
})

describe("conferência do instalador", () => {
    function pe(machine: number) {
        const bytes = Buffer.alloc(0x100)
        bytes.write("MZ")
        bytes.writeUInt32LE(0x80, 0x3c)
        bytes.write("PE\0\0", 0x80, "latin1")
        bytes.writeUInt16LE(machine, 0x84)
        return bytes
    }

    it("lê a arquitetura e recusa arquivo vazio ou corrompido", () => {
        expect(machineOf(pe(0x8664))).toBe(X64)
        expect(machineOf(pe(0x14c))).not.toBe(X64)
        expect(() => machineOf(Buffer.alloc(0))).toThrow()
        expect(() => machineOf(pe(0x8664).fill(0, 0x80, 0x84))).toThrow()
    })

    it("a configuração padrão é a de teste, com atualização assinada e sem volta de versão", () => {
        const expected = { channel: "teste", version: "0.4.0", product: "Dndicas Desktop Teste", executable: "dndicas-desktop.exe", installer: "Dndicas Desktop Teste_0.4.0_x64-setup.exe" }
        expect(expectedInstall(tauri, cargo)).toEqual(expected)
        expect(expectedInstall(tauri, cargo, tauriOverlay("beta", "0.3.0-beta.1"))).toMatchObject({ channel: "beta", version: "0.3.0-beta.1", installer: "Dndicas Desktop Beta_0.3.0-beta.1_x64-setup.exe" })
        expect(() => expectedInstall({ ...tauri, version: "9.9.9" }, cargo)).toThrow(/diverge/)
        expect(() => expectedInstall({ ...tauri, identifier: "br.com.dndicas.desktop" }, cargo)).toThrow(/de teste/)
        expect(() => expectedInstall(tauri, cargo, { ...tauriOverlay("estavel", "0.2.0"), productName: "Dndicas Desktop Beta" })).toThrow(/mesmo canal/)
        for (const updater of [undefined, { pubkey: "" }, { pubkey: "", requireSignedVersion: true, allowDowngrades: true }, { pubkey: "", requireSignedVersion: true, dangerousInsecureTransportProtocol: true }]) {
            expect(() => expectedInstall({ ...tauri, plugins: { updater } }, cargo)).toThrow(/atualizador/)
        }
        expect(() => expectedInstall({ ...tauri, bundle: { ...tauri.bundle, createUpdaterArtifacts: true } }, cargo)).toThrow(/não assina/)
        expect(() => expectedInstall({ ...tauri, bundle: { ...tauri.bundle, windows: {} } }, cargo)).toThrow(/anteriores/)
    })
})
