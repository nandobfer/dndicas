import type { PlanPacing } from "../chapters/types"
import { budgetOf, fitOf, unknownText } from "../format/budget"
import { planTree } from "../plan/tree"
import type { PlanContent } from "../plan/types"
import type { PrepBlock } from "./types"

/** Quanto a sessão leva (DND-130). A IA e o mestre dizem os minutos de cada cena; quem soma é o servidor e a tela. Módulo puro. */

export interface PrepTiming {
    /** Cenas obrigatórias, em minutos. */
    required: number
    optional: number
    /** Quanto o grupo joga; nulo se o mestre não disse. */
    target: number | null
    /** Cenas ainda sem duração: a soma está incompleta. */
    missing: number
    /** `over`: as obrigatórias já passam da duração; `short`: nem com as opcionais ela é preenchida; `unknown`: one-shot sem duração, não há com o que comparar. */
    fit: "ok" | "over" | "short" | "unknown" | null
    /** Só na one-shot (DND-169): a parte da duração que fica livre. */
    slack?: number
}

/** O lugar da sessão na one-shot (DND-169). */
export interface SessionPlace {
    at: number
    of: number
    /** A aventura termina nela. Um capítulo seguinte ainda sem sessões também é continuação. */
    last: boolean
}
export function placeOf(content: Pick<PlanContent, "nodes">, sessionId: string, planned: number | null): SessionPlace | null {
    const tree = planTree(content)
    const sessions = tree.sequence.filter((node) => node.kind === "session")
    const index = sessions.findIndex((node) => node.id === sessionId)
    if (index < 0) return null
    const chapters = tree.childrenOf(null).filter((node) => node.kind === "chapter")
    const last = index === sessions.length - 1 && chapters.at(-1)?.id === sessions[index]!.parentId
    return { at: index + 1, of: last ? index + 1 : Math.max(index + 2, sessions.length, planned ?? 0), last }
}

/** Folga antes de avisar: estimativa de mesa não é cronômetro. */
const SLACK = 0.1

export function timingOf(sceneIds: readonly string[], blocks: readonly Pick<PrepBlock, "sceneId" | "removed" | "content">[], pacing: Pick<PlanPacing, "minutes">, oneShot = false): PrepTiming {
    const pace = new Map(blocks.flatMap((block) => (block.sceneId && !block.removed && block.content.kind === "pace" ? [[block.sceneId, block.content] as const] : [])))
    const timing: PrepTiming = { required: 0, optional: 0, target: pacing.minutes, missing: 0, fit: null }
    for (const id of sceneIds) {
        const scene = pace.get(id)
        if (!scene?.minutes) timing.missing++
        else timing[scene.required ? "required" : "optional"] += scene.minutes
    }
    const { target, required, optional, missing } = timing
    // A one-shot guarda a folga e não passa dela: o fim da aventura é o que ficaria de fora.
    if (oneShot && target) {
        const { slack, session } = budgetOf({ sessions: 1, minutes: target })
        const parts = [{ id: "", title: "", minutes: required, required: true }, { id: "", title: "", minutes: optional, required: false }]
        const { fit } = fitOf(parts, session)
        return { ...timing, slack: slack!, fit: !sceneIds.length ? null : fit === "over" ? "over" : fit === "spare" && !missing ? "short" : "ok" }
    }
    if (oneShot) return { ...timing, fit: sceneIds.length ? "unknown" : null }
    if (target && sceneIds.length) timing.fit = required > target * (1 + SLACK) ? "over" : !missing && required + optional < target * (1 - SLACK * 2) ? "short" : "ok"
    return timing
}

export function timeText(minutes: number): string {
    const [hours, rest] = [Math.floor(minutes / 60), minutes % 60]
    return hours ? `${hours} h${rest ? ` ${rest} min` : ""}` : `${rest} min`
}

/** O que dizer ao mestre quando a soma não cabe na noite. */
export function timingWarning({ fit, required, optional, target, slack }: PrepTiming): string | null {
    if (fit === "unknown") return unknownText({ sessions: 1, minutes: null })
    if (slack !== undefined && fit === "over") return `As cenas obrigatórias somam ${timeText(required)}, ${timeText(required - (target! - slack))} a mais do que cabe com a folga. Torne alguma opcional ou encurte.`
    if (fit === "over") return `As cenas obrigatórias somam ${timeText(required)}, e o grupo joga ${timeText(target!)}. Torne alguma opcional ou encurte.`
    if (fit === "short") return `As cenas somam ${timeText(required + optional)}, e o grupo joga ${timeText(target!)}. Talvez falte assunto.`
    return null
}
