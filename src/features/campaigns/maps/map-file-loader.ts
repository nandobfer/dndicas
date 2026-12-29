import { canStoreMaps, readPublishedMap, type PublishedMap } from "@/features/desktop/map-cache"
import type { CachedMapKind } from "@/features/desktop/cache-contract"
import type { Scope } from "../engine/resources"

/** De onde vêm os arquivos de uma abertura. */
export type MapFiles = {
    read: (kind: CachedMapKind, signal: AbortSignal, confirmed?: (tag: string) => void) => Promise<HTMLImageElement>
    /** A própria leitura do original confirma o acesso e o arquivo: as regiões guardadas não precisam de outro pedido. */
    readonly confirms: boolean
}

/** Decodificação do próprio navegador, com a orientação EXIF aplicada. Cancelar solta o arquivo e os pixels. */
async function decode(url: string, signal: AbortSignal) {
    const img = new Image()
    signal.addEventListener("abort", () => img.removeAttribute("src"), { once: true })
    img.src = url
    await img.decode()
    return img
}

/** `published` só existe na mesa. No aplicativo, os arquivos dela passam pelo cache local; no resto, valem o navegador e o cache HTTP dele. */
export function mapFiles(file: { image: string; thumbnail?: string }, scope: Scope, published?: PublishedMap): MapFiles {
    const urlOf = (kind: CachedMapKind) => (kind === "image" ? file.image : file.thumbnail!)
    if (!published || !canStoreMaps()) return { confirms: false, read: (kind, signal) => decode(urlOf(kind), signal) }
    return {
        confirms: true,
        read: (kind, signal, confirmed) =>
            readPublishedMap(published, {
                kind,
                url: urlOf(kind),
                signal,
                confirmed,
                current: () => scope.current && scope.open,
                async decode(bytes) {
                    const url = URL.createObjectURL(bytes)
                    try {
                        return await decode(url, signal)
                    } finally {
                        URL.revokeObjectURL(url)
                    }
                },
                hold: (bytes) => scope.track("image", bytes)?.release ?? (() => {}),
            }),
    }
}
