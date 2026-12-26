import { withBasePath } from "@/lib/base-path"
import { entered, formation, inWave } from "../../encounters/lineup"
import type { EncounterDto } from "../../encounters/dto"
import { Scenes } from "../../models/scenes"
import { groupOf } from "../defaults"
import type { Master } from "../materials/access"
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
            live: !!scene.floor,
            stale: placed && !!doc.mapKey && doc.mapKey !== scene.mapKey,
        },
        lost: state.lost,
        scenes: scenes.map((row) => ({ id: String(row._id), name: row.name, linked: script.linked.has(String(row._id)), open: open.has(String(row._id)) })),
        issues: issuesOf(formation(units, doc.waves), heroes, state),
        problems: { start: start.problems, waves: Object.fromEntries(waves.map(([id, { problems }]) => [id, problems])) },
        stamps: { start: start.stamp, waves: Object.fromEntries(waves.map(([id, { stamp }]) => [id, stamp])) },
        combat: { status: fight.status, mine: isMine(doc, fight), ends: state.ends, round: fight.round },
        started: doc.started?.at.toISOString() ?? null,
        outcome: doc.outcome && { ...doc.outcome, at: doc.outcome.at.toISOString() },
    }
}
