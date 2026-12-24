import { arcFactsChanged } from "./arcs/queue"
import { divergenceEntryChanged, divergenceFactsChanged } from "./divergence/queue"

/**
 * Ponto único de aviso (DND-141): algo confirmado na história mudou, e quem lê fatos precisa saber. Chamado depois do commit; nenhuma das
 * duas filas impede a ação que a chamou.
 */
export async function factsChanged(campaignId: string, ownerId: string) {
    await Promise.all([divergenceFactsChanged(campaignId, ownerId), arcFactsChanged(campaignId, ownerId)])
}
/** Uma entrada do diário passou a contar, ou deixou de contar, como algo que aconteceu. */
export async function entryFactChanged(campaignId: string, ownerId: string, entryId: string) {
    await Promise.all([divergenceEntryChanged(campaignId, ownerId, entryId), arcFactsChanged(campaignId, ownerId)])
}
