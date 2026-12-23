import type { PlanPacing } from "../chapters/types"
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
    /** `over`: as obrigatórias já passam da duração; `short`: nem com as opcionais ela é preenchida. */
    fit: "ok" | "over" | "short" | null
}

/** Folga antes de avisar: estimativa de mesa não é cronômetro. */
const SLACK = 0.1

export function timingOf(sceneIds: readonly string[], blocks: readonly PrepBlock[], pacing: Pick<PlanPacing, "minutes">): PrepTiming {
    const pace = new Map(blocks.flatMap((block) => (block.sceneId && !block.removed && block.content.kind === "pace" ? [[block.sceneId, block.content] as const] : [])))
    const timing: PrepTiming = { required: 0, optional: 0, target: pacing.minutes, missing: 0, fit: null }
    for (const id of sceneIds) {
        const scene = pace.get(id)
        if (!scene?.minutes) timing.missing++
        else timing[scene.required ? "required" : "optional"] += scene.minutes
    }
    const { target, required, optional, missing } = timing
    if (target && sceneIds.length) timing.fit = required > target * (1 + SLACK) ? "over" : !missing && required + optional < target * (1 - SLACK * 2) ? "short" : "ok"
    return timing
}

export function timeText(minutes: number): string {
    const [hours, rest] = [Math.floor(minutes / 60), minutes % 60]
    return hours ? `${hours} h${rest ? ` ${rest} min` : ""}` : `${rest} min`
}

/** O que dizer ao mestre quando a soma não cabe na noite. */
export function timingWarning({ fit, required, optional, target }: PrepTiming): string | null {
    if (fit === "over") return `As cenas obrigatórias somam ${timeText(required)}, e o grupo joga ${timeText(target!)}. Torne alguma opcional ou encurte.`
    if (fit === "short") return `As cenas somam ${timeText(required + optional)}, e o grupo joga ${timeText(target!)}. Talvez falte assunto.`
    return null
}
