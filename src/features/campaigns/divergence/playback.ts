import { planTree } from "../plan/tree"
import type { Comparison } from "./compare"
import type { DivergencesDto } from "./dto"
import type { PlayWhen } from "../play/when"
import type { Divergence } from "./types"

/** A história contada de novo, sessão por sessão (DND-133). Nunca começa sozinha. Módulo puro. */
export interface PlaybackFrame {
    nightId: string
    title: string
    startedAt: number
    when?: PlayWhen
    /** Itens vividos nesta sessão. */
    fresh: ReadonlySet<string>
    /** Vividos até aqui, com os desta sessão. */
    lived: ReadonlySet<string>
    /** O que só a história trouxe e que ela ainda não alcançou. */
    hidden: ReadonlySet<string>
    /** Onde a história estava no fim dela. */
    nowId: string | null
    /** Divergências conhecidas até aqui, da mais nova à mais antiga. */
    divergences: readonly Divergence[]
}

/** Quanto cada sessão fica na tela. */
export const FRAME_MS = 2600

export function playbackFrames({ nights, livedIn }: Pick<DivergencesDto, "nights" | "livedIn">, { content, trail, livedOnly }: Pick<Comparison, "content" | "trail" | "livedOnly">, divergences: readonly Divergence[]): PlaybackFrame[] {
    const lived = new Set(trail.filter((row) => !row.step.nightId).map((row) => row.nodeId))
    const known = new Set(divergences.filter((row) => !row.nightId).map((row) => row.key))
    const tree = planTree(content)
    /** Os itens vividos e os lugares onde estão: um capítulo que saiu do plano aparece com a primeira cena dele. */
    const reached = (ids: Iterable<string>) => new Set([...ids].flatMap((id) => [id, ...tree.ancestorsOf(id).map((node) => node.id)]))
    const later = [...reached(trail.map((row) => row.nodeId))].filter((id) => livedOnly.has(id))
    let nowId = [...lived].at(-1) ?? null
    // Uma sessão contada pelas cenas dela não é um passo do caminho, mas também foi vivida.
    const add = (nightId: string | null) => Object.entries(livedIn).forEach(([id, own]) => own === nightId && tree.byId.has(id) && lived.add(id))
    add(null)
    return nights.flatMap((night) => {
        const own = trail.filter((row) => row.step.nightId === night.id).map((row) => row.nodeId)
        const told = divergences.filter((row) => row.nightId === night.id)
        add(night.id)
        if (!own.length && !told.length) return []
        for (const id of own) lived.add(id)
        for (const row of told) known.add(row.key)
        nowId = own.at(-1) ?? nowId
        const shown = reached(lived)
        return [{ nightId: night.id, title: night.title, startedAt: night.startedAt, ...(night.when ? { when: night.when } : {}), fresh: new Set(own), lived: new Set(lived), hidden: new Set(later.filter((id) => !shown.has(id))), nowId, divergences: divergences.filter((row) => known.has(row.key)) }]
    })
}
