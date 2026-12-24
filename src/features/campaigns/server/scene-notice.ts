import { shareTable } from "./floors/hub"
import { announceChoice, notifyFloors } from "./floors/realtime"
import { notifyScenes } from "./table-realtime"
import { clearTokenGestures, invalidatePreviews, publishTokens } from "./token-realtime"
import { clearTools } from "./tool-realtime"

/** Depois do commit: a cena que está na mesa mudou sem trocar de mapa. A sala relê o estado em jogo e segue aberta (DND-159). */
export async function announceScene(campaignId: string, sceneId: string, renamed = false) {
    shareTable({ campaignId, kind: "scene", sceneId })
    invalidatePreviews(campaignId, Infinity, sceneId)
    if (renamed) await notifyFloors(campaignId)
    return publishTokens(campaignId, undefined, sceneId)
}
/** Depois do commit: a preparação de uma cena mudou. `moved` traz a versão nova da mesa quando o mapa em jogo trocou, e aí todos releem. */
export async function announceEdit(campaignId: string, actor: string, sceneId: string, { live, moved }: { live: boolean; moved?: number }) {
    if (moved !== undefined) {
        clearTokenGestures(campaignId, moved)
        clearTools(campaignId, moved)
    }
    await notifyScenes(campaignId, actor, moved)
    if (live && moved === undefined) await announceScene(campaignId, sceneId)
}
/** Depois do commit: o mestre abriu outro andar que já estava na mesa. Só ele muda de sala. */
export async function announceShift(campaignId: string, ownerMember: string | undefined, sceneId: string) {
    if (ownerMember) announceChoice(campaignId, ownerMember, sceneId)
    await notifyFloors(campaignId)
}
