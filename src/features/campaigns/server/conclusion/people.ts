import { MemberModel } from "../../models"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { Characters } from "../../models/preparation"

export interface People {
    /** `memberId` nulo: o jogador saiu da campanha. */
    characters: { id: string; name: string; memberId: string | null }[]
    /** Registros de NPC do Diário. */
    npcs: { id: string; name: string }[]
}
/** De quem o final pode falar: os personagens dos jogadores e os NPCs do Diário, os que já apareceram primeiro. */
export async function loadPeople(campaignId: string): Promise<People> {
    const [characters, npcs, joined] = await Promise.all([
        Characters.find({ campaignId, active: true }).select({ "sheet.name": 1, memberId: 1 }).sort({ createdAt: 1, _id: 1 }).lean(),
        JournalEntries.find({ campaignId, deletedAt: null, kind: "npc" }).select({ "draft.title": 1 }).sort({ happened: -1, updatedAt: -1, _id: 1 }).lean<Pick<JournalEntryDoc, "_id" | "draft">[]>(),
        MemberModel.find({ campaignId, status: "joined", role: "player" }).select({ _id: 1 }).lean(),
    ])
    const members = new Set(joined.map((row) => String(row._id)))
    return {
        characters: characters.map((row) => ({ id: String(row._id), name: row.sheet?.name?.trim() || "Personagem sem nome", memberId: members.has(row.memberId) ? row.memberId : null })),
        npcs: npcs.map((row) => ({ id: String(row._id), name: row.draft.title })),
    }
}
