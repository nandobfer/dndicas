import type { ClientSession } from "mongoose"
import type { PlayDoc } from "../../models/plays"
import type { PrepBlock } from "../../session-prep/types"
import type { PrepContentOf } from "../../session-prep/schema"
import { planDocOf } from "../chapters/round"
import { contentOf } from "../plan/plan"
import { usedScript } from "../plays/access"
import { readScript } from "../session-prep/versions"

export type RewardBlock = Omit<PrepBlock, "content"> & { content: PrepContentOf<"reward"> }
export const isReward = (block: PrepBlock): block is RewardBlock => block.content.kind === "reward" && !block.removed

/**
 * Trechos de recompensa da sessão. Com a partida dela aberta, valem os da versão em jogo; os que o mestre escreveu depois completam a
 * lista, e um trecho que mudou continua como estava na partida.
 */
export async function rewardBlocks(campaignId: string, sessionId: string, play: PlayDoc | null, session?: ClientSession): Promise<{ blocks: RewardBlock[]; known: boolean }> {
    const content = contentOf(await planDocOf(campaignId, session))
    const known = content.nodes.some((node) => node.id === sessionId && node.kind === "session")
    const now = known ? (await readScript(campaignId, sessionId, content, session)).blocks : []
    const used = play?.sessionId === sessionId ? (await usedScript(play, session)).blocks : []
    const playing = new Set(used.map((block) => block.id))
    return { blocks: [...used, ...now.filter((block) => !playing.has(block.id))].filter(isReward), known: known || used.length > 0 }
}
