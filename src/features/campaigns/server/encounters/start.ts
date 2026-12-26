import { randomUUID } from "node:crypto"
import { Types, type ClientSession } from "mongoose"
import { rollDice } from "@/features/dice-roller/server/dice-engine"
import type { Monster } from "@/features/monsters/types/monsters.types"
import { DomainError } from "@/lib/api/route"
import { compose } from "../../combat/rolls"
import { step } from "../../combat/rules"
import type { Fight } from "../../combat/schema"
import { ENCOUNTER_LIMITS as L, type InitiativeMode } from "../../encounters/constants"
import { estimateDuration } from "../../encounters/duration"
import { entered, fights, inWave, joinLines } from "../../encounters/lineup"
import type { RevealInput, StartInput, WaveRunInput } from "../../encounters/schema"
import type { Run, RunResult, Unit } from "../../encounters/types"
import { CampaignModel } from "../../models"
import { Npcs } from "../../models/preparation"
import { Scenes } from "../../models/scenes"
import { TokenOps, Tokens } from "../../models/tokens"
import { newToken, type Token } from "../../tokens/schema"
import { missing } from "../access"
import { saveFight } from "../combat"
import { roster } from "../combat-dto"
import { refreshCombat } from "../combat-refresh"
import { planningOf } from "../defaults"
import { exploreActive } from "../exploration"
import { advance, sequenceOf } from "../floors/access"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { notifyScenes } from "../table-realtime"
import { invalidatePreviews, notifyTokens } from "../token-realtime"
import { encounterConflict, requireAlternative, saveEncounter } from "./commands"
import { arrivalOf, isMine, loadEncounter, readEncounterScript, type Arrival, type EncounterState } from "./load"
import { auditEncounter, notifyEncounters } from "./realtime"
import { enterTokens, markEntered, markSeen } from "./seen"
import { requirePlayable } from "../adventures/playable"
import { measureCampaign } from "../telemetry"

/**
 * O que leva o encontro para a mesa (DND-137): iniciar, chamar um reforço e revelar. Cada pedido é uma transação só, com o identificador
 * dele: repetido, devolve a primeira resposta. Só entra o que falta; quem já está na mesa não muda de lugar, de PV nem de condição.
 */
const refuse = (code: string, message: string, status = 409) => new DomainError(status, message, code)

/** A confirmação vale para o combate, a cena e as posições que a janela mostrou. */
function requireSeen(arrival: Arrival, seen: string) {
    if (arrival.stamp !== seen) throw refuse("CONFIRMATION_CHANGED", "A mesa mudou depois que você abriu esta janela. Confira de novo antes de confirmar.")
}
type Live = EncounterState & { scene: NonNullable<EncounterState["scene"]> & { floor: NonNullable<NonNullable<EncounterState["scene"]>["floor"]> } }

function requireLive(state: EncounterState): asserts state is Live {
    if (!state.scene) throw refuse("SCENE_MISSING", "Escolha a cena do encontro antes de iniciar.", 400)
    if (!state.scene.floor) throw refuse("SCENE_NOT_LIVE", "Leve a cena do encontro para a mesa antes de iniciar.")
}
/** Publica o token que só existia na preparação e cria os que faltam. */
async function bring(state: Live, { units, heroes, absent, spots }: Arrival, userId: string, session: ClientSession) {
    const { campaignId } = state.doc
    const campaign = await CampaignModel.findById(campaignId).session(session)
    const scene = await Scenes.findOne({ campaignId, _id: state.scene.id }).session(session)
    if (!campaign || !scene) throw missing()
    const middle = { x: state.scene.width / 2, y: state.scene.height / 2 }
    advance(campaign, state.scene.id)
    const sequence = sequenceOf(campaign, state.scene.id)
    let order = Math.max(0, ...state.scene.rows.flatMap((row) => row.live?.order ?? []))
    const drafts = new Map(state.scene.rows.flatMap((row) => (row.draft && !row.live ? [[row.id, row.draft] as const] : [])))
    const tokens: Token[] = []
    const add = (key: string, draftId: string | null, fresh: () => Token, patch: Partial<Token>) => {
        const draft = draftId ? drafts.get(draftId) : undefined
        tokens.push({ ...(draft ?? { ...fresh(), order: ++order }), ...patch, position: spots.get(key)!, revision: sequence } as Token)
    }
    const id = () => String(new Types.ObjectId())
    for (const hero of absent.heroes) add(hero.characterId, hero.draftId, () => newToken({ kind: "character", characterId: hero.characterId, name: hero.name.slice(0, 120) }, id(), sequence, middle, 0), { hidden: false })
    for (const unit of absent.units)
        add(unit.key, unit.draftId, () => ({ ...newToken({ kind: "npc", npcId: unit.npcId!, name: state.labels.get(unit.key)! }, id(), sequence, middle, 0), size: { width: unit.size, height: unit.size } }), { hidden: unit.hidden })
    const published = tokens.filter((token) => drafts.has(token.id)).map((token) => token.id)
    if (tokens.length) {
        const scope = { campaignId, sceneId: state.scene.id }
        await Tokens.bulkWrite(tokens.map((token) => ({ updateOne: { filter: { ...scope, id: token.id }, update: { $set: { live: token }, $unset: { draft: 1, base: 1 } }, upsert: true } })), { session })
        scene.tokenRevision = sequence
        if (published.length) {
            // A preparação da cena perdeu estes tokens: o Desfazer de lá não pode trazê-los de volta por cima da mesa.
            await TokenOps.updateMany({ ...scope, draft: true, state: { $ne: "done" }, "changes.id": { $in: published } }, { $set: { state: "done", changes: [] } }, { session })
            scene.revision++
            scene.updatedBy = userId
        }
        await scene.save({ session, timestamps: false })
    }
    return { campaign, sequence, created: tokens.length - published.length, published: published.length, reused: units.length + heroes.length - tokens.length, tokens }
}

/** Uma rolagem serve a todas as criaturas iguais, como na regra; quem chega depois age junto com as iguais que já estão na luta. */
async function rollInitiative(fight: Fight, added: readonly Unit[], state: EncounterState, mode: InitiativeMode, dex: Map<string, number>, session: ClientSession) {
    const rolling = added.filter((unit) => !state.delegated.has(unit.key))
    if (!rolling.length) return
    const sheets = new Map((await Npcs.find({ campaignId: state.doc.campaignId, _id: { $in: rolling.map((unit) => unit.npcId) } }).select("statBlock").session(session).lean()).map((row) => [String(row._id), row.statBlock as unknown as Monster]))
    const totals = new Map<string, number>()
    if (mode === "group")
        for (const unit of state.units) {
            const total = unit.npcId ? fight.slots.find((slot) => slot.key === `npc:${unit.npcId}`)?.total : null
            if (total != null && !totals.has(unit.kin)) totals.set(unit.kin, total)
        }
    for (const unit of rolling) {
        const key = `npc:${unit.npcId}`
        let total = mode === "group" ? totals.get(unit.kin) : undefined
        if (total === undefined) {
            const roll = compose({ operation: randomUUID(), key, revision: 1, mode: "normal", roll: "initiative" }, { monster: sheets.get(unit.npcId!)! })
            if (!roll) continue
            const modifier = roll.formula.modifierParts.reduce((sum, part) => sum + part.value, 0)
            total = Math.max(-999, Math.min(999, rollDice({ ...roll.formula, modifier }).total))
            totals.set(unit.kin, total)
        }
        step(fight, { action: "initiative", key, total }, dex, "")
    }
}

/** Repetido, o pedido devolve a primeira resposta sem tocar em nada. */
const answered = (state: EncounterState, operation: string, kind: Run["kind"]) => {
    const run = state.doc.runs.find((row) => row.operation === operation)
    if (run && run.kind !== kind) throw encounterConflict()
    return run?.result ?? null
}
/** Os tokens que este encontro já levou para a mesa, com os destas criaturas. */
const enter = (state: Live, units: readonly Unit[], session: ClientSession) =>
    enterTokens(state.doc.started?.tokens ?? [], { campaignId: state.doc.campaignId, sceneId: state.scene.id, floorIds: state.floors.map((floor) => floor.sceneId), npcIds: units.map((unit) => unit.npcId!) }, session)
const remember = (runs: readonly Run[], run: Run) => [...runs, run].slice(-L.runs)

type Done = { result: RunResult; repeat: boolean; sceneId?: string; sequence?: number; published?: boolean }
async function finish(master: Master, blockId: string, action: string, done: Done) {
    if (done.repeat) return done.result
    const { campaignId, userId } = master
    await auditEncounter(userId, blockId, { action, ...done.result })
    invalidatePreviews(campaignId, done.sequence!, done.sceneId)
    // A ordem de combate é da mesa toda, em qualquer andar.
    await notifyTokens(campaignId)
    refreshCombat(campaignId)
    if (done.published) await notifyScenes(campaignId, userId)
    await notifyEncounters(campaignId, userId)
    return done.result
}

export async function startEncounter(master: Master, sessionId: string, blockId: string, revision: number, input: StartInput, playId: string | null = null) {
    const script = await readEncounterScript(master, sessionId, blockId, playId)
    const commit = () => ownerTransaction(master.campaignId, master.userId, async (viewer, session): Promise<Done> => {
        requirePlayable(viewer)
        const { campaignId, userId } = viewer
        const state = await loadEncounter(master, sessionId, blockId, script, session)
        const old = answered(state, input.operation, "start")
        if (old) return { result: old, repeat: true }
        if (state.doc.revision !== revision) throw encounterConflict()
        requireLive(state)
        const arrival = arrivalOf(state, entered(state.units, state.doc.waves), state.heroes.filter((hero) => !hero.out))
        const { units, heroes } = arrival
        if (!units.length) throw refuse("NOTHING_TO_DO", "Prepare as fichas das criaturas no Elenco antes de iniciar.", 400)
        const foreign = state.fight.status !== "ended" && !isMine(state.doc, state.fight)
        if (foreign && !input.join) throw refuse("COMBAT_OPEN", "Já existe um combate em andamento. Escolha entrar nele ou encerre-o na mesa.")
        if (!input.accept && arrival.problems.length) throw refuse("PLACEMENT", "Há criaturas em posições impossíveis. Confira o mapa ou inicie assim mesmo.")
        requireSeen(arrival, input.seen)

        const moved = await bring(state, arrival, userId, session)
        // Lida depois dos tokens: é a mesma lista que a janela de combate usa.
        const { fight, dex } = await roster(campaignId, state.scene.id, session)
        if (fight.status === "ended") step(fight, { action: "create" }, dex, randomUUID())
        const benched = new Set(input.benched)
        for (const hero of heroes) if (!benched.has(`character:${hero.characterId}`)) step(fight, { action: "add", key: `character:${hero.characterId}` }, dex, "")
        const fighters = units.filter((unit) => fights(unit) && !benched.has(`npc:${unit.npcId}`))
        const added = fighters.filter((unit) => step(fight, { action: "add", key: `npc:${unit.npcId}` }, dex, ""))
        await rollInitiative(fight, added, state, state.doc.initiative, dex, session)
        await saveFight(campaignId, fight, userId, session)
        moved.campaign.revision++
        await moved.campaign.save({ session, timestamps: false })
        if (moved.tokens.length) await exploreActive(campaignId, state.scene.floor, session)
        const result = { created: moved.created, published: moved.published, reused: moved.reused, combatants: fight.slots.length }
        const { started } = state.doc
        const joined = foreign || (isMine(state.doc, state.fight) && !!started?.joined)
        const tokens = await enter(state, units, session)
        // Reiniciar na mesma luta não troca a linha de quem já está na iniciativa.
        const lines = joinLines((isMine(state.doc, state.fight) && started?.lines) || [], units, added)
        // Só quem entrou na iniciativa. Pela metade, a comparação com o tempo real não diria nada.
        const { range, atLeast } = estimateDuration({ units: state.units.filter((unit) => !benched.has(`npc:${unit.npcId}`)), heroes: state.heroes.filter((hero) => !benched.has(`character:${hero.characterId}`)), waves: state.doc.waves, terrain: state.doc.terrain, experience: planningOf(moved.campaign).defaults.experience })
        await saveEncounter({ ...state.doc, started: { combat: fight.encounter, joined, tokens, at: new Date(), estimate: atLeast ? null : range, lines }, outcome: null, runs: remember(state.doc.runs, { operation: input.operation, kind: "start", result }) }, session)
        await markEntered(campaignId, tokens, state.floors.map((floor) => floor.sceneId), session)
        return { result, repeat: false, sceneId: state.scene.id, sequence: moved.sequence, published: moved.published > 0 }
    })
    const done = await measureCampaign("combat.command", commit, { skip: (value) => value.repeat })
    return finish(master, blockId, "iniciar", done)
}

export async function applyWave(master: Master, sessionId: string, blockId: string, revision: number, input: WaveRunInput, playId: string | null = null) {
    const script = await readEncounterScript(master, sessionId, blockId, playId)
    const commit = () => ownerTransaction(master.campaignId, master.userId, async (viewer, session): Promise<Done> => {
        requirePlayable(viewer)
        const { campaignId, userId } = viewer
        const state = await loadEncounter(master, sessionId, blockId, script, session)
        const old = answered(state, input.operation, "wave")
        if (old) return { result: old, repeat: true }
        if (state.doc.revision !== revision) throw encounterConflict()
        const wave = state.doc.waves.find((row) => row.id === input.waveId)
        if (!wave) throw refuse("NOT_FOUND", "Este reforço não existe mais.", 404)
        if (input.alternativeId) requireAlternative(state.doc, input.alternativeId, { type: "wave", waveId: wave.id })
        if (wave.appliedAt) throw refuse("WAVE_APPLIED", "Este reforço já entrou em cena.")
        if (state.doc.outcome || !isMine(state.doc, state.fight)) throw refuse("NOT_STARTED", "Inicie o encontro antes de chamar reforços.")
        requireLive(state)
        const called = inWave(state.units, state.doc.waves, wave.id)
        if (!called.length) throw refuse("NOTHING_TO_DO", "Este reforço ainda não tem criaturas.", 400)
        // O reforço entra uma vez só: sem todas as fichas, parte dele ficaria para trás sem aviso.
        if (called.some((unit) => !unit.npcId)) throw refuse("SHEETS_MISSING", "Há criaturas deste reforço sem ficha. Prepare no Elenco ou deixe-as de fora antes de chamar.")
        const arrival = arrivalOf(state, called, [], wave)
        const { units } = arrival
        if (!input.accept && arrival.problems.length) throw refuse("PLACEMENT", "Há criaturas em posições impossíveis. Confira o mapa ou chame assim mesmo.")
        requireSeen(arrival, input.seen)
        const moved = await bring(state, arrival, userId, session)
        const { fight, dex } = await roster(campaignId, state.scene.id, session)
        const added = units.filter((unit) => fights(unit) && step(fight, { action: "add", key: `npc:${unit.npcId}` }, dex, ""))
        await rollInitiative(fight, added, state, state.doc.initiative, dex, session)
        if (added.length) await saveFight(campaignId, fight, userId, session)
        moved.campaign.revision++
        await moved.campaign.save({ session, timestamps: false })
        if (moved.tokens.length) await exploreActive(campaignId, state.scene.floor, session)
        const result = { created: moved.created, published: moved.published, reused: moved.reused, combatants: fight.slots.length }
        const waves = state.doc.waves.map((row) => (row.id === wave.id ? { ...row, appliedAt: new Date() } : row))
        const tokens = await enter(state, units, session)
        // Quem já lutava não entrou por este reforço, mesmo que a linha dele não esteja guardada.
        const came = units.filter((unit) => added.includes(unit) || !fight.slots.some((slot) => slot.key === `npc:${unit.npcId}`))
        const lines = joinLines(state.doc.started!.lines ?? [], came, added)
        await saveEncounter({ ...state.doc, started: { ...state.doc.started!, tokens, lines }, waves, runs: remember(state.doc.runs, { operation: input.operation, kind: "wave", result }) }, session)
        await markEntered(campaignId, tokens, state.floors.map((floor) => floor.sceneId), session)
        return { result, repeat: false, sceneId: state.scene.id, sequence: moved.sequence, published: moved.published > 0 }
    })
    const skip = (value: Done) => value.repeat
    const call = () => measureCampaign("combat.command", commit, { skip })
    const done = await (input.alternativeId ? measureCampaign("encounter.alternative", call, { skip }) : call())
    return finish(master, blockId, "reforco", done)
}

/** Mostra aos jogadores as criaturas escondidas que já estão na mesa. */
export async function revealUnits(master: Master, sessionId: string, blockId: string, revision: number, input: RevealInput, playId: string | null = null) {
    const script = await readEncounterScript(master, sessionId, blockId, playId)
    const done = await ownerTransaction(master.campaignId, master.userId, async (viewer, session): Promise<Done> => {
        requirePlayable(viewer)
        const { campaignId } = viewer
        const state = await loadEncounter(master, sessionId, blockId, script, session)
        const old = answered(state, input.operation, "reveal")
        if (old) return { result: old, repeat: true }
        if (state.doc.revision !== revision) throw encounterConflict()
        requireLive(state)
        const ids = state.units.filter((unit) => input.keys.includes(unit.key) && unit.tokenId && unit.veiled).map((unit) => unit.tokenId!)
        if (!ids.length) throw refuse("NOTHING_TO_DO", "Estas criaturas já estão à vista.", 400)
        const campaign = await CampaignModel.findById(campaignId).session(session)
        if (!campaign) throw missing()
        advance(campaign, state.scene.id)
        await campaign.save({ session, timestamps: false })
        const sequence = sequenceOf(campaign, state.scene.id)
        const scope = { campaignId, sceneId: state.scene.id }
        for (const row of state.scene.rows) {
            if (!row.live || !ids.includes(row.id)) continue
            // A camada do mestre também esconde: revelar leva o token para a das criaturas.
            const live = { ...row.live, hidden: false, layer: row.live.layer === "master" ? ("creatures" as const) : row.live.layer, revision: sequence }
            await Tokens.updateOne({ ...scope, id: row.id }, { $set: { live } }, { session })
        }
        await Scenes.updateOne({ campaignId, _id: state.scene.id }, { $set: { tokenRevision: sequence } }, { session, timestamps: false })
        await exploreActive(campaignId, state.scene.floor, session)
        const result = { created: 0, published: 0, reused: ids.length, combatants: state.fight.slots.length }
        await saveEncounter({ ...state.doc, runs: remember(state.doc.runs, { operation: input.operation, kind: "reveal", result }) }, session)
        await markSeen(campaignId, state.scene.id, ids, session)
        return { result, repeat: false, sceneId: state.scene.id, sequence }
    })
    return finish(master, blockId, "revelar", done)
}
