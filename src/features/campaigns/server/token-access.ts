import type { ClientSession } from "mongoose"
import { withBasePath } from "@/lib/base-path"
import { MemberModel } from "../models"
import { Characters, Npcs } from "../models/preparation"
import { TokenAssets } from "../models/tokens"
import { npcAccess } from "./npcs"
import { characterAccess } from "./characters"
import { capabilities, visible } from "../tokens/permissions"
import type { Token, View } from "../tokens/schema"
export async function tokenAccess(
    campaignId: string,
    memberId: string,
    owner: boolean,
    items: Token[],
    session: ClientSession,
    path: string,
    version: number,
    /** Só na mesa com andares: a imagem é pedida no andar em que o token aparece. */
    sceneId?: string,
) {
    const members = await MemberModel.find({ campaignId, status: "joined" }).session(session).lean()
    const colors = new Map(members.map((m) => [String(m._id), m.primaryColor])),
        fallback = members.find((m) => m.role === "owner")?.primaryColor ?? "#ffffff"
    const chars = await Characters.find({
        campaignId,
        active: true,
        _id: { $in: items.flatMap((t) => (t.kind === "character" ? [t.characterId] : [])) },
    })
        .select("memberId portraitKey revision")
        .session(session)
        .lean()
    const npcs = await Npcs.find({ campaignId, active: true, _id: { $in: items.flatMap((t) => (t.kind === "npc" ? [t.npcId] : [])) } })
        .select("controllerMemberId permissions portraitKey revision")
        .session(session)
        .lean()
    const assets = await TokenAssets.find({
        campaignId,
        state: "ready",
        _id: { $in: items.flatMap((t) => (t.kind === "image" ? [t.assetId] : [])) },
    })
        .session(session)
        .lean()
    const characters = new Map(chars.map((c) => [String(c._id), c])),
        creatures = new Map(npcs.map((c) => [String(c._id), c])),
        images = new Map(assets.map((a) => [String(a._id), a]))
    return (t: Token, viewer?: { memberId: string; owner: boolean }) => {
        const { memberId: recipient, owner: master } = viewer ?? { memberId, owner }
        const char = t.kind === "character" ? characters.get(t.characterId) : undefined,
            npc = t.kind === "npc" ? creatures.get(t.npcId) : undefined,
            asset = t.kind === "image" ? images.get(t.assetId) : undefined
        const missing = !char && !npc && !asset && t.kind !== "pseudo",
            key = char?.portraitKey ?? npc?.portraitKey ?? asset?.key
        const { id, position, size, name, layer, hidden, locked, rotation, flipX, circle, ring, order, revision, framing, kind } = t
        const view: View = {
            ...(master
                ? { light: t.light, sight: t.sight, responsible: char?.memberId ?? npc?.controllerMemberId ?? undefined }
                : char?.memberId === recipient
                  ? { self: true }
                  : {}),
            id,
            position,
            size,
            name,
            layer,
            hidden,
            locked,
            rotation,
            flipX,
            circle,
            ring,
            order,
            revision,
            framing,
            kind,
            ...(t.elevation ? { elevation: t.elevation } : {}),
            ...(t.groupId ? { groupId: t.groupId } : {}),
            color: colors.get(char?.memberId ?? npc?.controllerMemberId ?? "") ?? fallback,
            ...capabilities(
                t,
                master,
                !!char && characterAccess(master, recipient, char.memberId),
                !!npc && npcAccess({ memberId: recipient, owner: master, editable: true }, npc).move,
            ),
            ...(master ? { missing } : {}),
            ...(key
                ? {
                      image: withBasePath(`${path}/${id}/image?v=${version}&r=${char?.revision ?? npc?.revision ?? revision}${sceneId ? `&scene=${sceneId}` : ""}`),
                      gif: asset?.mime === "image/gif",
                  }
                : {}),
        }
        const responsible = char?.memberId ?? npc?.controllerMemberId
        return {
            view,
            key,
            missing,
            public: visible(t) && !missing,
            asset,
            responsible: responsible && colors.has(responsible) ? responsible : undefined,
        }
    }
}
