import type { ClientSession } from "mongoose"
import { z } from "zod"
import { rollDice } from "@/features/dice-roller/server/dice-engine"
import { parseHpDiceFormula, parseStaticHpValue } from "@/features/dice-roller/utils/hp-dice"
import { createMonsterSchema } from "@/features/monsters/api/validation"
import { MonsterModel } from "@/features/monsters/models/monster"
import { UserNpcModel } from "@/features/monsters/models/user-npc"
import { getMonsterHitPointAverage } from "@/features/monsters/utils/monster-calculations"
import { copyFile } from "@/lib/storage/s3"
import { Npcs } from "../models/preparation"
import { copyCatalogPortrait } from "./covers"
import type { EntryChange } from "./journal/publication"
import { linkRecord } from "./world/links"

/** Criação da ficha de NPC da mesa, comum à rota (uma por vez) e à preparação do elenco (DND-135). */

export type NpcDoc = InstanceType<typeof Npcs>
export type StatBlock = Record<string, unknown> & Pick<z.infer<typeof createMonsterSchema>, "attributes" | "hitPointsFormula"> & { name?: string; image?: string }
export type HpMethod = "manual" | "roll" | "average"

export const life = z.number().int().min(0).max(1000000)

export function initialLife(block: Pick<z.infer<typeof createMonsterSchema>, "attributes" | "hitPointsFormula">, input: { method: HpMethod; value?: number }) {
    const formula = block.hitPointsFormula
    if (input.method === "manual") return { value: life.min(1).parse(input.value) }
    if (input.method === "average") return { value: life.parse(parseStaticHpValue(formula) ?? getMonsterHitPointAverage(formula)) }
    const dice = parseHpDiceFormula(formula)
    const count = dice?.terms.reduce((sum, t) => sum + t.quantity, 0) ?? 0
    // O chamador traduz o erro de validação para a mensagem dele.
    if (!dice || count > 1000) throw new z.ZodError([{ code: "custom", path: ["method"], message: "A ficha não tem dados de vida para rolar.", input: formula }])
    const roll = rollDice({
        ...dice,
        modifier: dice.modifier || Math.floor((block.attributes.constitution - 10) / 2) * count,
        mode: "normal",
    })
    return { value: life.parse(Math.max(0, roll.total)), roll }
}

/** Cópia do bloco de estatísticas de uma origem persistida, só com os campos públicos: sem ids, dono ou metadados. */
export async function sourceBlock(kind: "monster" | "userNpc", id: string, userId: string, session: ClientSession | null) {
    const fields = [...Object.keys(createMonsterSchema.shape), "-_id"]
    const doc =
        kind === "monster"
            ? await MonsterModel.findOne({ _id: id, status: "active" }).select(fields).session(session)
            : await UserNpcModel.findOne({ _id: id, userId, status: "active" }).select(fields).session(session)
    return (doc?.toObject({ virtuals: false, flattenMaps: true, flattenObjectIds: true, versionKey: false }) as unknown as StatBlock | undefined) ?? null
}

/** Copia o retrato público (catálogo ou upload) para uma chave da campanha. `source` já vem de `sourceKey`. */
export async function copyPortrait(source: string, key: string) {
    if (/^https?:\/\//i.test(source)) await copyCatalogPortrait(source, key)
    else await copyFile(source, key)
}

export const portraitUrl = (campaignId: string, npcId: string, version: number) => `/api/campaigns/${campaignId}/npcs/${npcId}/portrait?v=${version}`

export interface NpcDraft {
    campaignId: string
    userId: string
    operation: string
    sourceKind: "monster" | "userNpc" | "custom"
    sourceId?: string
    statBlock: StatBlock
    hp: number
    hpTemp?: number
    roll?: unknown
    portraitKey?: string
    masterNotes?: string
    controllerMemberId?: string | null
    permissions?: { read: boolean; edit: boolean; move: boolean }
    /** Registro do mundo que passa a ter esta ficha. */
    entryId?: string
}

/** Grava a ficha e, quando pedido, liga o registro na mesma transação. `linked`: o que falta fazer por ele depois do commit. */
export async function createNpc(draft: NpcDraft, session: ClientSession): Promise<{ doc: NpcDoc; linked: EntryChange | null }> {
    const { campaignId, userId, sourceKind, sourceId, portraitKey } = draft
    const doc = new Npcs({
        campaignId,
        createdBy: userId,
        operation: draft.operation,
        updatedBy: userId,
        sourceKind,
        sourceId,
        instanceNumber: 1 + (await Npcs.countDocuments({ campaignId, sourceKind, sourceId }).session(session)),
        statBlock: draft.statBlock,
        hpMax: draft.hp,
        hpCurrent: draft.hp,
        hpTemp: draft.hpTemp,
        roll: draft.roll,
        masterNotes: draft.masterNotes,
        ...(draft.controllerMemberId ? { controllerMemberId: draft.controllerMemberId, permissions: draft.permissions } : {}),
    })
    if (portraitKey) {
        doc.portraitKey = portraitKey
        doc.statBlock.image = portraitUrl(campaignId, String(doc._id), 1)
    }
    await doc.save({ session })
    const linked = draft.entryId ? await linkRecord({ campaignId, userId }, draft.entryId, { kind: "npc", id: String(doc._id) }, null, session) : null
    return { doc, linked }
}

/** Troca (ou tira) o retrato da ficha em memória. Devolve a chave anterior, para apagar depois do commit. */
export function setPortrait(doc: NpcDoc, portrait: { key?: string; asset?: string; frame?: unknown }) {
    const previous = doc.portraitKey
    doc.portraitAsset = portrait.asset
    doc.portraitFrame = portrait.frame
    doc.portraitKey = portrait.key
    doc.statBlock = { ...doc.statBlock, image: portrait.key ? portraitUrl(doc.campaignId, String(doc._id), doc.revision + 1) : "" }
    return previous
}

/** Tira a ficha da mesa em memória. Devolve a chave do retrato, para apagar depois do commit. */
export function retireNpc(doc: NpcDoc) {
    const previous = doc.portraitKey
    doc.portraitKey = undefined
    doc.portraitAsset = undefined
    doc.portraitFrame = undefined
    doc.active = false
    doc.controllerMemberId = null
    doc.set("permissions", undefined)
    return previous
}
