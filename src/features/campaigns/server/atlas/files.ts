import { getFileObject } from "@/lib/storage/s3"
import type { JournalViewer } from "../journal/visibility"
import { imageKey, placeMissing } from "./view"

const headers = (type: string) => ({ "Content-Type": type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" })

/** A imagem de um lugar. O acesso e a versão são conferidos de novo com o arquivo já aberto: quem o perdeu nesse meio-tempo não recebe nada. */
export async function placeImage(viewer: JournalViewer, nodeId: string, ref: string | null, thumbnail: boolean, recheck: () => Promise<JournalViewer>) {
    const { key, type } = await imageKey(viewer, nodeId, ref, thumbnail)
    const object = await getFileObject(key)
    try {
        if ((await imageKey(await recheck(), nodeId, ref, thumbnail)).key !== key) throw new Error("A imagem mudou durante a leitura.")
    } catch {
        await object.body?.cancel().catch(() => undefined)
        throw placeMissing()
    }
    return new Response(object.body, { headers: headers(type) })
}
