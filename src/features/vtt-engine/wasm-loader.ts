import { withBasePath } from "@/lib/base-path"
import { ENGINE_ABI, EngineFailure, type EngineCore } from "./contracts"
import { createWasmCore } from "./wasm-adapter"

/** Prazo do carregamento inteiro. Até lá a mesa segue no motor clássico. */
export const LOAD_TIMEOUT = 15_000
const base = "/engine"

async function download(path: string, signal: AbortSignal, cache?: RequestCache) {
    const response = await fetch(withBasePath(`${base}/${path}`), { signal, cache, credentials: "same-origin" }).catch((error) => {
        throw new EngineFailure("network", { cause: error })
    })
    if (!response.ok) throw new EngineFailure(response.status === 404 ? "artifact" : "network")
    return response
}

/** Nome do binário publicado. Lido de novo a cada carregamento: depois de uma atualização, o arquivo antigo já não existe. */
async function manifest(signal: AbortSignal) {
    const response = await download("manifest.json", signal, "no-cache")
    const data: unknown = await response.json().catch(() => null)
    const { abi, file } = (data ?? {}) as { abi?: unknown; file?: unknown }
    if (typeof abi !== "number" || typeof file !== "string" || !/^meridiano\.[0-9a-f]{16}\.wasm$/.test(file)) throw new EngineFailure("artifact")
    if (abi !== ENGINE_ABI) throw new EngineFailure("version")
    return file
}

async function instantiate(response: Response) {
    try {
        // O modo progressivo exige o tipo certo no cabeçalho, que um proxy pode trocar.
        const streams = typeof WebAssembly.instantiateStreaming === "function" && response.headers.get("content-type")?.startsWith("application/wasm")
        const { instance } = streams ? await WebAssembly.instantiateStreaming(response, {}) : await WebAssembly.instantiate(await response.arrayBuffer(), {})
        return instance
    } catch (error) {
        throw new EngineFailure("artifact", { cause: error })
    }
}

/** Baixa, confere e liga o núcleo Rust. Sempre rejeita com `EngineFailure`. */
export async function loadWasmCore(): Promise<EngineCore> {
    if (typeof WebAssembly !== "object") throw new EngineFailure("unsupported")
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            reject(new EngineFailure("timeout"))
            abort.abort()
        }, LOAD_TIMEOUT)
    })
    const load = async () => {
        const file = await manifest(abort.signal)
        return createWasmCore((await instantiate(await download(file, abort.signal))).exports)
    }
    try {
        return await Promise.race([load(), late])
    } catch (error) {
        throw error instanceof EngineFailure ? error : new EngineFailure("artifact", { cause: error })
    } finally {
        clearTimeout(timer)
    }
}
