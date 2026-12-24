import mongoose from "mongoose"
import type { RewardMove, RewardType } from "../rewards/constants"
import type { Amount, Holding } from "../rewards/rules"
import type { PrepRef } from "../session-prep/schema"

/**
 * Entregas da sessão (DND-138), só do mestre. O que se promete fica no roteiro; aqui, quem está com o quê (`campaign_rewards`, um por
 * bloco) e cada lançamento que levou a isso (`campaign_reward_moves`), que nunca é apagado.
 */
export interface RewardLine {
    name: string
    type: RewardType
    ref: PrepRef | null
    holdings: Holding[]
    /** "Com quem está" do registro no diário: o de antes da primeira entrega e o que esta tela gravou por último. */
    holder?: { before: string | null; set: string | null }
}
export interface RewardDoc {
    /** O próprio bloco do roteiro. */
    _id: string
    campaignId: string
    sessionId: string
    sceneId: string | null
    title: string
    recipients: string[]
    lines: Record<string, RewardLine>
    revision: number
    updatedAt: number
}
export interface RewardChange extends Amount {
    lineId: string
    name: string
    type: RewardType
    from: { characterId: string; name: string } | null
    to: { characterId: string; name: string } | null
}
export interface RewardMoveDoc {
    _id: string
    campaignId: string
    /** `X-Operation` do pedido: repetir devolve o que já foi feito. */
    operation: string
    blockId: string
    sessionId: string
    title: string
    kind: RewardMove
    changes: RewardChange[]
    recordOnly: boolean
    /** Fato criado no Registro da partida aberta. */
    note: { playId: string; noteId: string } | null
    undoes?: string
    undoneBy?: string
    by: string
    at: number
}

export const rewards = () => mongoose.connection.collection<RewardDoc>("campaign_rewards")
export const rewardMoves = () => mongoose.connection.collection<RewardMoveDoc>("campaign_reward_moves")

export async function rewardIndexes() {
    await Promise.all([
        rewards().createIndex({ campaignId: 1, sessionId: 1 }),
        rewardMoves().createIndex({ campaignId: 1, operation: 1 }, { unique: true, name: "one_move_per_operation" }),
        rewardMoves().createIndex({ campaignId: 1, sessionId: 1, at: -1 }),
    ])
}
