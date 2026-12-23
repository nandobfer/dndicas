import { z } from "zod"
import type { Grid, Dimensions, MapVideo } from "../maps/schema"
import type { Exposure } from "../scene-prep/constants"

export const objectId = z.string().regex(/^[a-f0-9]{24}$/)
export const sceneInput = z.strictObject({ name: z.string().trim().min(1).max(120), mapId: objectId, mapVersionId: objectId })
export type SceneInput = z.infer<typeof sceneInput>
export type Preview = Dimensions & { image: string; grid: Grid; video?: MapVideo }
export type Scene = SceneInput & Preview & { id: string; revision: number; mapName: string; mapVersion: number; thumbnail: string; exposure?: Exposure | null }
export type Library = {
    items: Scene[]
    version: number
    /** Cenas na mesa: todos os andares do lugar publicado ou só a cena ativa. */
    published: string[]
    active: Pick<Scene, "id" | "name" | "revision" | "mapName" | "mapVersion" | "thumbnail"> | null
}
export type Table = {
    version: number
    activeScene:
        | (Preview & {
              id: string
              name: string
              imageRevision: number
              /** Presente só quando o lugar publicado tem mais de um andar. */
              floor?: { name: string; elevation: number; unit: "m" | "ft" }
          })
        | null
}
