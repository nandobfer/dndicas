import type { PrepRef } from "../session-prep/schema"
import type { Coins, RewardMove, RewardType } from "./constants"

/** O que o mestre recebe das recompensas de uma sessão (DND-138). Nenhum jogador lê. */
export interface RewardHolderDto {
    characterId: string
    name: string
    count: number
    coins: Coins | null
}
export interface RewardLineDto {
    id: string
    name: string
    type: RewardType
    ref: PrepRef | null
    /** O que o roteiro promete; `null` quando a linha saiu dele depois de entregue. */
    total: { count: number; coins: Coins | null } | null
    remaining: { count: number; coins: Coins | null }
    holders: RewardHolderDto[]
}
export interface RewardDto {
    blockId: string
    sceneId: string | null
    title: string
    revision: number
    /** Para quem o mestre planejou. */
    recipients: string[]
    lines: RewardLineDto[]
    /** Saiu do roteiro, mas já teve entrega. */
    gone: boolean
}
export interface RewardMoveDto {
    id: string
    blockId: string
    title: string
    kind: RewardMove
    at: number
    changes: { lineId: string; name: string; type: RewardType; from: string | null; /** Quem tinha antes não está mais na mesa. */ fromLeft: boolean; to: string | null; count: number; coins: Coins | null }[]
    recordOnly: boolean
    /** Já foi desfeito, ou é o próprio registro de um desfeito. */
    settled: boolean
}
export interface RewardsDto {
    campaignId: string
    canEdit: boolean
    sessionId: string
    /** Partida aberta desta sessão: o que for entregue entra no Registro dela. */
    playing: boolean
    party: { id: string; name: string; player: string }[]
    rewards: RewardDto[]
    moves: RewardMoveDto[]
}
