import type { Place } from "../floors/schema"
import type { Scene } from "./schema"

/** O que muda para os jogadores ao publicar uma cena, dito antes de confirmar. */
export function publishText(active: { name: string } | null | undefined, place: Pick<Place, "name" | "floors"> | undefined): string {
    const whole = place && place.floors.length > 1 ? `Todos os andares de “${place.name}” vão juntos para a mesa. ` : ""
    return active ? `${whole}A publicação substituirá “${active.name}” na mesa de todos os participantes.` : `${whole}Esta cena ficará visível para todos os participantes.`
}

type Going = Pick<Scene, "id" | "mapVersionId" | "exposure">
/** Identidade do que vai para a mesa: cada andar, com a versão do arquivo e a classificação. Igual na tela e no servidor (DND-136). */
export const publicationStamp = (rows: readonly Going[]) =>
    rows
        .map((row) => `${row.id}:${row.mapVersionId}:${row.exposure ?? "none"}`)
        .sort()
        .join(",")

/** O que iria para a mesa com esta cena, contando todos os andares do lugar. `secret`: os mapas marcados como “Só mestre”. */
export function publicationOf(scene: Going & Pick<Scene, "mapName">, place: Pick<Place, "floors"> | undefined, scenes: readonly (Going & Pick<Scene, "mapName">)[]): { stamp: string; secret: string[] } {
    const ids = new Set([scene.id, ...(place?.floors.map((floor) => floor.sceneId) ?? [])])
    const going = [scene, ...scenes.filter((row) => row.id !== scene.id && ids.has(row.id))]
    return { stamp: publicationStamp(going), secret: [...new Set(going.filter((row) => row.exposure === "master").map((row) => row.mapName))] }
}
