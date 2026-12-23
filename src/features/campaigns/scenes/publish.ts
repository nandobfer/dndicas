import type { Place } from "../floors/schema"
import type { Scene } from "./schema"

/** O que muda para os jogadores ao publicar uma cena, dito antes de confirmar. */
export function publishText(active: { name: string } | null | undefined, place: Pick<Place, "name" | "floors"> | undefined): string {
    const whole = place && place.floors.length > 1 ? `Todos os andares de “${place.name}” vão juntos para a mesa. ` : ""
    return active ? `${whole}A publicação substituirá “${active.name}” na mesa de todos os participantes.` : `${whole}Esta cena ficará visível para todos os participantes.`
}

/** Mapas marcados como “Só mestre” que iriam para a mesa com esta cena, contando todos os andares do lugar (DND-136). */
export function masterOnlyMaps(scene: Pick<Scene, "id" | "mapName" | "exposure">, place: Pick<Place, "floors"> | undefined, scenes: readonly Pick<Scene, "id" | "mapName" | "exposure">[]): string[] {
    const ids = new Set([scene.id, ...(place?.floors.map((floor) => floor.sceneId) ?? [])])
    const going = [scene, ...scenes.filter((row) => row.id !== scene.id)].filter((row) => ids.has(row.id) && row.exposure === "master")
    return [...new Set(going.map((row) => row.mapName))]
}
