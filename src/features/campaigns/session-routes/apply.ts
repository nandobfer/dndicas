import { CLUE_LOCKED, ROUTE_LIMITS as L, type EditableRoute } from "./constants"
import { cluesOf, fixedBy, routeScenes, scenePrint } from "./effective"
import type { RouteCommand } from "./schema"
import type { RouteExtra, RoutePlan, RouteScene, RouteScript } from "./types"

/** O que o mestre muda num caminho (DND-175). Módulo puro: quem grava é `server/session-routes/commands.ts`. */

export class RouteError extends Error {
    constructor(
        message: string,
        /** O roteiro ou o caminho já não tem o que se quer mudar. */
        readonly missing = false,
    ) {
        super(message)
    }
}

const gone = () => new RouteError("Esta cena não está mais na sessão.", true)
/** Linha que não muda nada não se guarda: a cena volta a ser a do roteiro. */
const idle = (row: RouteScene) => row.mode === "keep" && !row.locked && !row.how && !row.transition
const put = (plan: RoutePlan, row: RouteScene): RoutePlan => ({ ...plan, scenes: [...plan.scenes.filter((other) => other.id !== row.id), ...(idle(row) ? [] : [row])] })

export function applyRoute(plan: RoutePlan, command: RouteCommand, script: RouteScript, added: readonly string[]): RoutePlan {
    const route = { key: command.route as EditableRoute, plan, added }
    if (command.type === "target") return { ...plan, target: command.minutes }
    if (command.type === "clue") {
        const clue = cluesOf(script.blocks).find((block) => block.id === command.id)
        if (!clue) throw new RouteError("Esta pista não está mais no roteiro.", true)
        const others = plan.clues.filter((row) => row.id !== command.id)
        if (!command.to) return { ...plan, clues: others }
        if (clue.locked) throw new RouteError(CLUE_LOCKED)
        const to = routeScenes(script, route).find((scene) => scene.id === command.to!.sceneId)
        if (!to) throw gone()
        if (to.out) throw new RouteError("Escolha uma cena que acontece neste caminho.")
        if (to.fixed === "played") throw new RouteError("Esta cena já aconteceu: escolha outra para a pista.")
        return { ...plan, clues: [...others, { id: command.id, ...command.to }] }
    }
    if (command.type === "extra-remove") {
        if (!plan.extras.some((extra) => extra.id === command.id)) throw new RouteError("Esta cena não está mais no caminho.", true)
        return withoutExtra(plan, command.id)
    }
    if (command.type === "extra") {
        const { extra } = command
        if (script.scenes.some((scene) => scene.id === extra.id)) throw new RouteError("Esta cena já está no roteiro. Edite-a por lá.")
        if (extra.after !== null && !script.scenes.some((scene) => scene.id === extra.after)) throw gone()
        const at = plan.extras.findIndex((row) => row.id === extra.id)
        if (at < 0 && plan.extras.length >= L.extras) throw new RouteError(`Um caminho aceita até ${L.extras} cenas novas.`)
        return { ...plan, extras: at < 0 ? [...plan.extras, extra] : plan.extras.with(at, extra) }
    }
    const scene = script.scenes.find((row) => row.id === command.id)
    if (command.type === "lock") {
        const extra = plan.extras.findIndex((row) => row.id === command.id)
        if (extra >= 0) return { ...plan, extras: plan.extras.with(extra, { ...plan.extras[extra]!, locked: command.locked }) }
        if (!scene) throw gone()
        const row = plan.scenes.find((item) => item.id === command.id) ?? { id: command.id, mode: "keep" as const, minutes: null, how: "", transition: "", locked: false, print: scenePrint(scene, script.blocks) }
        return put(plan, { ...row, locked: command.locked })
    }
    if (!scene) throw gone()
    if (command.route !== "extended" && added.includes(scene.id)) throw new RouteError("Esta cena só existe no Estendido.")
    const fixed = fixedBy(scene, script.blocks)
    if (fixed === "played") throw new RouteError("Esta cena já aconteceu e é a mesma em todos os caminhos.")
    if (fixed && (command.mode === "skip" || command.mode === "condense")) throw new RouteError("Esta cena tem um trecho bloqueado. Desbloqueie-o no roteiro antes de pular ou condensar.")
    const { mode, how, transition } = command
    const minutes = mode === "condense" || mode === "expand" ? command.minutes : null
    return put(plan, { id: scene.id, mode, minutes, how, transition, locked: plan.scenes.find((row) => row.id === scene.id)?.locked ?? false, print: scenePrint(scene, script.blocks) })
}

/** A pista que estava nela volta a procurar lugar. */
const withoutExtra = (plan: RoutePlan, id: string): RoutePlan => ({ ...plan, extras: plan.extras.filter((extra) => extra.id !== id), clues: plan.clues.filter((row) => row.sceneId !== id) })

/** O que a IA propôs, sem mexer no que o mestre travou nem no que o roteiro não deixa mudar. */
export function proposedPlan(before: RoutePlan, proposal: RoutePlan, script: RouteScript, key: EditableRoute, added: readonly string[]): RoutePlan {
    const kept = new Map(before.scenes.filter((row) => row.locked).map((row) => [row.id, row]))
    const scenes = script.scenes.flatMap((scene): RouteScene[] => {
        const locked = kept.get(scene.id)
        if (locked) return [locked]
        const row = proposal.scenes.find((item) => item.id === scene.id)
        const fixed = fixedBy(scene, script.blocks)
        if (!row || fixed === "played" || (key !== "extended" && added.includes(scene.id))) return []
        if (fixed && (row.mode === "skip" || row.mode === "condense")) return []
        return idle(row) ? [] : [row]
    })
    const mine = before.extras.filter((extra) => extra.locked)
    const extras: RouteExtra[] = key === "extended" ? [...mine, ...proposal.extras].slice(0, Math.max(mine.length, L.extras)) : []
    const plan: RoutePlan = { target: proposal.target, scenes, extras, clues: [] }
    const here = new Set(routeScenes(script, { key, plan, added }).flatMap((scene) => (scene.out || scene.fixed === "played" ? [] : [scene.id])))
    const locked = new Set(cluesOf(script.blocks).flatMap((block) => (block.locked ? [block.id] : [])))
    // O destino que o mestre deu à pista vale mais que o da proposta, enquanto a cena continuar no caminho.
    const clues = new Map([...proposal.clues.filter((row) => !locked.has(row.id)), ...before.clues].flatMap((row) => (here.has(row.sceneId) ? [[row.id, row] as const] : [])))
    return { ...plan, clues: [...clues.values()] }
}
