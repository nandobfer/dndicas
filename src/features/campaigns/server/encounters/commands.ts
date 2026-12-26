import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { step } from "../../combat/rules"
import { usedBy } from "../../encounters/alternatives"
import { editPlan, PlanError } from "../../encounters/lineup"
import type { EncounterCommand, OutcomeInput } from "../../encounters/schema"
import type { UsedAlternative } from "../../encounters/types"
import { CampaignModel } from "../../models"
import { CombatFacts } from "../../models/combat-facts"
import { encounters, type EncounterDoc } from "../../models/encounters"
import { plays } from "../../models/plays"
import { Characters, Npcs } from "../../models/preparation"
import { Scenes } from "../../models/scenes"
import { timeOf } from "../../play/pacing"
import { holdPlan } from "../cast/distribution/hold"
import { requestDistribution } from "../cast/distribution/request"
import { saveFight } from "../combat"
import { recordFight } from "../combat-facts"
import { refreshCombat } from "../combat-refresh"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { isMine, loadEncounter, readEncounterScript, type Script } from "./load"
import { auditEncounter, notifyEncounters } from "./realtime"
import { paceOf } from "../plays/pacing"
import { countEncounterEnd, firstOutcome, measureCampaign, measuring } from "../telemetry"

export const encounterConflict = () => new DomainError(409, "O encontro mudou em outra janela. Confira como ele está agora e tente de novo.", "REVISION_CONFLICT")

/** A saída usada, como está agora. Apagada em outra janela ou de outro tipo, nada acontece. */
export function requireAlternative({ alternatives = [] }: Pick<EncounterDoc, "alternatives">, id: string, action: Parameters<typeof usedBy>[1]): UsedAlternative {
    const row = alternatives.find((entry) => entry.id === id)
    if (!row) throw new DomainError(409, "Esta saída foi apagada em outra janela. Nada mudou: confira as saídas e escolha de novo.", "ALTERNATIVE_MISSING")
    const used = usedBy(row, action)
    if (!used) throw new DomainError(400, "Esta saída não serve para esta ação. Confira o tipo dela na preparação.", "ALTERNATIVE_MISMATCH")
    return used
}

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
    // As saídas não mudam quem está na cena nem onde.
    if (!command.type.startsWith("alternative")) await requestDistribution(master.campaignId, master.userId, sessionId)
}

interface Settled {
    ended: boolean
    /** O pedido já tinha valido. */
    repeat: boolean
    /** A luta que este desfecho encerra, com o que se estimou no começo. */
    finished: { combat: string; at: number; middle: number } | null
}
/** Quanto a luta durou, comparado ao meio da faixa estimada. Uma vez por luta, e só dentro da mesma partida: fora dela, não se sabe o que foi pausa. */
async function measureEnd(campaignId: string, blockId: string, { combat, at, middle }: NonNullable<Settled["finished"]>) {
    if (!measuring()) return
    try {
        // A luta pode ter acabado antes de o mestre registrar o desfecho.
        const over = await CombatFacts.findOne({ campaignId, encounter: combat, kind: "end" }).select("at").sort({ at: -1 }).lean()
        const now = over?.at.getTime() ?? Date.now()
        const play = await plays().findOne({ campaignId, status: "open", startedAt: { $lte: at } }, { projection: { pace: 1, status: 1, startedAt: 1 } })
        const pace = play && paceOf(play)
        if (!pace || !(await firstOutcome("encounter", campaignId, `${blockId}:${combat}`))) return
        countEncounterEnd((timeOf(pace, now).total - timeOf(pace, at).total) / 60_000 - middle)
    } catch {
        // A coleta nunca interrompe o jogo.
    }
}

/**
 * Registra como terminou, com ou sem luta, ou desfaz o registro. O combate só encerra se o mestre pedir e se este encontro o abriu e está
 * sozinho nele: quem entrou na luta de outro sai dela sem acabar com ela.
 */
export async function settleEncounter(master: Master, sessionId: string, blockId: string, revision: number, { outcome, endCombat, alternativeId, operation }: OutcomeInput, playId: string | null = null) {
    const script = await readEncounterScript(master, sessionId, blockId, playId)
    const settle = () => ownerTransaction(master.campaignId, master.userId, async ({ campaignId }, session): Promise<Settled> => {
        const { doc, fight, ends } = await loadEncounter(master, sessionId, blockId, script, session)
        if (operation && doc.outcome?.operation === operation) return { ended: false, repeat: true, finished: null }
        if (doc.revision !== revision) throw encounterConflict()
        const alternative = outcome && alternativeId ? requireAlternative(doc, alternativeId, { type: "outcome" }) : null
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
        await saveEncounter({ ...doc, outcome: outcome && { ...outcome, at: new Date(), ...(alternative ? { alternative } : {}), ...(operation ? { operation } : {}) } }, session)
        const { started } = doc
        const estimate = outcome && !doc.outcome && started && !started.joined ? started.estimate : null
        return { ended: end, repeat: false, finished: estimate ? { combat: started!.combat, at: started!.at.getTime(), middle: (estimate.min + estimate.max) / 2 } : null }
    })
    // Registrar o desfecho sem mexer na luta não é um comando de combate.
    const skip = (value: Settled) => value.repeat
    const run = () => (endCombat ? measureCampaign("combat.command", settle, { skip }) : settle())
    const { ended, repeat, finished } = await (alternativeId ? measureCampaign("encounter.alternative", run, { skip }) : run())
    if (repeat) return
    if (finished) await measureEnd(master.campaignId, blockId, finished)
    await auditEncounter(master.userId, blockId, { action: outcome ? "resolver" : "reabrir", desfecho: outcome?.kind ?? null, saida: !!alternativeId, combateEncerrado: ended })
    if (ended) refreshCombat(master.campaignId)
    await notifyEncounters(master.campaignId, master.userId)
}
