import type { PartyDto } from "@/features/campaigns/adventures/types"
import type { PresentationDto } from "@/features/campaigns/presentation/types"
import type { ReadinessDto } from "@/features/campaigns/readiness/types"

export const EMPTY_READINESS: ReadinessDto = { members: [], me: null }
export const EMPTY_PRESENTATION: PresentationDto = { published: null }
export const EMPTY_PARTY: PartyDto = { expected: null, planned: null, heroes: [], items: [], total: 0 }

/** O que o lobby consulta além da campanha (DND-171), vazio. Os casos dele ficam em `lobby.test.tsx`. `undefined`: a rota não é dele. */
export function emptyLobby(path: string) {
    const data = path.endsWith("/readiness") ? EMPTY_READINESS : path.endsWith("/presentation") ? EMPTY_PRESENTATION : path.includes("/adventures/party/") ? EMPTY_PARTY : undefined
    return data && { data: { success: true, data } }
}
