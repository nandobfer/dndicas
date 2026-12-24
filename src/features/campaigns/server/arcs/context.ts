import { storyDate } from "../../arcs/calendar"
import { elapsed } from "../../arcs/clocks"
import { ARC_KIND_LABELS } from "../../arcs/constants"
import { readArcs, readClocks } from "../../arcs/view"
import { JournalEntries } from "../../models/journal"
import { withoutJournalLinks } from "../journal/markdown"
import { loadStory } from "./source"

/** O que a preparação de capítulos e sessões lê dos arcos (DND-141). É intenção do mestre: quem escreve o pedido a identifica como secreta e nunca a trata como fato. */
const LIMIT = 12_000
const cut = (text: string, max: number) => {
    const plain = withoutJournalLinks(text).replace(/\s+/g, " ").trim()
    return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain
}

export async function arcsContext(campaignId: string): Promise<string> {
    const story = await loadStory(campaignId)
    const arcs = readArcs(story.plan.content, story).filter((arc) => !arc.ending)
    const clocks = readClocks(story)
    // Arcos só com nome e cor já chegam pelo plano.
    const told = arcs.filter((arc) => arc.motivation || arc.stakes || arc.steps.length || arc.ownerEntryId || clocks.some((clock) => clock.arcId === arc.id))
    const loose = clocks.filter((clock) => !told.some((arc) => arc.id === clock.arcId) && (clock.arcId === null || arcs.some((arc) => arc.id === clock.arcId)))
    if (!told.length && !loose.length && !story.spans.length && !story.time.calendar) return ""
    const owners = new Map((await JournalEntries.find({ campaignId, deletedAt: null, _id: { $in: told.flatMap((arc) => arc.ownerEntryId ?? []) } }).select({ "draft.title": 1 }).lean<{ _id: unknown; draft: { title: string } }[]>()).map((row) => [String(row._id), row.draft.title]))
    const clockLine = (clock: (typeof clocks)[number]) =>
        `  Relógio “${clock.title}”: ${clock.value} de ${clock.segments}${clock.completedAt === null ? "" : ", completo"}${clock.effect ? `. Ao completar: ${cut(clock.effect, 300)}` : ""}${clock.deadline === null ? "" : `. Prazo: ${storyDate(story.time.calendar, clock.deadline)}`}`
    const lines = [
        `Data atual da história: ${storyDate(story.time.calendar, elapsed(story.spans))}${story.spans.some((span) => span.hours === null) ? " (há um período sem duração conhecida)" : ""}`,
        ...told.flatMap((arc) => [
            `- ${arc.title} (${ARC_KIND_LABELS[arc.kind]}${owners.has(arc.ownerEntryId ?? "") ? `, de ${owners.get(arc.ownerEntryId!)}` : ""})${arc.motivation ? `. Quer: ${cut(arc.motivation, 400)}` : ""}${arc.stakes ? `. Se ninguém intervier: ${cut(arc.stakes, 400)}` : ""}`,
            ...arc.steps.filter((step) => !step.reached).slice(0, 3).map((step) => `  Próximo marco: ${step.title}${step.conditions ? ` (${cut(step.conditions, 200)})` : ""}`),
            ...clocks.filter((clock) => clock.arcId === arc.id).map(clockLine),
        ]),
        ...loose.map(clockLine),
    ]
    const text = lines.join("\n")
    return text.length > LIMIT ? `${text.slice(0, LIMIT)}…` : text
}
