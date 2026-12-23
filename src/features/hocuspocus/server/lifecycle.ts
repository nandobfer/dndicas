const state = globalThis as typeof globalThis & { __tableClosers?: Map<() => void, string>; __tableConfigVersion?: number }
export const generation = () => state.__tableConfigVersion ?? 0
export const closers = (state.__tableClosers ??= new Map())
/** As salas da mesa são registradas como `campanha:cena`; com `sceneId`, só as do andar são encerradas. */
export function invalidateRooms(campaignId?: string, sceneId?: string) {
    if (!campaignId) state.__tableConfigVersion = generation() + 1
    for (const [close, id] of [...closers]) {
        const [campaign, scene] = id.split(":")
        if (!campaignId || (campaign === campaignId && (!sceneId || !scene || scene === sceneId))) close()
    }
}
