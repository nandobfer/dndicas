import { planTree } from "../plan/tree"
import type { PlanCommand } from "../plan/schema"
import type { PlanContent } from "../plan/types"
import type { PrepBlock } from "./types"

/** Lugar de cada trecho e o que segue uma sessão que foi unida a outra (DND-130). Módulo puro: a tela e o servidor fazem a mesma conta. */

export const aliveIn = (blocks: readonly PrepBlock[], sceneId: string | null) => blocks.filter((block) => block.sceneId === sceneId && !block.removed).sort((a, b) => a.order - b.order)

/** Põe o trecho na posição `index` entre os que se veem ali (nulo: no fim) e renumera o lugar. */
export function placeBlock(blocks: readonly PrepBlock[], block: PrepBlock, sceneId: string | null, index: number | null): PrepBlock[] {
    const others = blocks.filter((row) => row.id !== block.id)
    const list = aliveIn(others, sceneId)
    list.splice(Math.min(index ?? list.length, list.length), 0, { ...block, sceneId })
    const order = new Map(list.map((row, i) => [row.id, i]))
    return [...others, { ...block, sceneId }].map((row) => (order.has(row.id) ? { ...row, order: order.get(row.id)! } : row))
}

/** Onde a cena de posição `index` fica entre tudo o que há na sessão, que também pode ter marcos. */
export function sceneIndex(content: Pick<PlanContent, "nodes">, sessionId: string, id: string, index: number | null): number | null {
    const siblings = planTree(content).childrenOf(sessionId).filter((node) => node.id !== id)
    const scenes = siblings.filter((node) => node.kind === "scene")
    const next = index === null ? undefined : scenes[index]
    if (next) return siblings.indexOf(next)
    return scenes.length ? siblings.indexOf(scenes.at(-1)!) + 1 : null
}

/** As uniões que a própria edição diz fazer. */
export const joinsOf = (commands: readonly PlanCommand[]) => new Map(commands.flatMap((command) => (command.type === "remove" && command.into ? [[command.id, command.into] as const] : [])))

/**
 * Sessões que saíram do plano e a que ficou com o que era delas. `said` é o que a edição declarou; sem isso, como ao restaurar uma
 * versão do plano, vale para onde foi o conteúdo.
 */
export function joinedSessions(before: Pick<PlanContent, "nodes">, after: Pick<PlanContent, "nodes">, said: ReadonlyMap<string, string> = new Map()): Map<string, string> {
    const now = new Map(after.nodes.map((node) => [node.id, node]))
    const gone = before.nodes.filter((node) => node.kind === "session" && !now.has(node.id))
    const joined = new Map<string, string>()
    for (const session of gone) {
        let into = said.get(session.id)
        for (let i = 0; into && !now.has(into) && i < said.size; i++) into = said.get(into)
        if (into && now.has(into)) {
            joined.set(session.id, into)
            continue
        }
        const child = before.nodes.find((node) => node.parentId === session.id && now.get(now.get(node.id)?.parentId ?? "")?.kind === "session")
        const covers = new Set(session.session?.covers.map((cover) => cover.id))
        const holder = child ? now.get(child.id)!.parentId : after.nodes.find((node) => node.kind === "session" && node.session?.covers.some((cover) => covers.has(cover.id)))?.id
        if (holder) joined.set(session.id, holder)
    }
    return joined
}
