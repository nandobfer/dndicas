import type { Capability, EngineKind } from "@/features/vtt-engine/contracts"
import { bandOf } from "@/features/vtt-engine/diagnostics"
import type { Camera } from "../maps/geometry"
import type { QualityLevel } from "../table/quality"
import { sceneSizes, sizeOf, type SceneSize } from "./memory-telemetry"

/** Onde o tempo de um quadro é gasto. Cada trecho pertence a uma só. `checks`: conferência com o clássico. `other`: sem etapa própria. */
export const stages = ["plan", "map", "grid", "light", "sight", "fog", "drawings", "tokens", "compose", "checks", "other"] as const
export type Stage = (typeof stages)[number]
/** O que a pessoa fazia no quadro. */
export const activities = ["opening", "camera", "zoom", "tokens", "exploration", "light", "drawing", "simultaneous", "other"] as const
export type Activity = (typeof activities)[number]
/** O que o próprio trabalho da mesa anuncia. A câmera é comparada no quadro, e a abertura vem da cena. */
export type Marked = "tokens" | "exploration" | "light" | "drawing"

/** Motores que responderam dentro de um quadro. */
export type Kinds = Partial<Record<Capability, EngineKind>>
/** `none`: a etapa não precisou de motor neste quadro. */
export type StageEngine = EngineKind | "none"
const served: Partial<Record<Stage, readonly Capability[]>> = {
    plan: ["compose"],
    compose: ["compose"],
    map: ["map"],
    light: ["light"],
    sight: ["sight"],
    fog: ["fog"],
    tokens: ["movement"],
    drawings: ["measurement", "grid"],
}
export function engineOf(stage: Stage, kinds: Kinds): StageEngine {
    for (const capability of served[stage] ?? []) if (kinds[capability]) return kinds[capability]
    return "none"
}

/**
 * Luz e exploração são consequência de quem arrasta ou move a câmera: só dão nome ao quadro quando não há gesto. Dois gestos ao mesmo tempo
 * não são amostra de nenhum deles.
 */
export function activityOf(opening: boolean, before: Camera | undefined, now: Camera, marks: ReadonlySet<Marked>): Activity {
    if (opening) return "opening"
    const gestures: Activity[] = []
    if (before && before.zoom !== now.zoom) gestures.push("zoom")
    else if (before && (before.x !== now.x || before.y !== now.y)) gestures.push("camera")
    if (marks.has("tokens")) gestures.push("tokens")
    if (marks.has("drawing")) gestures.push("drawing")
    if (gestures.length > 1) return "simultaneous"
    return gestures[0] ?? (marks.has("exploration") ? "exploration" : marks.has("light") ? "light" : "other")
}

/** Quantidades da cena, como esta pessoa a vê, e a qualidade em vigor. */
export type Content = { pixels: number; tokens: number; walls: number; quality: QualityLevel }
const wallSizes = { none: "small", small: "small", medium: "medium", large: "large", huge: "large" } as const satisfies Record<ReturnType<typeof bandOf>, SceneSize>
/** Faixa de complexidade: a maior entre mapa, Canvas, tokens e paredes. */
export function complexityOf({ pixels, tokens, walls }: Omit<Content, "quality">, canvas: number): SceneSize {
    const each = [sizeOf(pixels), sizeOf(canvas), tokens <= 20 ? "small" : tokens <= 80 ? "medium" : "large", wallSizes[bandOf(walls)]] as const
    return sceneSizes[Math.max(...each.map((size) => sceneSizes.indexOf(size)))]
}
