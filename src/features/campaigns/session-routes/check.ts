import { impossibleNodes } from "../plan/reachability"
import type { PlanContent } from "../plan/types"
import { planTree } from "../plan/tree"
import { PREP_LIMITS } from "../session-prep/constants"
import { timeText, timingWarning } from "../session-prep/timing"
import { independentRoutes } from "../session-prep/types"
import { cluePlaces, cluesOf, routeScenes, routeTiming, skippedIn } from "./effective"
import { PLANNED, type Route, type RouteIssue, type RouteScript } from "./types"

/**
 * O que as outras sessões têm, já no caminho de cada uma. Só conta o registro que é a própria pista no Diário:
 * duas pistas sobre o mesmo NPC não dizem a mesma coisa.
 */
export interface OtherSession {
    title: string
    /** Pistas do Diário citadas lá. */
    cites: ReadonlySet<string>
    /** As que alguma pista de lá ainda deixa descobrir. */
    clues: ReadonlySet<string>
}
export interface RouteCheckInput {
    script: RouteScript
    content: Pick<PlanContent, "nodes">
    /** Duração da noite no roteiro. */
    minutes: number | null
    oneShot: boolean
    others: readonly OtherSession[]
    /** O que falta na mesa, por cena, como o roteiro mostra. */
    pending: ReadonlyMap<string, readonly string[]>
}

const quoted = (text: string) => `“${text || "Sem nome"}”`

/** Itens que ficam no caminho mas dependem de algo que saiu. Só conta o que se cumpria em `before`. */
export function broken(content: Pick<PlanContent, "nodes">, gone: ReadonlySet<string>, before: ReadonlySet<string>) {
    if (!gone.size) return []
    const tree = planTree(content)
    const inside = new Set([...gone].flatMap((id) => tree.subtreeOf(id).map((node) => node.id)))
    const known = impossibleNodes(content, before)
    const now = impossibleNodes(content, gone)
    return content.nodes.flatMap((node) => {
        if (!now.has(node.id) || known.has(node.id) || inside.has(node.id)) return []
        const need = node.requires.flatMap((group) => {
            const missing = group.nodeIds.filter((id) => now.has(id))
            return missing.length && (group.mode === "all" || missing.length === group.nodeIds.length) ? missing : []
        })
        // Dentro de um lugar que já não acontece, só o lugar avisa.
        return need.length ? [{ node, need: tree.byId.get(need.find((id) => inside.has(id)) ?? need[0]!) }] : []
    })
}

/**
 * O que este caminho deixa em aberto (DND-175). Só impede o que ele mesmo quebrou: o que já era assim no Planejado vira aviso, e voltar
 * ao Planejado nunca é impedido.
 */
export function checkRoute({ script, content, minutes, oneShot, others, pending }: RouteCheckInput, route: Route): RouteIssue[] {
    const issues: RouteIssue[] = []
    // O Planejado adaptado durante a partida também tira cenas (DND-178).
    const own = route.key !== "planned" || !!route.adapted
    const add = (kind: RouteIssue["kind"], id: string, text: string, { block = false, sceneId = null, clueId = null }: { block?: boolean; sceneId?: string | null; clueId?: string | null } = {}) =>
        issues.push({ key: `${kind}:${id}`, kind, level: block && own ? "block" : "warn", text, sceneId, clueId })
    const baseline = { ...PLANNED, added: route.added }
    const scenes = routeScenes(script, route)
    const kept = scenes.filter((scene) => !scene.out)
    if (script.scenes.length && !kept.length) add("empty", "", "Nenhuma cena acontece neste caminho. Mantenha ao menos uma.", { block: true })

    const places = cluePlaces(script, route)
    const originals = cluePlaces(script, baseline)
    for (const { id, sceneId, content: clue } of cluesOf(script.blocks)) {
        const place = places.get(id)!
        const entry = clue.ref?.type === "entry" ? clue.ref.id : null
        const at = { sceneId, clueId: id }
        if (!place.lost) {
            if (clue.important && independentRoutes(place.ways) < PREP_LIMITS.routes) add("single", id, `A pista importante ${quoted(clue.title)} só pode ser descoberta de uma forma neste caminho.`, { sceneId: place.sceneId, clueId: id })
            continue
        }
        if (originals.get(id)!.lost) continue
        const offered = entry ? others.find((other) => other.clues.has(entry)) : undefined
        const cited = entry ? others.find((other) => other.cites.has(entry)) : undefined
        if (clue.important && !offered) add("clue", id, `Ninguém consegue descobrir ${quoted(clue.title)} neste caminho, e ela é importante.`, { ...at, block: true })
        else if (offered) add("elsewhere", id, `${quoted(clue.title)} sai desta sessão, mas ainda pode ser descoberta em ${quoted(offered.title)}.`, at)
        else if (cited) add("elsewhere", id, `${quoted(clue.title)} sai desta sessão, e ${quoted(cited.title)} conta com ela.`, at)
    }

    const here = new Set(script.scenes.map((scene) => scene.id))
    for (const { node, need } of broken(content, skippedIn(script, route), skippedIn(script, baseline)))
        add("depends", node.id, `${quoted(node.title)} depende de ${quoted(need?.title ?? "algo que saiu")}, que não acontece neste caminho.`, { block: true, sceneId: here.has(node.id) ? node.id : need && here.has(need.id) ? need.id : null })

    for (const scene of scenes) {
        const at = { sceneId: scene.id }
        if (scene.changed) add("changed", scene.id, `${quoted(scene.title)} mudou no roteiro depois desta proposta. Confira se ela ainda serve.`, at)
        if (scene.out) {
            if (route.plan && scene.mode === "skip" && !route.added.includes(scene.id)) {
                if (scene.required) add("required", scene.id, `${quoted(scene.title)} é obrigatória no roteiro e foi pulada.`, at)
                if (!scene.transition.trim()) add("transition", scene.id, `Falta dizer como a história passa por cima de ${quoted(scene.title)}.`, at)
            }
            continue
        }
        if (scene.minutes === null) add("duration", scene.id, `${quoted(scene.title)} está sem duração: a soma está incompleta.`, at)
        const missing = scene.extra ? (scene.extra.sceneId || scene.extra.imageId ? [] : ["mapa ou imagem"]) : (pending.get(scene.id) ?? [])
        if (missing.length) add("resource", scene.id, `Falta preparar em ${quoted(scene.title)}: ${missing.join(", ")}.`, at)
    }

    const timing = routeTiming(script, route, { minutes }, oneShot)
    const warning = timingWarning(timing)
    if (warning) add("time", "", timing.fit === "over" && own ? `As cenas obrigatórias somam ${timeText(timing.required)}, e este caminho deveria durar ${timeText(timing.target!)}.` : warning)
    return issues.sort((a, b) => Number(b.level === "block") - Number(a.level === "block"))
}
export const isBlocked = (issues: readonly RouteIssue[]) => issues.some((issue) => issue.level === "block")
