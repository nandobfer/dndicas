import type { ClientSession } from "mongoose"
import { Versions } from "../../models/battlemaps"
import { markIdOf, readyMarks } from "../../models/ready"
import { sceneDescriptions } from "../../models/scene-description"
import { scenePreps, type PlaceGround } from "../../models/scene-prep"
import { Scenes } from "../../models/scenes"
import type { PlanContent, PlanNode } from "../../plan/types"
import { needsImage, needsMap } from "../../scene-prep/constants"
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

/** O que a preparação do lugar acabou de ligar, e de que texto saiu. */
export type MadePlace = { id: string; changes: { sceneId?: string | null; imageId?: string | null }; ground: PlaceGround | null }

/** A marca com que a preparação deste lugar fez o recurso. Se ela já está em outra escolha, a marca que guarda não é a dele. */
async function groundBefore(campaignId: string, sceneId: string, field: "sceneId" | "imageId", id: string, session: ClientSession): Promise<PlaceGround | null> {
    const prep = await scenePreps().findOne({ _id: sceneId, campaignId }, { session, projection: { kind: 1, ground: 1, image: 1, scene: 1 } })
    if (!prep?.kind) return null
    const own = field === "sceneId" ? needsMap(prep.kind) && prep.scene.state === "done" && prep.scene.sceneId === id : needsImage(prep.kind) && prep.image.state === "done" && prep.image.assetId === id
    return own ? (prep.ground ?? null) : null
}

/** O mapa e a imagem que passaram a valer para uma cena nesta mudança do plano. Cada um leva a própria marca: ligar uma imagem não diz nada do mapa. */
export async function markLinked(campaignId: string, before: PlanContent, after: PlanContent, session: ClientSession, made?: MadePlace) {
    const known = new Map(before.nodes.map((node) => [node.id, node]))
    const sessions = new Set(after.nodes.flatMap((node) => (node.kind === "session" ? [node.id] : [])))
    for (const node of after.nodes) {
        if (node.kind !== "scene" || !sessions.has(node.parentId ?? "")) continue
        for (const field of ["sceneId", "imageId"] as const) {
            const id = node[field]
            const fresh = made?.id === node.id && made.changes[field] === id
            if (!id || !(fresh || id !== known.get(node.id)?.[field])) continue
            const ground = fresh ? made.ground : await groundBefore(campaignId, node.id, field, id, session)
            const scene = ground || field === "imageId" ? null : await Scenes.findOne({ campaignId, _id: id }).select("mapId mapVersionId").session(session).lean()
            const stamp = async () => chosenGround(campaignId, node.id, scene && { source: "map", id: scene.mapId, versionId: scene.mapVersionId }, session)
            await markPlace(campaignId, node, id, ground ?? { stamp: await stamp(), at: 0 }, session)
        }
    }
}
