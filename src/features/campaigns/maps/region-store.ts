import { Rank, type Scope, type TableResources } from "../engine/resources"
import type { Block, Ready } from "./region-cache"
import type { Dimensions } from "./schema"

/** Mapas guardados ao mesmo tempo. */
const MAPS = 3
type Kept<T extends Block> = Dimensions & { tag: string; scope: Scope; blocks: Set<Ready<T>> }

/** `ETag` do arquivo que o navegador acabou de ler, sem voltar à rede. Sem a cópia dele, o mapa não é guardado. */
export async function tagOf(url: string, signal: AbortSignal) {
    try {
        const reply = await fetch(url, { cache: "only-if-cached", mode: "same-origin", signal })
        void reply.body?.cancel().catch(() => {})
        return reply.ok ? (reply.headers.get("etag") ?? undefined) : undefined
    } catch {
        return undefined
    }
}
/**
 * Pergunta ao servidor se esta pessoa ainda pode abrir o mapa e se ele é o mesmo arquivo. Só o 304 confirma: a rota confere o acesso antes
 * de responder, e o endereço novo da cena não importa, porque o `ETag` identifica o arquivo.
 */
export async function confirmTag(url: string, tag: string, signal: AbortSignal) {
    try {
        const reply = await fetch(url, { cache: "no-store", credentials: "same-origin", headers: { "If-None-Match": tag }, signal })
        void reply.body?.cancel().catch(() => {})
        return reply.status === 304
    } catch {
        return false
    }
}

/** Regiões prontas dos últimos mapas da mesa, para a volta rápida. São as primeiras a sair quando outra coisa precisa do lugar. */
export class RegionStore<T extends Block = ImageBitmap> {
    private readonly maps = new Map<string, Kept<T>>()
    constructor(private readonly resources: TableResources) {
        resources.onForget(() => this.clear())
    }
    /** O que há guardado desta cena, ainda sem confirmação. */
    tag(key: string, { width, height }: Dimensions) {
        const kept = this.maps.get(key)
        return kept?.width === width && kept.height === height ? kept.tag : undefined
    }
    /** Recebe as regiões de um mapa que fechou. Metade do orçamento é o teto. */
    keep(key: string, tag: string, { width, height }: Dimensions, ready: Ready<T>[]) {
        this.drop(key)
        if (!ready.length) return
        const scope = this.resources.scope(Rank.idle),
            blocks = new Set<Ready<T>>()
        this.maps.set(key, { width, height, tag, scope, blocks })
        const limit = this.resources.budget.bytes / 2
        let bytes = 0
        for (const block of ready) {
            const { item, image } = block
            const drop = () => {
                blocks.delete(block)
                image.close()
                if (!blocks.size && this.maps.get(key)?.blocks === blocks) this.drop(key)
            }
            if (bytes + item.bytes > limit) {
                this.resources.release(item)
                image.close()
            } else if (this.resources.transfer(item, scope, "kept", Rank.idle, drop)) {
                bytes += item.bytes
                blocks.add(block)
            } else image.close()
        }
        const held = () => [...this.maps.values()].reduce((sum, map) => sum + [...map.blocks].reduce((n, { item }) => n + item.bytes, 0), 0)
        while (this.maps.size > MAPS || (this.maps.size > 1 && held() > limit)) this.drop(this.maps.keys().next().value!)
        if (!blocks.size) this.drop(key)
    }
    /** Entrega as regiões confirmadas a quem abriu o mapa. Quem recebe passa a ser o dono. */
    take(key: string, tag: string) {
        const kept = this.maps.get(key)
        if (kept?.tag !== tag) return
        this.maps.delete(key)
        return { blocks: [...kept.blocks], done: () => kept.scope.close() }
    }
    drop(key: string) {
        const kept = this.maps.get(key)
        this.maps.delete(key)
        kept?.scope.close()
    }
    clear() {
        for (const key of [...this.maps.keys()]) this.drop(key)
    }
}
