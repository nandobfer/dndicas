import { Maps, MapAssets, MapVersions } from "../../models/maps"
import { materials, parts, versions } from "../../models/materials"
import { Assets } from "../../models/media"
import { sessionBlocks } from "../../models/session-prep"
import { candidatesOf, type Candidate } from "../../scene-prep/candidates"
import type { Exposure } from "../../scene-prep/constants"
import { LISTED } from "../materials/queries"
import type { PlaceNode } from "./access"

/** O que a campanha tem para uma cena (DND-136), sem IA: mapas, páginas com imagem descrita na leitura e a biblioteca. */
export async function findCandidates(campaignId: string, { node }: Pick<PlaceNode, "node">): Promise<Candidate[]> {
    const [maps, media, docs, blocks] = await Promise.all([
        Maps.find({ campaignId, status: "active" }).select("name currentVersionId").sort({ updatedAt: -1 }).limit(300).lean(),
        Assets.find({ campaignId, status: "ready", mime: { $in: ["image/png", "image/jpeg", "image/webp"] } }).select("name exposure").sort({ _id: -1 }).limit(500).lean(),
        materials().find({ campaignId, movedTo: { $exists: false } }, { projection: { title: 1, current: 1, priority: 1 } }).toArray(),
        sessionBlocks().find({ campaignId, sceneId: node.id, removed: false }, { projection: { trace: 1 } }).toArray(),
    ])
    const mapVersions = await MapVersions.find({ campaignId, _id: { $in: maps.map((map) => map.currentVersionId) } }).select("version assetId").lean()
    const secrets = await MapAssets.find({ campaignId, _id: { $in: mapVersions.map((row) => row.assetId) }, exposure: { $exists: true } }).select("exposure").lean()
    const exposures = new Map(secrets.map((row) => [String(row._id), row.exposure ?? null]))
    const byVersion = new Map(mapVersions.map((row) => [String(row._id), row]))

    const current = docs.length ? await versions().find({ campaignId, $or: docs.map((doc) => ({ material: doc._id, version: doc.current })), kind: { $in: ["pdf", "image"] }, ...LISTED }, { projection: { material: 1, version: 1 } }).toArray() : []
    const owners = new Map(current.map((row) => [row._id, row]))
    const titles = new Map(docs.map((doc) => [doc._id, doc]))
    // As que têm mapa entram antes: uma campanha grande não pode deixá-las de fora do limite.
    const pages = current.length
        ? await parts().find({ campaignId, version: { $in: current.map((row) => row._id) }, "visual.description": { $exists: true } }, { projection: { version: 1, n: 1, label: 1, visual: 1 } }).sort({ "visual.map": -1, _id: 1 }).limit(2000).toArray()
        : []

    return candidatesOf(
        {
            title: node.title,
            summary: node.summary,
            cited: blocks.flatMap((block) => (block.trace ?? []).flatMap((row) => row.sources.map(({ materialId, version, part }) => ({ materialId, version, part })))),
            imageId: node.imageId ?? null,
        },
        {
            maps: maps.flatMap((map) => {
                const version = byVersion.get(map.currentVersionId)
                return version ? [{ id: String(map._id), versionId: map.currentVersionId, version: version.version, name: map.name, exposure: exposures.get(version.assetId) ?? null }] : []
            }),
            pages: pages.flatMap((page) => {
                const owner = owners.get(page.version)
                const doc = titles.get(owner?.material ?? "")
                return owner && doc ? [{ materialId: doc._id, version: owner.version!, page: page.n, title: doc.title, label: page.label, description: page.visual!.description, map: page.visual!.map, high: doc.priority === "high" }] : []
            }),
            media: media.map((row) => ({ id: String(row._id), name: row.name, exposure: (row.exposure as Exposure | undefined) ?? null })),
        },
    )
}
