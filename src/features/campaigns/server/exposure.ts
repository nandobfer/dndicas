import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { Maps, MapAssets, MapVersions } from "../models/maps"

/**
 * O arquivo do mapa vai inteiro para o jogador (DND-107): o que está impresso nele aparece. Um mapa marcado como "Só mestre" só é
 * publicado com a confirmação do mestre (DND-136). Sem marca, ninguém conferiu, e a publicação segue como sempre.
 */
export async function requireExposed(campaignId: string, versionIds: string[], confirmed: boolean, session: ClientSession) {
    if (confirmed) return
    const versions = await MapVersions.find({ campaignId, _id: { $in: versionIds } }).select("mapId assetId").session(session).lean()
    const secret = await MapAssets.find({ campaignId, _id: { $in: versions.map((v) => v.assetId) }, exposure: "master" }).select("_id").session(session).lean()
    if (!secret.length) return
    const ids = new Set(secret.map((row) => String(row._id)))
    const maps = await Maps.find({ campaignId, _id: { $in: versions.filter((v) => ids.has(v.assetId)).map((v) => v.mapId) } }).select("name").session(session).lean()
    const names = maps.map((map) => `“${map.name}”`).join(", ")
    throw new DomainError(409, `${names} ${maps.length > 1 ? "estão marcados" : "está marcado"} como “Só mestre”. Confirme para mostrar a imagem inteira aos jogadores.`, "MASTER_ONLY")
}
