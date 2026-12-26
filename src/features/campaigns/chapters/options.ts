import { draftSessions, fitSessions, minutesOf, suggest, type SessionUnit } from "./sessions"
import type { ChapterPacing, SessionDraft, SessionOption } from "./types"

/** As divisões em sessões que o mestre compara (DND-129). Módulo puro. */

const mapOf = (units: readonly SessionUnit[]) => new Map(units.map((unit) => [unit.id, unit]))

/** Dá identidade às divisões e ajusta cada uma ao que existe agora. */
export function settleOptions(divisions: readonly (readonly SessionDraft[])[], existing: readonly SessionDraft[], ordered: readonly SessionUnit[], newId: () => string): SessionOption[] {
    const seen = new Set<string>()
    return divisions.flatMap((division): SessionOption[] => {
        const fitted = fitSessions(division, ordered)
        const key = JSON.stringify(fitted.map((session) => session.covers))
        if (!fitted.length || seen.has(key)) return []
        seen.add(key)
        return [{ id: newId(), origin: "suggested", sessions: draftSessions(fitted.map((session) => session.covers), existing, fitted, mapOf(ordered), newId) }]
    })
}

/** Refaz as divisões calculadas para outra duração ou outro ritmo. Nomes já escritos valem para a mesma divisão. */
export function suggestOptions(ordered: readonly SessionUnit[], pacing: ChapterPacing, existing: readonly SessionDraft[], known: readonly SessionDraft[], newId: () => string): SessionOption[] {
    const units = mapOf(ordered)
    return suggest(ordered, pacing).map((groups) => ({ id: newId(), origin: "suggested" as const, sessions: draftSessions(groups, existing, known, units, newId) }))
}

/** A divisão mais perto da duração desejada ou, numa one-shot, da quantidade de sessões prevista. */
export function closestOption(options: readonly SessionOption[], ordered: readonly SessionUnit[], { minutes, pace, oneShot }: ChapterPacing): string | null {
    const units = mapOf(ordered)
    const away = ({ sessions }: SessionOption) => (oneShot?.sessions ? Math.abs(sessions.length - oneShot.sessions) : minutes ? Math.max(...sessions.map((session) => Math.abs(minutesOf(session.covers, units, pace) - minutes))) : sessions.length)
    return options.reduce<SessionOption | null>((a, b) => (!a || away(b) < away(a) ? b : a), null)?.id ?? null
}

/** Troca só o que foi calculado: a divisão em que o mestre mexeu e a que está no plano ficam. */
export function withSuggestions(before: readonly SessionOption[], chosen: string | null, suggested: readonly SessionOption[], ordered: readonly SessionUnit[], pacing: ChapterPacing): { options: SessionOption[]; chosen: string | null } {
    const kept = before.filter((option) => option.origin !== "suggested")
    const options = [...suggested, ...kept]
    return { options, chosen: kept.some((option) => option.id === chosen) ? chosen : (closestOption(suggested, ordered, pacing) ?? kept[0]?.id ?? null) }
}
