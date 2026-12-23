import { planTree } from "../plan/tree"
import type { PlanContent } from "../plan/types"
import { entriesOf, type LivedEntries } from "../plan/view"
import { isLived } from "./sessions"

/** O que a preparação de um capítulo pede dos outros (DND-129): só mostrado, nunca gravado neles. Módulo puro. */

export interface ChapterImpact {
    chapterId: string
    title: string
    /** Já aprofundado: “pode precisar de revisão”. Só estruturado: “vai usar isto quando for preparado”. */
    prepared: boolean
    reasons: string[]
    /** Registros da campanha que os dois capítulos usam. */
    entries: string[]
}

/** Quais destes capítulos este usa: exige algo deles ou é aonde um caminho ou uma escolha deles leva. Só os que vêm antes. */
export function neededChapters(content: PlanContent, chapterId: string, others: ReadonlySet<string>): string[] {
    const tree = planTree(content)
    const chapterOf = (id: string) => [tree.byId.get(id), ...tree.ancestorsOf(id)].find((node) => node?.kind === "chapter")?.id
    const needed = new Set<string | undefined>()
    for (const node of content.nodes) {
        const home = chapterOf(node.id)
        if (home === chapterId) for (const id of node.requires.flatMap((group) => group.nodeIds)) needed.add(chapterOf(id))
        else if (node.milestone?.choices.some((choice) => choice.targetId && chapterOf(choice.targetId) === chapterId)) needed.add(home)
    }
    for (const path of content.paths) if (chapterOf(path.to) === chapterId) needed.add(chapterOf(path.from))
    const chapters = tree.childrenOf(null).map((node) => node.id)
    return chapters.slice(0, Math.max(0, chapters.indexOf(chapterId))).filter((id) => needed.has(id) && others.has(id))
}

/** `entries`: registros que esta preparação usa; `told`: motivos que a IA deu, por capítulo. */
export function impactsOf(content: PlanContent, chapterId: string, entries: ReadonlySet<string>, lived: LivedEntries, told: readonly { chapterId: string; reason: string }[] = []): ChapterImpact[] {
    const tree = planTree(content)
    const chapterOf = (id: string) => [tree.byId.get(id), ...tree.ancestorsOf(id)].find((node) => node?.kind === "chapter")?.id
    const titleOf = (id: string) => `“${tree.byId.get(id)?.title ?? "item removido"}”`
    const reasons = new Map<string, Set<string>>()
    const note = (id: string | undefined, reason: string) => {
        if (id && id !== chapterId && tree.byId.has(id)) reasons.set(id, (reasons.get(id) ?? new Set()).add(reason))
    }
    for (const node of content.nodes) {
        const home = chapterOf(node.id)
        for (const need of node.requires.flatMap((group) => group.nodeIds)) {
            const there = chapterOf(need)
            if (home !== chapterId && there === chapterId) note(home, `${titleOf(node.id)} depende de ${titleOf(need)}.`)
            if (home === chapterId && there !== chapterId) note(there, `${titleOf(node.id)} depende de ${titleOf(need)}.`)
        }
        for (const { targetId } of node.milestone?.choices ?? []) if (targetId && home === chapterId) note(chapterOf(targetId), `Uma escolha em ${titleOf(node.id)} leva a ${titleOf(targetId)}.`)
    }
    for (const path of content.paths) {
        const [from, to] = [chapterOf(path.from), chapterOf(path.to)]
        if (from === chapterId) note(to, `O caminho de ${titleOf(path.from)} chega a ${titleOf(path.to)}.`)
        else if (to === chapterId) note(from, `O caminho de ${titleOf(path.from)} chega a ${titleOf(path.to)}.`)
    }
    for (const row of told) note(row.chapterId, row.reason)

    return tree.childrenOf(null).flatMap((chapter): ChapterImpact[] => {
        if (chapter.id === chapterId || isLived(content, chapter.id, lived)) return []
        const shared = [...new Set(tree.subtreeOf(chapter.id).flatMap(entriesOf))].filter((id) => entries.has(id))
        const why = [...(reasons.get(chapter.id) ?? [])]
        return why.length || shared.length ? [{ chapterId: chapter.id, title: chapter.title, prepared: chapter.brief.length > 0, reasons: why, entries: shared }] : []
    })
}
