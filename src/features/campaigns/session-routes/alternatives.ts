import type { PrepRef } from "../session-prep/schema"
import { refsOf, sameRef } from "../session-prep/types"
import { cluesOf, routeScenes } from "./effective"
import type { Route, RouteClue, RouteScript } from "./types"

/** Como salvar uma pista que o caminho perdeu, sem chamar a IA (DND-175). Módulo puro. */

export interface ClueAlternatives {
    /** Cenas mantidas em que a mesma fonte já aparece: a pista chega lá do mesmo jeito. */
    source: RouteClue[]
    /** As demais cenas em que o mestre pode pô-la. */
    scenes: { id: string; title: string }[]
    /** A cena dela, quando dá para encurtar em vez de pular. */
    condense: { id: string; title: string } | null
}

export function clueAlternatives(script: RouteScript, route: Route, clueId: string): ClueAlternatives | null {
    const clue = cluesOf(script.blocks).find((block) => block.id === clueId)
    if (!clue || !route.plan) return null
    const all = routeScenes(script, route)
    const played = new Set(script.scenes.flatMap((scene) => (scene.played ? [scene.id] : [])))
    const open = all.filter((scene) => !scene.out && !played.has(scene.id))
    const present = (id: string, ref: PrepRef) => {
        const involved = script.scenes.find((scene) => scene.id === id)?.involved ?? all.find((scene) => scene.id === id)?.extra?.involved ?? []
        return (ref.type === "entry" && involved.includes(ref.id)) || script.blocks.some((block) => !block.removed && block.sceneId === id && block.id !== clueId && refsOf(block.content).some((other) => sameRef(other, ref)))
    }
    const source = open.flatMap((scene) => {
        const way = clue.content.ways.find((row) => row.source && present(scene.id, row.source))
        return way ? [{ id: clueId, sceneId: scene.id, text: way.text, source: way.source }] : []
    })
    const used = new Set(source.map((row) => row.sceneId))
    const from = all.find((scene) => scene.id === clue.sceneId)
    return {
        source,
        scenes: open.flatMap(({ id, title }) => (used.has(id) ? [] : [{ id, title }])),
        // A que só existe no Estendido fica de fora dos outros caminhos inteira.
        condense: from?.out && !(route.key !== "extended" && route.added.includes(from.id)) ? { id: from.id, title: from.title } : null,
    }
}
