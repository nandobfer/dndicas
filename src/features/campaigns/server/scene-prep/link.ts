import { createHash } from "node:crypto"
import mongoose from "mongoose"
import { DomainError } from "@/lib/api/route"
import { MemberModel } from "../../models"
import { Maps, MapAssets, MapVersions } from "../../models/maps"
import { Assets } from "../../models/media"
import { SceneOperations, Scenes } from "../../models/scenes"
import { scenePreps } from "../../models/scene-prep"
import { sourceKey } from "../../scene-prep/candidates"
import { needsImage, needsMap } from "../../scene-prep/constants"
import { sameGeometry } from "../../scene-prep/edit"
import type { LinkInput } from "../../scene-prep/schema"
import { missing, requireCampaignOwner } from "../access"
import { loadBarriers } from "../barrier-scenes"
import { requestDistribution } from "../cast/distribution/request"
import type { Master } from "../materials/access"
import { snapshot } from "../maps"
import { calibrated, runSceneCommand } from "../scenes"
import { linkResources } from "../session-prep/edit"
import { placeConflict, placeNode, placeRunning } from "./access"
import { groundOf, markPlace } from "./ground"
import { auditPlace, notifyPlaces } from "./realtime"

/**
 * Troca só a imagem do mapa de uma cena privada, com as paredes, as portas e a luz dela (DND-136). Vai para a preparação da cena:
 * a mesa publicada não muda até o mestre ativar de novo, e a troca pode ser desfeita em Paredes e portas. `from`: a versão cujas
 * coordenadas quem chama já comparou com a nova.
 */
export async function swapSceneMap({ campaignId, actor, sceneId, mapId, from, versionId, operation }: { campaignId: string; actor: string; sceneId: string; mapId: string; from: string; versionId: string; operation: string }): Promise<boolean> {
    const { writePrivateBarrier } = await import("../barriers")
    return mongoose.connection.transaction(async (session) => {
        const campaign = await requireCampaignOwner(campaignId, actor, session)
        const [scene, member] = await Promise.all([Scenes.findOne({ campaignId, _id: sceneId }).session(session), MemberModel.findOne({ campaignId, userId: actor, status: "joined", role: "owner" }).select("_id").session(session).lean()])
        if (!scene || !member) throw missing()
        if (scene.mapVersionId === versionId) return false
        if (scene.mapVersionId !== from) throw new DomainError(409, "O mapa desta cena mudou em outra janela. Confira a cena e tente de novo.", "REVISION_CONFLICT")
        const grid = await calibrated(campaignId, mapId, versionId, true, session)
        const row = await loadBarriers({ campaignId, sceneId }, session)
        const maps = { before: { mapId: scene.mapId, mapVersionId: scene.mapVersionId, grid: scene.grid }, after: { mapId, mapVersionId: versionId, grid } }
        scene.set(maps.after)
        const who = { campaignId, sceneId, actor, memberId: String(member._id), version: -1 }
        await writePrivateBarrier({
            campaign,
            scene,
            who,
            maps,
            cmd: { action: "replace", stamp: row.draftStamp ?? row.stamp, graph: row.draft ?? row.live },
            operation,
            signature: createHash("sha256").update(JSON.stringify([who, "image", versionId])).digest("hex"),
            session,
        })
        return true
    })
}

/** A imagem de onde vêm as coordenadas de uma versão: uma cobertura (`kept`) continua nas da versão que ela cobriu. */
async function frameOf(campaignId: string, versionId: string) {
    for (let id = versionId; ; ) {
        const version = await MapVersions.findOne({ campaignId, _id: id }).select("assetId").lean()
        const asset = version && (await MapAssets.findOne({ campaignId, _id: version.assetId }).select("width height origin").lean())
        if (!asset) return null
        if (!asset.origin?.kept) return asset
        id = asset.origin.kept
    }
}
/** Um ponto cai no mesmo lugar nas duas versões. As medidas não bastam: um giro de 180° as mantém e leva cada parede para o outro lado. */
export async function sameCoordinates(campaignId: string, a: string, b: string): Promise<boolean> {
    const [first, second] = await Promise.all([frameOf(campaignId, a), frameOf(campaignId, b)])
    if (!first || !second) return false
    if (String(first._id) === String(second._id)) return true
    return !!first.origin && !!second.origin && sourceKey(first.origin.source) === sourceKey(second.origin.source) && sameGeometry(first.origin.edit, second.origin.edit) && first.width === second.width && first.height === second.height
}

/**
 * Liga ao roteiro o que a preparação produziu: a cena da mesa, a imagem de ambientação ou as duas, numa só mudança do plano. A cena
 * nasce privada, e o mapa ativo da mesa não muda.
 */
export async function linkPlace(master: Master, sceneId: string, revision: number, { name, replace, seen }: LinkInput) {
    const { campaignId, userId } = master
    const doc = await scenePreps().findOne({ _id: sceneId, campaignId })
    if (!doc || doc.revision !== revision) throw placeConflict()
    if (doc.tasks.length) throw placeRunning()
    if (!doc.kind || doc.kind === "none" || doc.image.state !== "done") throw new DomainError(409, "Prepare a imagem antes de ligar o lugar ao roteiro.")
    const { node, sessionId, planRevision } = await placeNode(campaignId, sceneId, { open: true })
    // Antes de criar ou trocar qualquer coisa: a resposta do mestre vale para o vínculo que ele viu, e não para um que chegou depois.
    if (planRevision !== seen.planRevision || (node.sceneId ?? null) !== seen.sceneId) throw new DomainError(409, "O roteiro mudou em outra janela. Confira qual cena está ligada e tente de novo.", "REVISION_CONFLICT")
    const unchecked = () => new DomainError(409, "Confira o que os jogadores podem ver antes de ligar o lugar ao roteiro.", "UNCHECKED")
    const changes: { sceneId?: string; imageId?: string } = {}

    if (needsImage(doc.kind)) {
        const asset = await Assets.findOne({ campaignId, _id: doc.image.assetId, status: "ready" }).select("exposure").lean()
        if (!asset) throw new DomainError(404, "A imagem de ambientação não está mais na biblioteca. Escolha a origem de novo.")
        if (!asset.exposure) throw unchecked()
        changes.imageId = doc.image.assetId!
    }
    let { turn } = doc.scene
    if (needsMap(doc.kind)) {
        const map = await Maps.findOne({ campaignId, _id: doc.image.mapId, status: "active" }).lean()
        if (!map) throw new DomainError(404, "O mapa não está mais disponível. Restaure-o ou escolha a origem de novo.")
        const [{ v, asset }, own] = await Promise.all([snapshot(campaignId, String(map._id), map.currentVersionId), MapVersions.findOne({ campaignId, mapId: String(map._id), _id: doc.image.versionId }).select("assetId").lean()])
        if (v.assetId !== own?.assetId) throw new DomainError(409, "Este mapa ganhou outra imagem depois da conferência. Escolha a imagem de novo antes de ligar.", "IMAGE_CHANGED")
        if (!asset.exposure) throw unchecked()
        if (!v.calibrated) throw new DomainError(409, "Calibre a grade do mapa antes de criar a cena.", "UNCALIBRATED")
        const target = { mapId: String(map._id), mapVersionId: map.currentVersionId }
        const current = node.sceneId ? await Scenes.findOne({ campaignId, _id: node.sceneId }).lean() : null
        if (current?.mapVersionId === target.mapVersionId) changes.sceneId = String(current._id)
        else if (current && current.mapId === target.mapId && String(current._id) === doc.scene.sceneId && (await sameCoordinates(campaignId, current.mapVersionId, target.mapVersionId))) {
            // A mesma cena, com a imagem corrigida ou a grade recalibrada: tokens, paredes e luz continuam nela.
            await swapSceneMap({ campaignId, actor: userId, sceneId: String(current._id), mapId: target.mapId, from: current.mapVersionId, versionId: target.mapVersionId, operation: `place:${sceneId}:swap:${target.mapVersionId}:${current.revision}` })
            changes.sceneId = String(current._id)
        } else {
            if (current && !replace) throw new DomainError(409, `O roteiro já usa a cena “${current.name}”. Confirme para criar outra e ligar no lugar dela; a atual continua na lista de cenas.`, "SCENE_LINKED")
            const operationOf = (n: number) => `place:${sceneId}:scene:${target.mapVersionId}:${n}`
            // Uma tentativa interrompida já pode ter criado a cena: ela é aproveitada.
            const made = await SceneOperations.findOne({ campaignId, operation: operationOf(turn) }).lean()
            const alive = made ? await Scenes.exists({ campaignId, _id: made.sceneId }) : null
            if (made && (!alive || made.sceneId === node.sceneId)) turn++
            changes.sceneId = made && alive && made.sceneId !== node.sceneId ? made.sceneId : (await runSceneCommand({ campaignId, actor: userId, action: "create", revision: Number.NaN, expected: null, input: { name, ...target }, operation: operationOf(turn) })).id
        }
    }
    if (changes.sceneId !== (needsMap(doc.kind) ? node.sceneId : undefined) || changes.imageId !== (needsImage(doc.kind) ? node.imageId : undefined)) await linkResources(master, sessionId, planRevision, sceneId, changes, doc.ground ?? null)
    // A mesma cena, com outra imagem: o plano não muda, mas o mapa sim.
    else for (const id of [changes.sceneId, changes.imageId]) if (id) await markPlace(campaignId, node, id, doc.ground ?? { stamp: await groundOf(campaignId, sceneId), at: 0 })
    await scenePreps().updateOne({ _id: sceneId, campaignId }, { $set: { "scene.state": "done", "scene.turn": turn, ...(changes.sceneId ? { "scene.sceneId": changes.sceneId } : {}), updatedAt: Date.now() }, $unset: { "scene.failure": 1 }, $inc: { revision: 1 } })
    await auditPlace(userId, sceneId, { campaignId, action: "ligar", scene: changes.sceneId ?? null, image: changes.imageId ?? null, replace })
    await notifyPlaces(campaignId, userId)
    // A mesma cena com outra imagem não passa por `linkResources`.
    await requestDistribution(campaignId, userId, sessionId)
}

/** Cenas privadas que usam a mesma imagem de uma versão do mapa: podem receber a imagem corrigida. */
export async function scenesUsing(campaignId: string, mapId: string, versionId: string) {
    const { asset } = await snapshot(campaignId, mapId, versionId)
    const versions = await MapVersions.find({ campaignId, mapId, assetId: String(asset._id) }).select("_id").lean()
    const rows = await Scenes.find({ campaignId, mapVersionId: { $in: versions.map((row) => String(row._id)) } }).select("name").sort({ updatedAt: -1 }).limit(50).lean()
    return rows.map((row) => ({ id: String(row._id), name: row.name }))
}
