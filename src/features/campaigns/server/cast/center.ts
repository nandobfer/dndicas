import type { MapAssets as Assets, MapVersions as Versions } from "../../models/maps"
import type { Point } from "../../maps/geometry"

/** Meio do mapa da cena, onde o elenco entra até o mestre o posicionar. */
export async function gridCenter(campaignId: string, scene: { mapVersionId?: string | null; grid: { x: number; y: number } }, { MapVersions, MapAssets }: { MapVersions: typeof Versions; MapAssets: typeof Assets }): Promise<Point> {
    const version = scene.mapVersionId ? await MapVersions.findOne({ campaignId, _id: scene.mapVersionId }).select({ assetId: 1 }).lean() : null
    const map = version && (await MapAssets.findOne({ campaignId, _id: version.assetId }).select({ width: 1, height: 1 }).lean())
    return map ? { x: map.width / 2, y: map.height / 2 } : { x: scene.grid.x, y: scene.grid.y }
}
