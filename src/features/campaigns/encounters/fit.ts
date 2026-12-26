import type { PaceReading } from "../play/pacing"
import type { PaceSettings } from "../play/types"
import type { Duration, Range } from "./duration"

/** A luta cabe no tempo da partida? (DND-177) Só compara e avisa: nada aqui muda o combate. Módulo puro. */
const MINUTE = 60_000

export type Fit =
    /** Sem como comparar. */
    | { kind: "unknown"; why: "play" | "off" | "end" | "estimate" | "partial"; free: number | null }
    /** `free`: minutos livres até a hora de guardar tempo; negativo, ela já passou. `target`: a cena guardada; nula, o término combinado. */
    | { kind: "fits" | "tight" | "over"; free: number; target: string | null }

/** Minutos que sobram depois das outras cenas guardadas e do epílogo. A cena do próprio encontro não conta contra ele. */
export function freeTime({ remaining, reserved }: Pick<PaceReading, "remaining" | "reserved">, sceneId: string | null): number | null {
    if (remaining === null) return null
    const own = reserved.rows.find((row) => row.id === sceneId)
    return (remaining - (reserved.ms - (own?.left ?? 0))) / MINUTE
}

export function fitOf({ range, atLeast }: { range: Range | null } & Pick<Duration, "atLeast">, pacing: PaceReading | null, settings: PaceSettings | null, sceneId: string | null): Fit {
    if (!pacing || pacing.closed) return { kind: "unknown", why: "play", free: null }
    if (!settings?.on) return { kind: "unknown", why: "off", free: null }
    const free = freeTime(pacing, sceneId)
    if (free === null) return { kind: "unknown", why: "end", free: null }
    if (!range) return { kind: "unknown", why: "estimate", free }
    if (atLeast) return { kind: "unknown", why: "partial", free }
    const guarded = pacing.reserved.rows.filter((row) => row.id !== sceneId && row.left)
    const target = (guarded.find((row) => row.id === settings.climax) ?? guarded[0])?.title ?? null
    return { kind: range.max <= free ? "fits" : range.min <= free ? "tight" : "over", free, target }
}
