import { ENGINE_ABI, EngineFailure } from "./contracts"

/** Nome do binário publicado, tirado do conteúdo de `manifest.json`. Recusa outra versão do contrato e nome fora do padrão. */
export function manifestFile(data: unknown) {
    const { abi, file } = (data ?? {}) as { abi?: unknown; file?: unknown }
    if (typeof abi !== "number" || typeof file !== "string" || !/^meridiano\.[0-9a-f]{16}\.wasm$/.test(file)) throw new EngineFailure("artifact")
    if (abi !== ENGINE_ABI) throw new EngineFailure("version")
    return file
}
