import type { ClientSession } from "mongoose"
import { fingerprint } from "../../battlemaps/alignment"
import { wallsOf } from "../../barriers/geometry"
import { graph as graphSchema, type Graph } from "../../barriers/schema"
import { validateBarrierGraph } from "../../barriers/graph"
import { Versions } from "../../models/battlemaps"
import { MapVersions } from "../../models/maps"

/**
 * Geometria aprovada e salva pelo battlemap para uma versão de mapa (DND-117). A versão do mapa guarda só arte e grade;
 * o grafo fica no último salvamento do rascunho que criou (ou detectou) aquela versão com a mesma arte. Uso exclusivo
 * do servidor, em fluxos do mestre: o grafo inclui portas secretas.
 */
export async function savedGeometry(
    campaignId: string,
    owner: string,
    mapVersionId: string,
    session: ClientSession | null = null,
): Promise<Graph | undefined> {
    const version = await MapVersions.findOne({ campaignId, _id: mapVersionId }).select("assetId").session(session).lean()
    if (!version?.assetId) return undefined
    const entry = await Versions.findOne({
        campaignId,
        owner,
        "data.versionId": mapVersionId,
        "data.lastSaved.asset": version.assetId,
    })
        .sort({ createdAt: -1, revision: -1 })
        .select("data.lastSaved.graph")
        .session(session)
        .lean()
    const saved = entry?.data?.lastSaved?.graph
    if (!saved) return undefined
    const parsed = graphSchema.safeParse(structuredClone(saved))
    if (!parsed.success || !validateBarrierGraph(parsed.data) || !parsed.data.walls.length) return undefined
    // A iluminação ambiente é da cena, não do mapa.
    delete parsed.data.ambient
    return parsed.data
}

/** A geometria salva tem algum segmento ainda ausente do grafo da cena. */
export function missingFrom(current: Graph, saved: Graph) {
    const present = new Set([...wallsOf(current).values()].map(fingerprint))
    return [...wallsOf(saved).values()].some((s) => !present.has(fingerprint(s)))
}
