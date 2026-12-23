/** Acima do intervalo em que um arraste parado se renova (500 ms) e da validade dele na sala (1500 ms). */
export const GLIMPSE_VALIDITY = 3000
type Scope = { campaignId: string; sceneId: string }
const shared = globalThis as typeof globalThis & { __campaignGlimpses?: Map<string, { ids: Set<string>; until: number }> }
const glimpses = (shared.__campaignGlimpses ??= new Map())
const keyOf = ({ campaignId, sceneId }: Scope, member: string) => `${campaignId}:${sceneId}:${member}`
/** Tokens que o membro vê só por um arraste em curso. A rota de imagem consulta a posição gravada, que ainda não os mostra. */
export function reveal(scope: Scope, member: string, ids: string[], now = Date.now()) {
    for (const [key, entry] of glimpses) if (entry.until <= now) glimpses.delete(key)
    if (ids.length) glimpses.set(keyOf(scope, member), { ids: new Set(ids), until: now + GLIMPSE_VALIDITY })
    else glimpses.delete(keyOf(scope, member))
}
export function isRevealed(scope: Scope, member: string, id: string, now = Date.now()) {
    const entry = glimpses.get(keyOf(scope, member))
    return !!entry && entry.until > now && entry.ids.has(id)
}
