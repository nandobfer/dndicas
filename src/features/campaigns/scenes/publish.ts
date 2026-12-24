import type { Place } from "../floors/schema"
import type { Scene } from "./schema"

type Going = Pick<Scene, "id" | "mapVersionId" | "exposure">
/** Identidade do que vai para a mesa: cada andar, com a versão do arquivo e a classificação. Igual na tela e no servidor (DND-136). */
export const publicationStamp = (rows: readonly Going[]) =>
    rows
        .map((row) => `${row.id}:${row.mapVersionId}:${row.exposure ?? "none"}`)
        .sort()
        .join(",")

/**
 * Andares que entram na mesa ao ativar uma cena, na mesma regra na tela e no servidor (DND-159). Um lugar que já está na mesa só recebe o
 * andar escolhido: os outros continuam como estão, e um andar novo espera a vez dele. Vazio: a cena já está na mesa.
 */
export function entering(sceneId: string, place: { floors: readonly { sceneId: string }[] } | null | undefined, onTable: readonly string[]): string[] {
    if (onTable.includes(sceneId)) return []
    const floors = place?.floors.map((floor) => floor.sceneId) ?? []
    return floors.length < 2 || floors.some((id) => onTable.includes(id)) ? [sceneId] : floors
}

/** O que iria para a mesa com esta cena. `secret`: os mapas marcados como “Só mestre”, que pedem confirmação. */
export function publicationOf(
    scene: Going & Pick<Scene, "mapName">,
    place: Pick<Place, "floors"> | undefined,
    { items, published }: { items: readonly (Going & Pick<Scene, "mapName">)[]; published: readonly string[] },
): { stamp: string; secret: string[] } {
    const ids = entering(scene.id, place, published)
    const going = [scene, ...items.filter((row) => row.id !== scene.id)].filter((row) => ids.includes(row.id))
    return { stamp: publicationStamp(going), secret: [...new Set(going.filter((row) => row.exposure === "master").map((row) => row.mapName))] }
}
