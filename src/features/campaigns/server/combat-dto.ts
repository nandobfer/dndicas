import mongoose, { type ClientSession } from "mongoose"
import { hpBand, HP_BAND_LABELS } from "@/features/maddox/combat-rules"
import { computeSheetArmorClass, type ArmorClassSheet, type ArmorClassItem } from "@/features/character-sheets/utils/armor-class"
import { conditions, type ActorView, type Snapshot } from "../combat/schema"
import { emptyFight } from "../combat/rules"
import { Combats } from "../models/combats"
import { Characters, Npcs } from "../models/preparation"
import { Tokens } from "../models/tokens"
import { readVision } from "./vision-projection"
import { CampaignModel } from "../models"
import { visible } from "../tokens/permissions"
import { characterAccess } from "./characters"
import { npcAccess } from "./npcs"
import { missing, requireCampaignMember } from "./access"
import { floorAt, floorsOf, requireFloor, sequenceOf } from "./floors/access"

import type { RoomScene } from "./realtime/vision-scene"
import { requirePlayable } from "./adventures/playable"
export async function roster(campaignId: string, sceneId: string, session: ClientSession, scene?: RoomScene) {
    const tokens =
        scene?.tokens ??
        (await Tokens.find({ campaignId, sceneId, "live.kind": { $in: ["character", "npc"] } })
            .select("live")
            .session(session)
            .lean())
    const chars = await Characters.find({ campaignId, active: true })
        .select(
            "memberId revision conditions focus sheet.name sheet.photo sheet.hpMax sheet.hpCurrent sheet.hpTemp sheet.exhaustion sheet.strength sheet.dexterity sheet.constitution sheet.intelligence sheet.wisdom sheet.charisma sheet.armorClassOverride sheet.armorClassBonuses sheet.unarmoredDefense items.name items.equipped items.catalogAcType items.catalogItemType items.catalogAc items.catalogAcBonus items.catalogArmorType",
        )
        .session(session)
        .lean()
    const npcs = await Npcs.find({ campaignId, active: true })
        .select(
            "controllerMemberId permissions instanceNumber revision conditions focus hpMax hpCurrent hpTemp statBlock.name statBlock.attributes.dexterity statBlock.image statBlock.armorClass",
        )
        .session(session)
        .lean()
    const fight = (await Combats.findOne({ campaignId }).session(session).lean())?.fight ?? emptyFight()
    const links = new Map<string, { id: string; name: string; visible: boolean }[]>()
    for (const { live: t } of tokens) {
        if (!t || t.kind === "pseudo" || t.kind === "image") continue
        const key = t.kind === "character" ? `character:${t.characterId}` : `npc:${t.npcId}`
        const list = links.get(key) ?? []
        list.push({ id: t.id, name: t.name, visible: visible(t) })
        links.set(key, list)
    }
    const dex = new Map<string, number>()
    for (const c of chars) dex.set(`character:${c._id}`, c.sheet.dexterity ?? 10)
    for (const n of npcs) dex.set(`npc:${n._id}`, n.statBlock.attributes?.dexterity ?? 10)
    const campaign = await CampaignModel.findById(campaignId).select("table").session(session).lean(),
        floors = campaign ? floorsOf(campaign) : [],
        active = floors.find((f) => f.sceneId === sceneId)
    const vision = scene?.view ?? (active ? await readVision({ campaignId, sceneId }, active.grid, session) : undefined)
    // O mestre acompanha a luta inteira: quem está em outro andar aparece com o nome dele.
    const elsewhere = new Map<string, string>()
    if (floors.length > 1)
        for (const { sceneId: at, live: t } of await Tokens.find({
            campaignId,
            sceneId: { $in: floors.map((f) => f.sceneId).filter((id) => id !== sceneId) },
            "live.kind": { $in: ["character", "npc"] },
        })
            .select("sceneId live")
            .session(session)
            .lean()) {
            const key = t?.kind === "character" ? `character:${t.characterId}` : t?.kind === "npc" ? `npc:${t.npcId}` : undefined
            if (key && !links.has(key)) elsewhere.set(key, floors.find((f) => f.sceneId === at)?.label ?? "Outro andar")
        }
    return { fight, dex, links, chars, npcs, vision, elsewhere }
}
export function project(data: Awaited<ReturnType<typeof roster>>, memberId: string, owner: boolean, sequence: number): Snapshot {
    const { fight, links, chars, npcs } = data
    const rows = new Map<string, ActorView>()
    const ids = owner ? undefined : data.vision?.(memberId).ids
    for (const doc of [...chars, ...npcs]) {
        const char = "sheet" in doc
        const kind = char ? "character" : "npc",
            key = `${kind}:${doc._id}`
        const readChar = char && characterAccess(owner, memberId, doc.memberId)
        const access = char ? { read: readChar, edit: readChar } : npcAccess({ owner, memberId, editable: true }, doc)
        const all = links.get(key) ?? [],
            pub = all.filter((t) => t.visible && (!ids || ids.has(t.id))),
            tokens = owner ? all : pub
        if (!access.read && !pub.length) continue
        const sheet = char ? doc.sheet : doc,
            block = char ? doc.sheet : doc.statBlock
        const max = sheet.hpMax,
            current = sheet.hpCurrent
        const row: ActorView = {
            id: access.read ? key : pub[0].id,
            kind,
            name: access.read ? block.name : pub[0].name,
            tokens: tokens.map((t) => t.id),
            public: !!pub.length,
            edit: access.edit,
            active: false,
            focus: doc.focus != null,
            conditions: (doc.conditions ?? []).filter((k): k is keyof typeof conditions => Object.hasOwn(conditions, k)),
        }
        if (char && doc.sheet.exhaustion) row.conditions.push("exhaustion")
        if (max && max > 0 && current != null) {
            if (char || access.read) row.hp = { max, current, temp: sheet.hpTemp ?? 0 }
            else row.band = HP_BAND_LABELS[hpBand(current, max)]
        }
        if (access.read) {
            row.key = key
            row.revision = doc.revision
            row.spell = doc.focus ?? undefined
            row.member = char ? doc.memberId : (doc.controllerMemberId ?? undefined)
            row.image = char ? (doc.sheet.photo ?? undefined) : block.image
            row.ca = char ? computeSheetArmorClass(doc.sheet as ArmorClassSheet, doc.items as ArmorClassItem[]) : block.armorClass
            if (!char) row.number = doc.instanceNumber
            if (owner && data.elsewhere.has(key)) row.floor = data.elsewhere.get(key)
        }
        rows.set(key, row)
    }
    const ordered: ActorView[] = []
    for (const slot of fight.slots) {
        const row = rows.get(slot.key)
        if (!row || (!owner && !row.public)) continue
        row.initiative = slot.total
        row.active = fight.active === slot.key
        ordered.push(row)
        rows.delete(slot.key)
    }
    const show = owner || ordered.length > 0
    return {
        sequence,
        revision: owner ? fight.revision : 0,
        encounter: show ? fight.encounter : "",
        status: show ? fight.status : "ended",
        round: show ? fight.round : 0,
        actors: [...ordered, ...rows.values()],
    }
}
/** Combatente na visão de quem rola e o token público dele que essa pessoa enxerga. Sem token, não há rolagem pública. */
export function rollTarget(data: Awaited<ReturnType<typeof roster>>, memberId: string, owner: boolean, key: string) {
    const row = project(data, memberId, owner, 0).actors.find((a) => a.key === key)
    return { row, token: data.links.get(key)?.find((t) => t.visible && row?.tokens.includes(t.id)) }
}
export async function snapshot(id: string, userId: string, sceneId?: string) {
    await requireCampaignMember(id, userId)
    return mongoose.connection.transaction(async (session) => {
        const { campaign, member } = await requireCampaignMember(id, userId, session)
        requirePlayable(campaign)
        const { sceneId: scene } = await requireFloor(campaign, member, sceneId, session)
        return project(
            await roster(String(campaign._id), scene, session),
            String(member._id),
            campaign.ownerId === userId && member.role === "owner",
            campaign.revision,
        )
    })
}

// A admissão e a entrega revalidam cada sessão; as leituras do mapa são comuns à sala.
export async function roomProjection(
    scope: { id: string; sceneId: string; version: number; accessVersion: number },
    userId: string,
    scene?: RoomScene,
) {
    return mongoose.connection.transaction(async (session) => {
        const { campaign } = await requireCampaignMember(scope.id, userId, session)
        requirePlayable(campaign)
        if (campaign.accessVersion !== scope.accessVersion || campaign.table?.version !== scope.version || !floorAt(campaign, scope.sceneId))
            throw missing()
        const current = scene?.sequence === sequenceOf(campaign, scope.sceneId) ? scene : undefined
        const data = await roster(String(campaign._id), scope.sceneId, session, current)
        return (member: string, owner: boolean) => project(data, member, owner, campaign.revision)
    })
}
