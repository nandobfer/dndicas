import { createHmac } from "node:crypto"
import { DomainError } from "@/lib/api/route"
import { MAP_CACHE_HEADER, MAP_KEY_HEADER } from "@/features/desktop/cache-contract"

/** Quem abre o arquivo, já conferido pelo servidor. */
type Reader = { id: string; actor: string; real?: string; member: string; owner: boolean; access: number }
type Shown = { sceneId: string; imageRevision?: number | null }

/** Quem pediu continua com acesso, mas a cena, o andar ou a publicação já são outros. Não é perda de acesso: o aplicativo não apaga nada. */
export const outdated = () => new DomainError(409, "A mesa mudou. Atualize a cena.", "MAP_OUTDATED")

/** O que o aplicativo espera abrir, ou `undefined` num pedido comum. */
export function expectedMap(req: Pick<Request, "headers">) {
    const header = req.headers.get(MAP_CACHE_HEADER)
    if (header === null) return
    const [, scene, revision] = /^([a-f0-9]{24}):(\d{1,15})$/.exec(header) ?? []
    if (!scene) throw outdated()
    return { sceneId: scene, imageRevision: Number(revision) }
}
export const sameMap = (expected: Shown, scene: Shown) => expected.sceneId === scene.sceneId && expected.imageRevision === scene.imageRevision

/**
 * Chave do arquivo no disco do aplicativo. Só serve para esta pessoa, neste vínculo e com este acesso: mudou um deles, a cópia antiga não
 * abre mais. Em simulação do Perfix não há chave, e nada é guardado nem aproveitado.
 */
function keyFor({ id, actor, real = actor, member, owner, access }: Reader, sceneId: string, file: string) {
    const secret = process.env.AUTH_SECRET?.trim() || process.env.NEXTAUTH_SECRET?.trim()
    if (!secret || real !== actor) return
    return createHmac("sha256", secret)
        .update(`map-cache:v1:${JSON.stringify([actor, id, member, owner, access, sceneId, file])}`)
        .digest("base64")
}
/** Só chame depois da última conferência de acesso. */
export function withKey(headers: Record<string, string>, reader: Reader, sceneId: string, file: string) {
    const key = keyFor(reader, sceneId, file)
    return { ...headers, Vary: `${headers.Vary}, ${MAP_CACHE_HEADER}`, ...(key ? { [MAP_KEY_HEADER]: key } : {}) }
}
