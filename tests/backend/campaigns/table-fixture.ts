import mongoose from "mongoose"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Characters, Npcs } from "@/features/campaigns/models/preparation"
import { Tokens } from "@/features/campaigns/models/tokens"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken } from "@/features/campaigns/tokens/schema"

export const oid = () => String(new mongoose.Types.ObjectId())
export const uuid = () => crypto.randomUUID()
export const who = (id: string) => ({ id, realUserId: id })

/** Mesa publicada com o mestre, os jogadores Ana e Bia (cada um com ficha e token) e um goblin sem token. */
export async function tableFixture() {
    const scope = { id: oid(), sceneId: oid(), version: 1, accessVersion: 1 }
    await CampaignModel.create({
        _id: scope.id,
        name: "Mesa",
        ownerId: "gm",
        table: {
            version: 1,
            activeScene: { sceneId: scope.sceneId, sceneRevision: 1, imageRevision: 1, name: "Praça", grid: initialGrid, mapId: oid(), mapVersionId: oid() },
        },
    })
    const member = async (userId: string) =>
        String(
            (
                await MemberModel.create({
                    campaignId: scope.id,
                    userId,
                    role: userId === "gm" ? "owner" : "player",
                    primaryColor: "#ffffff",
                })
            )._id,
        )
    const members = { gm: await member("gm"), ana: await member("ana"), bia: await member("bia") }
    async function hero(userId: "ana" | "bia", name: string, wisdom: number) {
        const row = await Characters.create({
            campaignId: scope.id,
            createdBy: userId,
            memberId: members[userId],
            operation: uuid(),
            sheet: { name, slug: name.toLowerCase(), userId, level: 1, wisdom, skills: { Percepção: { proficient: true, expertise: false } } },
        })
        const live = newToken({ kind: "character", characterId: String(row._id), name }, oid(), 1, { x: 0, y: 0 }, 1)
        await Tokens.create({ campaignId: scope.id, sceneId: scope.sceneId, id: live.id, live })
        return String(row._id)
    }
    const heroes = { ana: await hero("ana", "Lia", 14), bia: await hero("bia", "Bruna", 10) }
    const npc = await Npcs.create({
        campaignId: scope.id,
        createdBy: "gm",
        operation: uuid(),
        hpMax: 10,
        hpCurrent: 10,
        instanceNumber: 1,
        sourceKind: "custom",
        statBlock: { name: "Goblin", attributes: { dexterity: 14 } },
        masterNotes: "privado",
    })
    return { scope, members, heroes, goblin: `npc:${npc._id}` }
}
