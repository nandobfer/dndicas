import { nameKey } from "../journal/aliases"
import { applyPlan } from "../plan/commands"
import { PLAN_LIMITS } from "../plan/constants"
import { planTree } from "../plan/tree"
import type { PlanContent, PlanNode } from "../plan/types"
import type { PrepBlock } from "./types"

/** As cenas que a IA propôs diante das que a sessão já tem (DND-130). Módulo puro. */

/** Nome e resumo de uma cena como a IA os escreveu. */
export interface WroteScene {
    id: string
    title: string
    summary: string
}
export interface ProposedScene extends WroteScene {
    involved: string[]
    /** A IA não a propôs: é do mestre e só ganhou roteiro. */
    kept: boolean
}

/** Cada cena proposta com o id da que ela atualiza ou um novo. A do mestre que a IA esqueceu continua, logo depois da vizinha que tinha antes; `row` nulo diz isso. */
export function settleScenes<T extends { claimed: string | null; title: string }>(known: readonly { id: string; title: string; mine: boolean }[], rows: readonly T[], create: () => string): { id: string; row: T | null }[] {
    const free = new Map(known.map((scene) => [scene.id, scene]))
    const take = (id: string | null | undefined) => (id && free.delete(id) ? id : null)
    const claimed = rows.map((row) => take(row.claimed))
    const out: { id: string; row: T | null }[] = rows.map((row, i) => ({ id: claimed[i] ?? take([...free.values()].find((scene) => nameKey(scene.title) === nameKey(row.title))?.id) ?? create(), row }))
    known.forEach((scene, i) => {
        if (!scene.mine || !free.has(scene.id)) return
        const before = known.slice(0, i).map((other) => other.id)
        const at = out.findLastIndex((row) => before.includes(row.id))
        out.splice(at + 1, 0, { id: scene.id, row: null })
    })
    return out
}

/** Uma cena da lista da rodada, enquanto o previsto chega em partes (DND-169). */
export interface OutlinedScene {
    id: string
    /** A cena da sessão que ela atualiza. */
    claimed: string | null
    title: string
    required: boolean
    minutes: number
    summary: readonly unknown[]
    involved: readonly string[]
    covers: readonly string[]
}
const union = <T,>(a: readonly T[], b: readonly T[]) => [...new Set([...a, ...b])]
/** Menos do que isto não é uma cena. */
const LEAST = 5
/**
 * A cena pronta que esta continua, pelo código ou pelo nome. Só vale a da mesma prioridade: juntar o que é “se der tempo” ao essencial
 * tiraria do mestre a opção de pular.
 */
export function readyScene<T extends OutlinedScene>(scenes: readonly T[], row: OutlinedScene): T | undefined {
    const cited = scenes.find((scene) => scene.id === row.claimed)
    if (cited?.required === row.required) return cited
    // O código é de uma cena da sessão que nenhuma parte trouxe ainda.
    if (row.claimed && !cited) return undefined
    return scenes.find((scene) => scene.required === row.required && nameKey(scene.title) === nameKey(row.title))
}
/**
 * As cenas de mais uma parte do previsto entre as que as partes anteriores já trouxeram. A que continua uma pronta (`readyScene`) soma
 * a ela o que esta parte acrescenta; a nova entra depois da que ela diz ou, sem dizer, segue a ordem da resposta.
 */
export function joinOutline<T extends OutlinedScene>(scenes: readonly T[], rows: readonly (T & { /** `first`: antes de todas. */ after: string | null })[]): T[] {
    const out = [...scenes]
    const ready = new Set(["first", ...scenes.map((scene) => scene.id)])
    const at = (id: string) => out.findIndex((scene) => scene.id === id)
    /** Depois de que cena pronta a resposta está, e a última que já entrou ali. */
    let anchor: string | null = null
    const last = new Map<string, string>()
    for (const row of rows) {
        const old = readyScene(scenes, row)
        if (old) {
            const now = out[at(old.id)]!
            out[at(old.id)] = { ...now, minutes: Math.min(PLAN_LIMITS.minutes, now.minutes + row.minutes), summary: [...now.summary, ...row.summary], involved: union(now.involved, row.involved), covers: union(now.covers, row.covers) }
            anchor = old.id
            continue
        }
        // Citou uma cena de outra prioridade: vira uma nova, ao lado dela.
        const cited = scenes.find((scene) => scene.id === row.claimed)
        if (row.after && ready.has(row.after)) anchor = row.after
        else if (cited) anchor = cited.id
        // `first` não é cena: sem nenhuma ali ainda, a posição é a do começo.
        out.splice(anchor ? at(last.get(anchor) ?? anchor) + 1 : out.length, 0, { ...row, claimed: cited ? null : row.claimed, minutes: Math.max(LEAST, row.minutes) })
        if (anchor) last.set(anchor, row.id)
    }
    return out
}

const asWritten = (node: PlanNode, last: WroteScene | undefined) => last?.title === node.title && last.summary === node.summary
/** O mestre a criou, mudou, ligou a algo da mesa ou mexeu no roteiro dela: a IA não a tira da sessão. */
export const isMine = (node: PlanNode, last: WroteScene | undefined, blocks: readonly PrepBlock[]) =>
    !asWritten(node, last) || Boolean(node.sceneId || node.imageId || node.entryId || node.requires.length) || blocks.some((block) => block.sceneId === node.id && !block.removed && (block.edited || block.locked))

/** Quantas cenas escritas pela IA são lembradas, contando as que o mestre tirou. */
const WROTE = 60

interface Round {
    proposed: readonly ProposedScene[]
    /** Cenas que a sessão tinha quando a rodada começou: a que não está mais foi tirada ou levada pelo mestre. */
    started: ReadonlySet<string>
    wrote: readonly WroteScene[]
    blocks: readonly PrepBlock[]
}
/** O plano com as cenas da rodada dentro da sessão; nada fora dela muda. As que já existiam ficam na ordem em que estão. */
export function planWithScenes(before: PlanContent, sessionId: string, { proposed, started, wrote, blocks }: Round): { plan: PlanContent; scenes: Set<string>; wrote: WroteScene[] } {
    let plan = before
    const children = () => planTree(plan).childrenOf(sessionId)
    const here = new Map(children().flatMap((node) => (node.kind === "scene" ? [[node.id, node] as const] : [])))
    const last = new Map(wrote.map((row) => [row.id, row]))
    const next = new Map(last)
    const scenes = new Set<string>()
    let previous: string | null = null
    for (const { id, title, summary, involved, kept } of proposed) {
        const node = here.get(id)
        if (!node && started.has(id)) continue
        if (!node) {
            const siblings = children()
            const at = previous ? siblings.findIndex((row) => row.id === previous) + 1 : Math.max(0, siblings.findIndex((row) => row.kind === "scene"))
            plan = applyPlan(plan, [{ type: "add", id, kind: "scene", parentId: sessionId, index: at, changes: { title, summary, involved, status: "prepared" } }])
            next.set(id, { id, title, summary })
        } else if (!kept && asWritten(node, last.get(id))) {
            plan = applyPlan(plan, [{ type: "update", id, changes: { title, summary, involved: [...new Set([...node.involved, ...involved])].slice(0, PLAN_LIMITS.involved) } }])
            next.set(id, { id, title, summary })
        }
        scenes.add(id)
        previous = id
    }
    const linked = new Set([...before.paths.flatMap((path) => [path.from, path.to]), ...before.nodes.flatMap((node) => [...node.requires.flatMap((group) => group.nodeIds), ...(node.milestone?.choices ?? []).flatMap((choice) => choice.targetId ?? [])])])
    for (const node of here.values()) {
        if (scenes.has(node.id)) continue
        if (!started.has(node.id) || linked.has(node.id) || isMine(node, last.get(node.id), blocks)) {
            scenes.add(node.id)
            continue
        }
        plan = applyPlan(plan, [{ type: "remove", id: node.id }])
        // Quem a tirou foi a própria IA: ela pode voltar a propô-la.
        next.delete(node.id)
    }
    plan = applyPlan(plan, [{ type: "update", id: sessionId, changes: { status: "prepared" } }])
    return { plan, scenes, wrote: [...next.values()].slice(-WROTE) }
}
