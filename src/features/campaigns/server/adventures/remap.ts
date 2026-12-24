import { createHash } from "node:crypto"
import { Types } from "mongoose"
import { idsIn, swapIds, swapText, type IdMap } from "../../adventures/refs"

/**
 * Ids do destino (DND-146): saem da cópia e do id de origem, então repetir uma etapa grava no mesmo lugar. O que já está no destino usa o id
 * que tem lá.
 */
const digest = (copyId: string, id: string) => createHash("sha256").update(`${copyId}:${id}`).digest("hex")

export function derive(copyId: string, id: string): string {
    const hash = digest(copyId, id)
    // Os primeiros dígitos de um ObjectId são a data: mantidos, a ordem de criação continua a mesma.
    if (id.length === 24) return id.slice(0, 8).toLowerCase() + hash.slice(0, 16)
    const variant = ((parseInt(hash[16]!, 16) & 3) | 8).toString(16)
    return [hash.slice(0, 8), hash.slice(8, 12), `4${hash.slice(13, 16)}`, variant + hash.slice(17, 20), hash.slice(20, 32)].join("-")
}

export interface Remap {
    ids: IdMap
    /** Id de um documento inteiro: também os compostos (`<versão>:<ordem>`) e os que são um resumo do conteúdo. */
    docId<T>(id: T): T
    doc<T extends object>(value: T): T
    key(key: string): string
}
/**
 * `own`: ids da origem. `reused`: os que já têm par no destino. Um UUID é sempre interno a uma campanha (o catálogo usa ObjectId), então é
 * trocado mesmo quando é só o id de uma linha. `kept`: arquivos que já têm chave nesta cópia. `round`: separa as chaves novas das que já foram
 * mandadas apagar.
 */
export function createRemap({ copyId, sourceId, targetId, own, reused, kept = new Map(), round = 0 }: { copyId: string; sourceId: string; targetId: string; own: ReadonlySet<string>; reused: ReadonlyMap<string, string>; kept?: ReadonlyMap<string, string>; round?: number }): Remap {
    const swap = (id: string) => (id === sourceId ? targetId : (reused.get(id) ?? derive(copyId, id)))
    const ids: IdMap = { get: (id) => (id === sourceId || id.length === 36 || own.has(id) ? swap(id) : undefined) }
    // Numa chave de arquivo, todo id é de uma campanha, mesmo o de uma imagem que já não existe.
    const all: IdMap = { get: (id) => (id === sourceId ? targetId : derive(copyId, id)) }
    const hex = (id: string) => new Types.ObjectId(id)
    return {
        ids,
        docId: (id) => {
            const next = swapIds(id, ids, hex)
            return typeof next === "string" && !idsIn(next).length ? (digest(copyId, next) as typeof id) : next
        },
        doc: (value) => swapIds(value, ids, hex),
        key: (key) => {
            const same = kept.get(key)
            if (same) return same
            const next = key.includes(sourceId) ? swapText(key, all) : `campaigns/${targetId}/copies/${digest(copyId, key)}`
            return round ? `${next}-r${round}` : next
        },
    }
}
