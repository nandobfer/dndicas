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
export const joinsOf = (commands: readonly PlanCommand[]): Joins => Object.fromEntries(commands.flatMap((command) => (command.type === "remove" && command.into ? [[command.id, command.into]] : [])))

/** Sessões que saíram do plano e a que recebeu cada uma, sem pular etapas: C unida a B, e B unida a A. */
export type Joins = Readonly<Record<string, string>>
type Plan = Pick<PlanContent, "nodes">

/** A sessão do plano em que está hoje o que era de outra; nulo se ela saiu sem ser unida a nenhuma. */
export function holderIn(content: Plan, joins: Joins): (id: string) => string | null {
    const live = new Set(content.nodes.map((node) => node.id))
    return (id) => {
        const seen = new Set<string>()
        let at: string | undefined = id
        while (at && !live.has(at) && !seen.has(at)) {
            seen.add(at)
            at = joins[at]
        }
        return at && live.has(at) ? at : null
    }
}

/**
 * As uniões que valem depois de uma mudança do plano. `known` são as que ele já tinha e as que a edição, ou a versão restaurada, diz
 * ter; para a sessão que saiu sem destino conhecido, vale para onde foi o conteúdo dela.
 */
export function joinsAfter(before: Plan, after: Plan, known: Joins): Joins {
    const now = new Map(after.nodes.map((node) => [node.id, node]))
    const joins = Object.fromEntries(Object.entries(known).filter(([id]) => !now.has(id)))
    for (const session of before.nodes) {
        if (session.kind !== "session" || now.has(session.id) || holderIn(after, joins)(session.id)) continue
        const child = before.nodes.find((node) => node.parentId === session.id && now.get(now.get(node.id)?.parentId ?? "")?.kind === "session")
        const covers = new Set(session.session?.covers.map((cover) => cover.id))
        const holder = child ? now.get(child.id)!.parentId : after.nodes.find((node) => node.kind === "session" && node.session?.covers.some((cover) => covers.has(cover.id)))?.id
        if (holder) joins[session.id] = holder
    }
    return joins
}
