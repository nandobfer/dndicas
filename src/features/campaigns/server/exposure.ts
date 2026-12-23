import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { Maps, MapAssets, MapVersions } from "../models/maps"
import { Assets } from "../models/media"
import { publicationStamp } from "../scenes/publish"

/**
 * O arquivo do mapa vai inteiro para o jogador (DND-107): o que está impresso nele aparece. Um mapa marcado como "Só mestre" só é
 * publicado com a confirmação do mestre (DND-136). Sem marca, ninguém conferiu, e a publicação segue como sempre.
 *
 * `publication` é o que a tela mostrou ao pedir a confirmação (`publicationStamp`). A confirmação só vale para aquilo: um andar que
 * trocou de mapa ou de marca desde então pede outra.
 */
export async function requireExposed(campaignId: string, floors: readonly { sceneId: string; mapVersionId: string }[], { confirmed, publication }: { confirmed?: boolean; publication?: string | null }, session: ClientSession) {
    const versions = await MapVersions.find({ campaignId, _id: { $in: floors.map((floor) => floor.mapVersionId) } }).select("mapId assetId").session(session).lean()
    const assets = await MapAssets.find({ campaignId, _id: { $in: versions.map((v) => v.assetId) } }).select("exposure").session(session).lean()
    if (publication) {
        const exposures = new Map(assets.map((row) => [String(row._id), row.exposure]))
        const byVersion = new Map(versions.map((v) => [String(v._id), exposures.get(v.assetId)]))
        if (publicationStamp(floors.map(({ sceneId, mapVersionId }) => ({ id: sceneId, mapVersionId, exposure: byVersion.get(mapVersionId) }))) !== publication)
            throw new DomainError(409, "O que vai para a mesa mudou depois que esta janela abriu. Confira de novo antes de publicar.", "PUBLICATION_CHANGED")
        if (confirmed) return
    }
    const secret = assets.filter((row) => row.exposure === "master")
    if (!secret.length) return
    const ids = new Set(secret.map((row) => String(row._id)))
    const maps = await Maps.find({ campaignId, _id: { $in: versions.filter((v) => ids.has(v.assetId)).map((v) => v.mapId) } }).select("name").session(session).lean()
    const names = maps.map((map) => `“${map.name}”`).join(", ")
    throw new DomainError(409, `${names} ${maps.length > 1 ? "estão marcados" : "está marcado"} como “Só mestre”. Confirme para mostrar a imagem inteira aos jogadores.`, "MASTER_ONLY")
}

/**
 * Uma imagem "Só mestre" não chega aos jogadores pelo diário. `known`: as que eles já viam, que não impedem salvar nem ocultar outro
 * trecho. A recusa é 400, como as da limpeza do texto: numa mudança que não veio do mestre, os jogadores continuam com o texto anterior.
 */
export async function requireSharedImages(campaignId: string, images: readonly string[] = [], known: readonly string[] = [], session: ClientSession) {
    const ids = images.filter((id) => !known.includes(id))
    const image = ids.length ? await Assets.findOne({ campaignId, _id: { $in: ids }, exposure: "master" }).select("name").session(session).lean() : null
    if (image) throw new DomainError(400, `“${image.name}” está marcada como “Só mestre”. Tire a imagem da entrada, libere-a na biblioteca ou deixe a entrada só para o mestre.`, "MASTER_ONLY")
}
