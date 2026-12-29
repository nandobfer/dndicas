/**
 * Compila o motor Meridiano e publica em `public/engine` o binário, nomeado pelo conteúdo, com o manifesto que a mesa lê.
 *
 *   node scripts/engine/build-wasm.mjs                      compila e empacota
 *   node scripts/engine/build-wasm.mjs --from <arquivo>     só empacota (o Dockerfile compila em outro estágio, sem Node)
 */
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
/** Na ordem dos códigos do binário, como em `src/features/vtt-engine/contracts.ts`. */
const capabilities = ["grid", "measurement", "collision", "map", "movement", "light", "sight", "fog", "compose"]

/** Confere o binário e devolve o que o manifesto diz dele. Lança se ele não puder ir para a página. */
export function describe(bytes) {
    const module = new WebAssembly.Module(bytes)
    const imports = WebAssembly.Module.imports(module)
    if (imports.length) throw new Error(`O binário pede importações: ${imports.map((i) => `${i.module}.${i.name}`).join(", ")}`)
    const { exports } = new WebAssembly.Instance(module, {})
    for (const name of ["meridiano_abi", "meridiano_version", "meridiano_capability"])
        if (typeof exports[name] !== "function") throw new Error(`Falta a função ${name}`)
    const version = exports.meridiano_version()
    return {
        name: "meridiano",
        version: `${version >>> 16}.${(version >>> 8) & 255}.${version & 255}`,
        abi: exports.meridiano_abi(),
        capabilities: Object.fromEntries(capabilities.map((name, code) => [name, exports.meridiano_capability(code)])),
        file: `meridiano.${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}.wasm`,
    }
}

export function pack(source, out = join(root, "public/engine")) {
    const bytes = readFileSync(source),
        manifest = describe(bytes)
    mkdirSync(out, { recursive: true })
    for (const old of readdirSync(out)) if (/^meridiano\..*\.wasm$/.test(old)) rmSync(join(out, old))
    writeFileSync(join(out, manifest.file), bytes)
    writeFileSync(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 4)}\n`)
    return { ...manifest, bytes: bytes.length }
}

function compile() {
    const cwd = join(root, "engine"),
        args = ["build", "--locked", "--release", "--package", "meridiano-wasm", "--target", "wasm32-unknown-unknown"],
        { status, error } = spawnSync("cargo", args, { cwd, stdio: "inherit" })
    if (error || status) throw new Error(error?.message ?? "A compilação falhou. O alvo é instalado com: rustup target add wasm32-unknown-unknown")
    return join(cwd, "target/wasm32-unknown-unknown/release/meridiano_wasm.wasm")
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const from = process.argv.indexOf("--from")
    if (from > 0 && !process.argv[from + 1]) throw new Error("Informe o arquivo depois de --from")
    console.log(pack(from > 0 ? resolve(process.argv[from + 1]) : compile()))
}
