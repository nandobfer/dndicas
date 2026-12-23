import { withBasePath } from "@/lib/base-path"
import { entered, inWave } from "../../encounters/lineup"
import type { EncounterDto } from "../../encounters/dto"
import { Scenes } from "../../models/scenes"
import type { Master } from "../materials/access"
import { isMine, issuesOf, loadEncounter, problemsOf, readEncounterScript } from "./load"

/** O encontro para a tela do mestre (DND-137), com a conferência já feita. */
export async function readEncounter(master: Master, sessionId: string, blockId: string): Promise<EncounterDto> {
    const script = await readEncounterScript(master, sessionId, blockId)
    const state = await loadEncounter(master, sessionId, blockId, script)
    const { doc, units, heroes, scene, floors, fight } = state
    const scenes = await Scenes.find({ campaignId: master.campaignId }).select("name").sort({ updatedAt: -1 }).lean()
    const open = new Set(floors.map((floor) => floor.sceneId))
    const placed = doc.areas.length > 0 || [...doc.units, ...doc.party].some((row) => row.position)
    const party = heroes.filter((hero) => !hero.out)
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
        issues: issuesOf(units, heroes, state),
        problems: {
            start: problemsOf(entered(units, doc.waves), party, state),
            waves: Object.fromEntries(doc.waves.filter((wave) => !wave.appliedAt).map((wave) => [wave.id, problemsOf(inWave(units, wave.id), [], state)])),
        },
        combat: { status: fight.status, mine: isMine(doc, fight), round: fight.round },
        started: doc.started?.at.toISOString() ?? null,
        outcome: doc.outcome && { ...doc.outcome, at: doc.outcome.at.toISOString() },
    }
}
