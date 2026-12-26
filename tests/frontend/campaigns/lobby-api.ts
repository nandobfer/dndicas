import type { PartyDto } from "@/features/campaigns/adventures/types"
import type { PregenDraftsDto } from "@/features/campaigns/pregens/dto"
import type { PresentationDto } from "@/features/campaigns/presentation/types"
import type { ReadinessDto } from "@/features/campaigns/readiness/types"

export const EMPTY_READINESS: ReadinessDto = { members: [], me: null }
export const EMPTY_PRESENTATION: PresentationDto = { published: null }
export const EMPTY_PARTY: PartyDto = { expected: null, planned: null, heroes: [], items: [], total: 0 }
export const EMPTY_DRAFTS: PregenDraftsDto = { canEdit: false, ai: { available: false, reason: null }, images: false, defaults: { count: 1, level: 1 }, batches: [], drafts: [], balance: null }

/** O que o lobby consulta além da campanha (DND-171), vazio. Os casos dele ficam em `lobby.test.tsx`. `undefined`: a rota não é dele. */
export function emptyLobby(path: string) {
    const data = path.endsWith("/readiness") ? EMPTY_READINESS : path.endsWith("/presentation") ? EMPTY_PRESENTATION : path.includes("/adventures/party/") ? EMPTY_PARTY : path.endsWith("/pregen-drafts") ? EMPTY_DRAFTS : undefined
    return data && { data: { success: true, data } }
}
