import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { step } from "../../combat/rules"
import { editPlan, PlanError } from "../../encounters/lineup"
import type { EncounterCommand, OutcomeInput } from "../../encounters/schema"
import { CampaignModel } from "../../models"
import { encounters, type EncounterDoc } from "../../models/encounters"
import { Characters, Npcs } from "../../models/preparation"
import { Scenes } from "../../models/scenes"
import { holdPlan } from "../cast/distribution/hold"
import { requestDistribution } from "../cast/distribution/request"
import { saveFight } from "../combat"
import { recordFight } from "../combat-facts"
import { refreshCombat } from "../combat-refresh"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { isMine, loadEncounter, readEncounterScript, type Script } from "./load"
import { auditEncounter, notifyEncounters } from "./realtime"
import { measureCampaign } from "../telemetry"

export const encounterConflict = () => new DomainError(409, "O encontro mudou em outra janela. Confira como ele está agora e tente de novo.", "REVISION_CONFLICT")

/** Grava o plano inteiro, uma revisão à frente. */
export async function saveEncounter(doc: EncounterDoc, session: ClientSession) {
    const { _id, ...fields } = doc
    await encounters().updateOne({ _id, campaignId: doc.campaignId }, { $set: { ...fields, revision: doc.revision + 1, updatedAt: Date.now() } }, { upsert: true, session })
}

/** Uma mudança no plano, na transação de quem chama. `script`: lido antes dela, porque a leitura confere o elenco. */
export async function editEncounterIn(master: Master, script: Script, sessionId: string, blockId: string, revision: number, command: EncounterCommand, session: ClientSession) {
    const { campaignId } = master
    const { doc, units, heroes, scene, fight } = await loadEncounter(master, sessionId, blockId, script, session)
    if (doc.revision !== revision) throw encounterConflict()
    if (command.type === "scene") {
        if (doc.started && !doc.outcome && isMine(doc, fight)) throw new DomainError(409, "O encontro está em jogo. Encerre antes de trocar a cena.", "ENCOUNTER_RUNNING")
        if (command.sceneId && !(await Scenes.exists({ campaignId, _id: command.sceneId }).session(session))) throw new DomainError(400, "Esta cena não existe mais.", "INVALID_REFERENCE")
    }
    try {
        const plan = editPlan(doc, command, { names: new Map(units.map((unit) => [unit.key, unit.name])), heroes: new Set(heroes.map((hero) => hero.characterId)), mapKey: scene?.mapKey ?? null })
        await saveEncounter({ ...doc, ...plan }, session)
        await holdPlan(campaignId, session)
    } catch (error) {
        if (error instanceof PlanError) throw new DomainError(400, error.message, "INVALID_PLAN")
        throw error
    }
}

/** Uma mudança no plano. Não toca na mesa: só iniciar, chamar reforço e revelar fazem isso. */
export async function editEncounter(master: Master, sessionId: string, blockId: string, revision: number, command: EncounterCommand, playId: string | null = null) {
    const script = await readEncounterScript(master, sessionId, blockId, playId)
    await ownerTransaction(master.campaignId, master.userId, (_viewer, session) => editEncounterIn(master, script, sessionId, blockId, revision, command, session))
    await auditEncounter(master.userId, blockId, { action: "editar", campo: command.type })
    await notifyEncounters(master.campaignId, master.userId)
    await requestDistribution(master.campaignId, master.userId, sessionId)
}

/**
 * Registra como terminou, com ou sem luta, ou desfaz o registro. O combate só encerra se o mestre pedir e se este encontro o abriu e está
 * sozinho nele: quem entrou na luta de outro sai dela sem acabar com ela.
 */
export async function settleEncounter(master: Master, sessionId: string, blockId: string, revision: number, { outcome, endCombat }: OutcomeInput, playId: string | null = null) {
    const script = await readEncounterScript(master, sessionId, blockId, playId)
    const settle = () => ownerTransaction(master.campaignId, master.userId, async ({ campaignId }, session) => {
        const { doc, fight, ends } = await loadEncounter(master, sessionId, blockId, script, session)
        if (doc.revision !== revision) throw encounterConflict()
        const end = endCombat && ends
        if (endCombat && !end) throw new DomainError(409, "O combate aberto não é só deste encontro. Encerre-o na janela de Combate.", "COMBAT_CHANGED")
        if (end) {
            const before = { status: fight.status, encounter: fight.encounter, round: fight.round, slots: [...fight.slots] }
            const ids = (kind: string) => before.slots.flatMap(({ key }) => (key.startsWith(`${kind}:`) ? [key.split(":")[1]!] : []))
            const chars = await Characters.find({ campaignId, _id: { $in: ids("character") } }).select("sheet.name").session(session).lean()
            const npcs = await Npcs.find({ campaignId, _id: { $in: ids("npc") } }).select("statBlock.name").session(session).lean()
            const names = new Map([...chars.map((row) => [`character:${row._id}`, row.sheet.name ?? ""] as const), ...npcs.map((row) => [`npc:${row._id}`, (row.statBlock as { name?: string }).name ?? ""] as const)])
            step(fight, { action: "end" }, new Map(), "")
            await saveFight(campaignId, fight, master.userId, session)
            await recordFight(campaignId, crypto.randomUUID(), "end", before, fight, names, session)
            await CampaignModel.updateOne({ _id: campaignId }, { $inc: { revision: 1 } }, { session, timestamps: false })
        }
        await saveEncounter({ ...doc, outcome: outcome && { ...outcome, at: new Date() } }, session)
        return end
    })
    // Registrar o desfecho sem mexer na luta não é um comando de combate.
    const ended = await (endCombat ? measureCampaign("combat.command", settle) : settle())
    await auditEncounter(master.userId, blockId, { action: outcome ? "resolver" : "reabrir", desfecho: outcome?.kind ?? null, combateEncerrado: ended })
    if (ended) refreshCombat(master.campaignId)
    await notifyEncounters(master.campaignId, master.userId)
}
