import type { TimedPart } from "../format/budget"
import { ENDING_OUTCOMES, type EndingOutcome } from "../plan/constants"
import { isEssentialBeat, MILESTONE_BEATS, type MilestoneBeat } from "./constants"
import type { AiTimed } from "./schema"
import { effective, type MilestoneTime, type StructureContent, type StructureItem } from "./types"

/** O tempo da one-shot dentro da proposta (DND-169): que partes contam, quais são indispensáveis e o que falta nela. Módulo puro. */

type Item = Pick<StructureItem, "id" | "kind" | "machine" | "edit" | "status">

/** Abertura, clímax e conclusão são essenciais, diga a IA o que disser. */
export const timeOf = ({ minutes = null, required = true, beat = null }: AiTimed): MilestoneTime => ({ minutes, beat, required: required || isEssentialBeat(beat) })
const UNKNOWN: MilestoneTime = { minutes: null, required: true, beat: null }
export const timeIn = (content: Pick<StructureContent, "time">): MilestoneTime => content.time ?? UNKNOWN

/** Os marcos em jogo, na ordem em que acontecem. O que o mestre rejeitou ou reservou não ocupa tempo. */
export function milestonesIn<T extends Item>(items: readonly T[]): { item: T; content: StructureContent }[] {
    const alive = items.filter((item) => item.status !== "rejected").map((item) => ({ item, content: effective(item) }))
    const chapters = alive.filter(({ item }) => item.kind === "chapter").sort((a, b) => a.content.order - b.content.order)
    const place = new Map(chapters.map(({ item }, i) => [item.id, i]))
    return alive
        .filter(({ item, content }) => item.kind === "milestone" && content.parent !== null && place.has(content.parent))
        .sort((a, b) => place.get(a.content.parent!)! - place.get(b.content.parent!)! || a.content.order - b.content.order)
}
export const partsOf = (items: readonly Item[]): TimedPart[] =>
    milestonesIn(items).map(({ item, content }) => {
        const { minutes, required } = timeIn(content)
        return { id: item.id, title: content.title, minutes, required }
    })

/** O essencial só chega ao fim se tudo de que ele depende também for essencial. Devolve os que precisam passar a ser. */
export function promoted(milestones: readonly { id: string; content: Pick<StructureContent, "time" | "requires"> }[]): string[] {
    const byId = new Map(milestones.map((row) => [row.id, row.content]))
    const essential = new Set(milestones.filter((row) => timeIn(row.content).required).map((row) => row.id))
    const added: string[] = []
    for (const id of essential)
        for (const need of byId.get(id)!.requires) {
            if (!byId.has(need) || essential.has(need)) continue
            essential.add(need)
            added.push(need)
        }
    return added
}

/** Um marco essencial que não acontece sem este. */
export function neededBy(items: readonly Item[], id: string): string | null {
    const found = milestonesIn(items).find(({ item, content }) => item.id !== id && timeIn(content).required && content.requires.includes(id))
    return found?.content.title ?? null
}

/** O que uma one-shot costuma ter e esta proposta não traz. */
export function lackingIn(items: readonly Item[]): { beats: MilestoneBeat[]; outcomes: EndingOutcome[] } {
    const beats = new Set(milestonesIn(items).map(({ content }) => timeIn(content).beat))
    const outcomes = new Set(items.filter((item) => item.kind === "ending" && item.status !== "rejected").map((item) => effective(item).outcome))
    return { beats: MILESTONE_BEATS.filter((beat) => !beats.has(beat)), outcomes: ENDING_OUTCOMES.filter((outcome) => !outcomes.has(outcome)) }
}
