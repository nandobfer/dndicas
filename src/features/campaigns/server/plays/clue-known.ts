import type { ClientSession } from "mongoose"
import { PARTY } from "../../journal/knowledge"
import { MemberModel } from "../../models"
import { JournalEntries } from "../../models/journal"
import { JournalKnowledge } from "../../models/knowledge"
import type { ClueKnown } from "../../play/adapt"
import { userLabels } from "../dto"
import { journalVisibilityFilter } from "../journal/visibility"

/**
 * Pistas que só parte do grupo conhece (DND-178), pelo que o mestre contou no diário a partir do Escudo. Só do mestre. Quem é destinatário mas
 * não vê a entrada ainda não recebeu nada, mesmo com a informação contada ao grupo. Sem registro, vale a marca da partida.
 */
export async function partialClues(campaignId: string, clues: readonly string[], session?: ClientSession): Promise<Map<string, ClueKnown>> {
    const out = new Map<string, ClueKnown>()
    if (!clues.length) return out
    const rows = (await JournalKnowledge.find({ campaignId, clue: { $in: [...clues] }, deletedAt: null }).select({ clue: 1, entryId: 1, "grants.to": 1 }).session(session ?? null).lean()).filter((row) => row.grants.length)
    if (!rows.length) return out
    const members = await MemberModel.find({ campaignId, status: "joined", role: "player" }).select({ userId: 1 }).sort({ _id: 1 }).session(session ?? null).lean()
    const entryIds = [...new Set(rows.map((row) => row.entryId))]
    const knows = new Map<string, Set<string>>()
    // Uma por vez: a transação não aceita leituras em paralelo.
    for (const member of members) {
        const memberId = String(member._id)
        const seen = new Set((await JournalEntries.find({ ...journalVisibilityFilter({ campaignId, memberId, owner: false }), _id: { $in: entryIds } }).select({ _id: 1 }).session(session ?? null).lean()).map((entry) => String(entry._id)))
        knows.set(memberId, new Set(rows.flatMap(({ clue, entryId, grants }) => (seen.has(entryId) && grants.some(({ to }) => to === PARTY || to === memberId) ? [clue!] : []))))
    }
    const labels = await userLabels(members.map((member) => member.userId))
    for (const clue of new Set(rows.map((row) => row.clue!))) {
        const names = (known: boolean) => members.flatMap((member) => (knows.get(String(member._id))!.has(clue) === known ? [labels.get(member.userId)?.name ?? "Jogador"] : []))
        const missing = names(false)
        if (missing.length) out.set(clue, { by: names(true), missing })
    }
    return out
}
