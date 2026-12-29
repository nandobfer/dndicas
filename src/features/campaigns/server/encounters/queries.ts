import { withBasePath } from "@/lib/base-path"
import { entered, formation, inWave } from "../../encounters/lineup"
import type { EncounterDto } from "../../encounters/dto"
import { CampaignModel } from "../../models"
import { Scenes } from "../../models/scenes"
import { groupOf, planningOf } from "../defaults"
import type { Master } from "../materials/access"
import { fightClock } from "./clock"
import { readDraft } from "./draft"
import { arrivalOf, isMine, issuesOf, loadEncounter, readEncounterScript } from "./load"

/** O encontro para a tela do mestre (DND-137), com a conferência já feita. */
export async function readEncounter(master: Master, sessionId: string, blockId: string, playId: string | null = null): Promise<EncounterDto> {
    const script = await readEncounterScript(master, sessionId, blockId, playId)
    const state = await loadEncounter(master, sessionId, blockId, script)
    const { doc, units, heroes, scene, floors, fight } = state
    const scenes = await Scenes.find({ campaignId: master.campaignId }).select("name").sort({ updatedAt: -1 }).lean()
    const open = new Set(floors.map((floor) => floor.sceneId))
    const placed = doc.areas.length > 0 || [...doc.units, ...doc.party].some((row) => row.position)
    const start = arrivalOf(state, entered(units, doc.waves), heroes.filter((hero) => !hero.out))
    const waves = doc.waves.filter((wave) => !wave.appliedAt).map((wave) => [wave.id, arrivalOf(state, inWave(units, doc.waves, wave.id), [], wave)] as const)
    const mine = isMine(doc, fight)
    // O combate pode ter gente de fora deste encontro.
    const own = new Set([...units.flatMap((unit) => (unit.npcId ? [`npc:${unit.npcId}`] : [])), ...heroes.map((hero) => `character:${hero.characterId}`)])
    const [campaign, clock, draft] = await Promise.all([CampaignModel.findById(master.campaignId).select("defaults").lean(), mine && fight.status === "running" ? fightClock(master.campaignId, fight) : null, readDraft(master.campaignId, blockId)])
    const group = heroes.length ? null : await groupOf(master.campaignId)
    return {
        campaignId: master.campaignId,
        sessionId,
        blockId,
        revision: doc.revision,
        canEdit: master.status === "active",
        target: doc.target,
        terrain: doc.terrain,
        initiative: doc.initiative,
        areas: doc.areas,
        place: script.place,
        script: script.content,
        units,
        heroes,
        expected: group && (group.expected ?? group.planned),
        waves: doc.waves.map((wave) => ({ ...wave, appliedAt: wave.appliedAt?.toISOString() ?? null })),
        scene: scene && {
            id: scene.id,
            name: scene.name,
            width: scene.width,
            height: scene.height,
            grid: scene.grid,
            image: withBasePath(`/api/campaigns/${master.campaignId}/maps/${scene.mapId}/versions/${scene.mapVersionId}/image`),
            thumbnail: withBasePath(`/api/campaigns/${master.campaignId}/maps/${scene.mapId}/versions/${scene.mapVersionId}/thumbnail`),
            live: !!scene.floor,
            stale: placed && !!doc.mapKey && doc.mapKey !== scene.mapKey,
        },
        lost: state.lost,
        scenes: scenes.map((row) => ({ id: String(row._id), name: row.name, linked: script.linked.has(String(row._id)), open: open.has(String(row._id)) })),
        issues: issuesOf(formation(units, doc.waves), heroes, state),
        problems: { start: start.problems, waves: Object.fromEntries(waves.map(([id, { problems }]) => [id, problems])) },
        stamps: { start: start.stamp, waves: Object.fromEntries(waves.map(([id, { stamp }]) => [id, stamp])) },
        combat: { status: fight.status, mine, ends: state.ends, round: fight.round, fighters: mine ? fight.slots.map((slot) => slot.key).filter((key) => own.has(key)) : [], lines: (mine && doc.started?.lines) || [] },
        started: doc.started?.at.toISOString() ?? null,
        estimate: doc.started?.estimate ?? null,
        outcome: doc.outcome && { kind: doc.outcome.kind, note: doc.outcome.note, at: doc.outcome.at.toISOString(), alternative: doc.outcome.alternative ?? null },
        alternatives: doc.alternatives ?? [],
        experience: planningOf(campaign).defaults.experience,
        clock,
        draft,
    }
}
