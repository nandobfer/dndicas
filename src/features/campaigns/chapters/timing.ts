import { budgetOf, chapterTime, type TimedPart } from "../format/budget"
import type { CampaignDefaults } from "../format/schema"
import type { EndingOutcome } from "../plan/constants"
import type { PlanSession } from "../plan/schema"
import { planTree } from "../plan/tree"
import type { PlanContent } from "../plan/types"
import { isEssentialBeat, MILESTONE_BEATS, type MilestoneBeat } from "../structure/constants"
import { promoted } from "../structure/timing"
import { isCast, type ChapterPace } from "./constants"
import { paced, type SessionUnit } from "./sessions"
import { effectivePart, type ChapterPart, type ChapterShot, type PartContent } from "./types"

/** O tempo da one-shot dentro de um capítulo (DND-169). A conta é a de `format/budget.ts`; aqui se escolhe o que entra nela. Módulo puro. */

/**
 * O essencial já comprometido numa sessão do plano. Se falta a estimativa de uma parte essencial, ou da sessão toda, ela conta ao menos
 * uma noite: o que ninguém estimou não vira tempo livre para outro capítulo.
 */
function essentialIn({ minutes, covers }: PlanSession, night: number | null): number {
    const sum = (list: PlanSession["covers"]) => list.reduce((total, cover) => total + (cover.minutes ?? 0), 0)
    const essential = covers.filter((cover) => cover.required !== false)
    const known = minutes === null ? sum(essential) : Math.max(0, minutes - sum(covers.filter((cover) => cover.required === false)))
    const open = essential.some((cover) => cover.minutes === null) || (minutes === null && !covers.length)
    return open ? Math.max(known, night ?? 0) : known
}

/** O que cabe a este capítulo, tirando as sessões e o essencial que os outros já têm no plano. O "se der tempo" deles não tira tempo daqui. */
export function shotOf(content: Pick<PlanContent, "nodes">, chapterId: string, defaults: CampaignDefaults): ChapterShot {
    const tree = planTree(content)
    const { session } = budgetOf(defaults)
    const others = tree.childrenOf(null).filter((node) => node.kind === "chapter" && node.id !== chapterId)
    const planned = others.map((node) => tree.childrenOf(node.id).filter((child) => child.kind === "session" && child.session))
    const taken = planned.flat()
    const used = { sessions: taken.length, minutes: taken.reduce((sum, node) => sum + essentialIn(node.session!, session), 0) }
    const share = chapterTime(defaults, used, planned.filter((rows) => !rows.length).length + 1)
    return { defaults, sessions: share.sessions, session: share.session, total: share.total }
}

/** Situações e marcos com o tempo no ritmo do grupo. O que ninguém estimou fica sem número, em vez de receber um valor comum. */
export function timedParts(units: readonly SessionUnit[], parts: readonly { id: string; content: PartContent }[], pace: ChapterPace): TimedPart[] {
    const byId = new Map(parts.map((part) => [part.id, part.content]))
    return units.map(({ id, title }) => {
        const content = byId.get(id)
        return { id, title, minutes: content?.minutes ? paced(content.minutes, pace) : null, required: content?.required ?? true }
    })
}

type Timed = { id: string; content: Pick<PartContent, "title" | "required" | "requires" | "parent"> }
/** Um marco também precisa da situação que ele encerra. */
const needs = ({ content }: Timed) => [...content.requires, ...(content.parent ? [content.parent] : [])]
/** O que precisa passar a ser essencial para o essencial chegar ao fim. */
export const raisedParts = (parts: readonly Timed[]) => promoted(parts.map((part) => ({ id: part.id, content: { requires: needs(part), time: { minutes: null, required: part.content.required ?? true, beat: null } } })))
/** Uma parte essencial que não acontece sem esta. */
export const partNeeding = (parts: readonly Timed[], id: string) => parts.find((part) => part.id !== id && (part.content.required ?? true) && needs(part).includes(id))?.content.title ?? null
/** Situações e marcos em jogo. */
export const timedIn = (parts: readonly ChapterPart[]): Timed[] => parts.flatMap((part) => (part.status !== "rejected" && !isCast(part.kind) && (part.kind === "milestone" || part.section === "situation") ? [{ id: part.id, content: effectivePart(part) }] : []))
export const isEssentialPart = (content: Pick<PartContent, "beat">) => isEssentialBeat(content.beat)

const OUTCOMES = { victory: "success", partial: "partial", defeat: "failure" } as const satisfies Record<EndingOutcome, string>
/** O que uma one-shot costuma ter e este capítulo não traz. Só o último precisa terminar a história, e só o primeiro, começá-la. */
export function lackingParts(parts: readonly { status: ChapterPart["status"]; section: ChapterPart["section"]; content: Pick<PartContent, "beat"> }[], { first, last }: { first: boolean; last: boolean }): { beats: MilestoneBeat[]; outcomes: EndingOutcome[] } {
    const alive = parts.filter((part) => part.status !== "rejected")
    const beats = new Set(alive.map((part) => part.content.beat))
    const sections = new Set(alive.map((part) => part.section))
    const expected = MILESTONE_BEATS.filter((beat) => (beat === "opening" ? first : beat === "decision" || last))
    return { beats: expected.filter((beat) => !beats.has(beat)), outcomes: last ? (Object.keys(OUTCOMES) as EndingOutcome[]).filter((outcome) => !sections.has(OUTCOMES[outcome])) : [] }
}
