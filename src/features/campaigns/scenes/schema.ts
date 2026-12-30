import { z } from "zod"
import type { Grid, Dimensions, MapVideo } from "../maps/schema"
import type { Exposure } from "../scene-prep/constants"

export const objectId = z.string().regex(/^[a-f0-9]{24}$/)
export const sceneInput = z.strictObject({ name: z.string().trim().min(1).max(120), mapId: objectId, mapVersionId: objectId })
export type SceneInput = z.infer<typeof sceneInput>
export type Preview = Dimensions & { image: string; /** Miniatura da mesma versão, mostrada enquanto a imagem carrega. */ thumbnail?: string; grid: Grid; video?: MapVideo }
/** `active`: a cena da mesa. `floor`: outro andar que está na mesa com ela. `ready` e `pending`: fora da mesa. */
export type SceneState = "active" | "floor" | "ready" | "pending"
/** O que impede a cena de ir para a mesa. `floor`: o problema é de outro andar do lugar. */
export type SceneProblem = { reason: "map" | "grid" | "tokens" | "barriers"; sceneId: string; floor?: string }
/** Preparação guardada que os jogadores ainda não veem, contada só para o mestre (DND-159). */
export type PendingChanges = {
    tokens: { added: number; changed: number; removed: number }
    walls: number
    doors: number
    settings: string[]
    name?: { from: string; to: string }
    map?: { from: string; to: string }
    /** Guardados por um encontro: entram quando o mestre o inicia ou chama o reforço, e não por aqui. */
    reserved: number
    /** A mesa mudou no mesmo ponto: aplicar não é possível, copiar e descartar são. */
    conflict: boolean
}
export type Scene = SceneInput &
    Preview & {
        id: string
        revision: number
        mapName: string
        mapVersion: number
        thumbnail: string
        exposure?: Exposure | null
        state: SceneState
        /** Nome do andar, quando a cena é um dos andares na mesa. */
        floor?: string
        missing: SceneProblem[]
        pending: PendingChanges | null
        /** O que os jogadores veem agora, quando a cena na mesa guarda outro nome ou outro mapa. */
        live: { name: string; mapName: string; mapVersion: number; thumbnail: string } | null
    }
/** Cena cujo mapa não existe mais: continua na lista para o mestre escolher outro. */
export type BrokenScene = { id: string; name: string; revision: number }
export type Library = {
    items: Scene[]
    broken: BrokenScene[]
    version: number
    /** Avança a cada troca da cena ativa, também entre andares: ativar leva a que a tela mostrava. */
    selection: number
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
