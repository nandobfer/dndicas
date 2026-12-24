import type { Comparison } from "./compare"
import type { NightDto } from "./dto"
import type { Divergence } from "./types"

/** A história contada de novo, sessão por sessão (DND-133). Nunca começa sozinha. Módulo puro. */
export interface PlaybackFrame {
    nightId: string
    title: string
    startedAt: number
    /** Itens vividos nesta sessão. */
    fresh: ReadonlySet<string>
    /** Vividos até aqui, com os desta sessão. */
    lived: ReadonlySet<string>
    /** Improvisos que ainda não aconteceram. */
    hidden: ReadonlySet<string>
    /** Onde a história estava no fim dela. */
    nowId: string | null
    /** Divergências conhecidas até aqui, da mais nova à mais antiga. */
    divergences: readonly Divergence[]
}

/** Quanto cada sessão fica na tela. */
export const FRAME_MS = 2600

export function playbackFrames(nights: readonly NightDto[], { trail, ghosts }: Pick<Comparison, "trail" | "ghosts">, divergences: readonly Divergence[]): PlaybackFrame[] {
    const lived = new Set(trail.filter((row) => !row.step.nightId).map((row) => row.nodeId))
    const known = new Set(divergences.filter((row) => !row.nightId).map((row) => row.key))
    const improvised = [...ghosts].flatMap(([id, kind]) => (kind === "improvised" ? [id] : []))
    let nowId = [...lived].at(-1) ?? null
    return nights.flatMap((night) => {
        const own = trail.filter((row) => row.step.nightId === night.id).map((row) => row.nodeId)
        const told = divergences.filter((row) => row.nightId === night.id)
        if (!own.length && !told.length) return []
        for (const id of own) lived.add(id)
        for (const row of told) known.add(row.key)
        nowId = own.at(-1) ?? nowId
        return [{ nightId: night.id, title: night.title, startedAt: night.startedAt, fresh: new Set(own), lived: new Set(lived), hidden: new Set(improvised.filter((id) => !lived.has(id))), nowId, divergences: divergences.filter((row) => known.has(row.key)) }]
    })
}
