import type { ClientSession } from "mongoose"
import { Versions } from "../../models/battlemaps"
import { markIdOf, readyMarks } from "../../models/ready"
import { sceneDescriptions } from "../../models/scene-description"
import { scenePreps, type PlaceGround } from "../../models/scene-prep"
import { Scenes } from "../../models/scenes"
import type { PlanContent, PlanNode } from "../../plan/types"
import type { PlaceSource } from "../../scene-prep/schema"
import { placeNode } from "./access"
import { sceneText, stampOf } from "./describe"

/**
 * De que texto da cena saiu o mapa ou a imagem dela (DND-138). A marca é guardada ao preparar e ao ligar, e não quando a conferência é
 * aberta: um roteiro que mudou nesse meio-tempo já aparece em "Ajustar".
 */

/** O texto de agora ou, se o mapa nasceu da descrição que a IA fez, o texto que ela leu. */
export async function groundOf(campaignId: string, sceneId: string, description?: string, session?: ClientSession): Promise<string> {
    const { suggestion } = (description && (await sceneDescriptions().findOne({ _id: sceneId, campaignId }, { session, projection: { suggestion: 1 } }))) || {}
    if (suggestion && suggestion.description.trim() === description!.trim()) return suggestion.source
    return stampOf(await sceneText(campaignId, await placeNode(campaignId, sceneId, { session }), session))
}
/** Um mapa do Battlemaps pode ter sido desenhado bem antes de ser escolhido: vale a descrição com que ele foi pedido. */
export async function chosenGround(campaignId: string, sceneId: string, source: PlaceSource | null, session?: ClientSession): Promise<string> {
    const draft = source?.source === "map" ? await Versions.findOne({ campaignId, "data.mapId": source.id, "data.versionId": source.versionId }).sort({ createdAt: -1 }).select("data.settings").session(session ?? null).lean() : null
    return groundOf(campaignId, sceneId, draft?.data.settings?.description, session)
}

/** Uma marca por mapa ligado: ao voltar para a cena, ele traz a dele. Um "Continua valendo" mais novo não volta atrás. */
export async function markPlace(campaignId: string, { id, parentId }: Pick<PlanNode, "id" | "parentId">, of: string, { stamp, at }: PlaceGround, session?: ClientSession) {
    const key = `place:${id}`
    const _id = markIdOf(parentId!, key, of)
    const held = await readyMarks().findOne({ _id, campaignId }, { session })
    if (held && held.updatedAt > at) return
    await readyMarks().updateOne({ _id }, { $set: { campaignId, sessionId: parentId!, key, of, stamp, auto: true, updatedAt: Date.now() } }, { upsert: true, session })
}

/** As cenas que ganharam outro mapa ou, sem mapa, outra imagem nesta mudança do plano. `made`: a que a preparação do lugar acabou de ligar. */
export async function markLinked(campaignId: string, before: PlanContent, after: PlanContent, session: ClientSession, made?: { id: string; ground: PlaceGround | null }) {
    const known = new Map(before.nodes.map((node) => [node.id, node]))
    const sessions = new Set(after.nodes.flatMap((node) => (node.kind === "session" ? [node.id] : [])))
    for (const node of after.nodes) {
        const old = known.get(node.id)
        const linked = node.sceneId ? node.sceneId !== old?.sceneId : !!node.imageId && node.imageId !== old?.imageId
        if (node.kind !== "scene" || !sessions.has(node.parentId ?? "") || !(linked || made?.id === node.id)) continue
        const prep = made?.id === node.id ? null : await scenePreps().findOne({ _id: node.id, campaignId }, { session, projection: { ground: 1, image: 1, scene: 1 } })
        // O que a preparação deste lugar já tinha produzido volta com a marca de quando foi preparado.
        const own = prep && (node.sceneId ? prep.scene.sceneId === node.sceneId : prep.image.assetId === node.imageId) ? prep.ground : null
        const ground = made?.id === node.id ? made.ground : own
        const scene = ground || !node.sceneId ? null : await Scenes.findOne({ campaignId, _id: node.sceneId }).select("mapId mapVersionId").session(session).lean()
        const stamp = async () => chosenGround(campaignId, node.id, scene && { source: "map", id: scene.mapId, versionId: scene.mapVersionId }, session)
        await markPlace(campaignId, node, (node.sceneId ?? node.imageId)!, ground ?? { stamp: await stamp(), at: 0 }, session)
    }
}
