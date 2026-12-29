import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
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

    it("o instalador só sai criptografado", () => {
        const uploads = workflow.split("\n      - name: ").filter((part) => part.includes("upload-artifact"))
        expect(uploads.map((part) => /path: (.+)/.exec(part)![1])).toEqual(["desktop-report", "desktop-protected/instalador.cms"])
        expect(step("Guardar o instalador criptografado")).toContain("if: steps.protect.outputs.ready == 'true'")
        expect(readFileSync("scripts/desktop/verify.mjs", "utf8")).not.toMatch(/copyFile|cpSync/)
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

    it("a versão de teste tem identidade própria e não leva atualizador", () => {
        expect(expectedInstall(tauri, cargo)).toEqual({ version: "0.1.0", product: "Dndicas Desktop Teste", executable: "dndicas-desktop.exe", installer: "Dndicas Desktop Teste_0.1.0_x64-setup.exe" })
        expect(() => expectedInstall({ ...tauri, version: "9.9.9" }, cargo)).toThrow(/diverge/)
        expect(() => expectedInstall({ ...tauri, identifier: "br.com.dndicas.desktop" }, cargo)).toThrow(/próprios/)
        expect(() => expectedInstall({ ...tauri, plugins: { updater: {} } }, cargo)).toThrow(/atualizador/)
    })
})
