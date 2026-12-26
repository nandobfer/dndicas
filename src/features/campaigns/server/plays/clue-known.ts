import type { ClientSession } from "mongoose"
import { PARTY } from "../../journal/knowledge"
import { MemberModel } from "../../models"
import { JournalKnowledge } from "../../models/knowledge"
import type { ClueKnown } from "../../play/adapt"
import { userLabels } from "../dto"

/**
 * Pistas que só parte do grupo conhece (DND-178), pelo que o mestre contou no diário a partir do Escudo. Só do mestre. Sem registro, ou
 * contada ao grupo todo, vale a marca da partida.
 */
export async function partialClues(campaignId: string, clues: readonly string[], session?: ClientSession): Promise<Map<string, ClueKnown>> {
    const out = new Map<string, ClueKnown>()
    if (!clues.length) return out
    const told = new Map<string, Set<string>>()
    for (const { clue, grants } of await JournalKnowledge.find({ campaignId, clue: { $in: [...clues] }, deletedAt: null }).select({ clue: 1, "grants.to": 1 }).session(session ?? null).lean())
        told.set(clue!, new Set([...(told.get(clue!) ?? []), ...grants.map(({ to }) => to)]))
    const some = [...told].filter(([, to]) => to.size && !to.has(PARTY))
    if (!some.length) return out
    const members = await MemberModel.find({ campaignId, status: "joined", role: "player" }).select({ userId: 1 }).sort({ _id: 1 }).session(session ?? null).lean()
    const labels = await userLabels(members.map((member) => member.userId))
    for (const [clue, to] of some) {
        const names = (known: boolean) => members.flatMap((member) => (to.has(String(member._id)) === known ? [labels.get(member.userId)?.name ?? "Jogador"] : []))
        const missing = names(false)
        if (missing.length) out.set(clue, { by: names(true), missing })
    }
    return out
}
