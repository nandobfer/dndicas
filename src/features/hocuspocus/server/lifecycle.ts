const state = globalThis as typeof globalThis & { __tableClosers?: Map<() => void, string>; __tableConfigVersion?: number }
export const generation = () => state.__tableConfigVersion ?? 0
export const closers = (state.__tableClosers ??= new Map())
export function invalidateRooms(campaignId?: string) {
    if (!campaignId) state.__tableConfigVersion = generation() + 1
    for (const [close, id] of [...closers]) if (!campaignId || id === campaignId) close()
}
