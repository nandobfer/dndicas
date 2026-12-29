import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { EngineFailure, type EngineCore } from "../contracts"
import { manifestFile } from "../manifest"
import { createWasmCore } from "../wasm-adapter"

const published = () => join(process.cwd(), "public", "engine")
let compiled: Promise<WebAssembly.Module> | undefined

async function compile(folder: string) {
    try {
        const file = manifestFile(JSON.parse(await readFile(join(folder, "manifest.json"), "utf8")))
        return await WebAssembly.compile(new Uint8Array(await readFile(join(folder, file))))
    } catch (error) {
        throw error instanceof EngineFailure ? error : new EngineFailure("artifact", { cause: error })
    }
}

/**
 * Núcleo Rust no Node, do mesmo arquivo que o navegador baixa. O código é lido e compilado uma vez por processo; cada chamada liga uma
 * instância nova, com memória própria. Sempre rejeita com `EngineFailure`.
 */
export async function loadServerCore(folder = published()): Promise<EngineCore> {
    const pending = (compiled ??= compile(folder))
    try {
        return createWasmCore((await WebAssembly.instantiate(await pending, {})).exports)
    } catch (error) {
        // O arquivo pode ter faltado só naquele momento: a próxima sala tenta de novo.
        if (compiled === pending) compiled = undefined
        throw error instanceof EngineFailure ? error : new EngineFailure("artifact", { cause: error })
    }
}
