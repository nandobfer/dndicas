import type { PlanBlock, PlanSession } from "../plan/schema"
import { planTree } from "../plan/tree"
import type { PlanContent, PlanNode } from "../plan/types"
import type { LivedEntries } from "../plan/view"
import { isCast } from "./constants"
import { heldUnits, isLived, type SessionUnit } from "./sessions"
import { effectivePart, updatedPart, type ChapterPart, type PartContent, type SessionDraft } from "./types"

/** O que a aplicação de um capítulo vai mudar, e a garantia de que nada fora dele muda (DND-129). A tela mostra; o servidor recalcula. Módulo puro. */

/**
 * Onde a parte está agora. `new`: ainda não foi aplicada; `same`: está no plano como a preparação a deixou; `changed`: o mestre a
 * mudou no plano; `removed`: ele a tirou do capítulo; `lived`: já aconteceu.
 */
export type PartPlace = "new" | "same" | "changed" | "removed" | "lived"

/** Como a parte está escrita no plano; é o que se compara para saber se o mestre mexeu nela. `requires` fica de fora: não é texto dele. */
export const blockMark = ({ section, title, text, entryId, ways }: PlanBlock) => JSON.stringify([section, title, text, entryId, ways.map((way) => [way.id, way.text, way.entryId])])
export const milestoneMark = ({ title, summary, involved, requires, milestone }: PlanNode) => {
    const clause = (row: { id: string; text: string; entryIds: string[] }) => [row.id, row.text, row.entryIds]
    return JSON.stringify([title, summary, involved, requires.map((group) => [group.mode, group.nodeIds]), milestone?.conditions.map(clause), milestone?.choices.map((row) => [...clause(row), row.targetId]), milestone?.consequences.map(clause)])
}

/** As marcas de agora de tudo o que uma preparação pode ter posto neste capítulo. */
export function marksOf(content: Pick<PlanContent, "nodes">, chapterId: string): Map<string, string> {
    const tree = planTree(content)
    const chapter = tree.byId.get(chapterId)
    if (!chapter) return new Map()
    return new Map([...chapter.brief.map((block) => [block.id, blockMark(block)] as const), ...tree.subtreeOf(chapterId).flatMap((node) => (node.kind === "milestone" ? [[node.id, milestoneMark(node)] as const] : []))])
}

export function placesOf(parts: readonly ChapterPart[], content: PlanContent, chapterId: string, lived: LivedEntries): Map<string, PartPlace> {
    const marks = marksOf(content, chapterId)
    const held = heldUnits(content, chapterId, lived)
    return new Map(
        parts.map((part): [string, PartPlace] => {
            if (part.status !== "approved") return [part.id, "new"]
            if (held.has(part.id)) return [part.id, "lived"]
            if (isCast(part.kind)) return [part.id, "same"]
            const mark = marks.get(part.id)
            return [part.id, mark === undefined ? "removed" : mark === part.last ? "same" : "changed"]
        }),
    )
}

/** A atualização sugerida entra se o mestre mandar ou, sem ele decidir, se nada ali é texto dele. */
export const takesUpdate = (part: ChapterPart, place: PartPlace) => Boolean(part.update) && place !== "removed" && place !== "lived" && (part.take ?? (place === "same" && !part.edit && !part.locked))

/** O que vale depois de aplicar; nulo para o que não estará no plano. */
export function contentAfter(part: ChapterPart, place: PartPlace): PartContent | null {
    if (part.status === "rejected" || place === "removed") return null
    return takesUpdate(part, place) ? updatedPart(part) : effectivePart(part)
}

/** Quanto dura uma situação ou um marco sem estimativa da IA (criado à mão, por exemplo). */
const USUAL_UNIT = 30
/** Situações e marcos que esperam sessão, na ordem: cada marco vem depois da situação que ele encerra, e os sem situação ficam no fim. */
export function unitsOf(parts: readonly ChapterPart[], places: ReadonlyMap<string, PartPlace>): SessionUnit[] {
    const alive = parts.flatMap((part) => {
        const place = places.get(part.id)!
        const content = place === "lived" ? null : contentAfter(part, place)
        return content && (part.kind === "milestone" || part.section === "situation") ? [{ part, content }] : []
    })
    const byOrder = (a: (typeof alive)[number], b: (typeof alive)[number]) => a.content.order - b.content.order
    const milestones = alive.filter((row) => row.part.kind === "milestone").sort(byOrder)
    const situations = alive.filter((row) => row.part.kind === "block").sort(byOrder)
    const closing = (id: string) => milestones.filter((row) => row.content.parent === id)
    const known = new Set(situations.map((row) => row.part.id))
    const ordered = [...situations.flatMap((row) => [row, ...closing(row.part.id)]), ...milestones.filter((row) => !known.has(row.content.parent ?? ""))]
    return ordered.map(({ part, content }) => ({ id: part.id, title: content.title, minutes: content.minutes ?? USUAL_UNIT, stop: content.stop, requires: content.requires, ...(content.required === undefined ? {} : { required: content.required, beat: content.beat, ...(content.minutes ? {} : { guess: true as const }) }) }))
}

export interface ChapterPreview {
    /** `<ação>:<id>` de tudo o que muda: é a lista que o mestre confirma. */
    changes: string[]
    counts: { sheets: number; added: number; updated: number; sessions: number }
    /** Fichas que esperam o mestre dizer a quem se referem. */
    blocked: string[]
    /** Sessões que esta divisão tiraria do plano e o que, em outro capítulo, está ligado a elas (títulos). */
    tied: { session: string; by: string }[]
    /** Sessões que esta divisão tiraria do plano e que já têm roteiro (títulos, DND-130). */
    scripted: string[]
}

/** Sessões que a preparação pode reorganizar: as que ela criou e que ainda não aconteceram. */
export const openSessions = (content: PlanContent, chapterId: string, lived: LivedEntries) =>
    planTree(content)
        .childrenOf(chapterId)
        .filter((node) => node.kind === "session" && node.session && !isLived(content, node.id, lived))

/** `estimates`: o que cada sessão passa a prever; sem isso, só a divisão é comparada. `scripts`: sessões com roteiro. */
export function previewChapter(content: PlanContent, chapterId: string, parts: readonly ChapterPart[], sessions: readonly SessionDraft[], lived: LivedEntries, estimates: ReadonlyMap<string, PlanSession> = new Map(), scripts: ReadonlySet<string> = new Set()): ChapterPreview {
    const places = placesOf(parts, content, chapterId, lived)
    const pending = parts.filter((part) => part.status === "pending")
    const sheets = pending.filter((part) => isCast(part.kind))
    const added = pending.filter((part) => !isCast(part.kind))
    const updated = parts.filter((part) => part.status === "approved" && takesUpdate(part, places.get(part.id)!))
    const open = new Map(openSessions(content, chapterId, lived).map((node) => [node.id, node]))
    const wanted = new Set(sessions.map((session) => session.id))
    // A mesma conta da aplicação: vai para outro lugar a que, no plano, está antes da que passou a precedê-la.
    const moved = new Set<string>()
    let last = -1
    for (const { id } of sessions) {
        const order = open.get(id)?.order
        if (order === undefined) continue
        if (order < last) moved.add(id)
        else last = order
    }
    const leaving = [...open.values()].filter((node) => !wanted.has(node.id))
    const changed = (session: SessionDraft) => {
        const node = open.get(session.id)
        const covers = node?.session?.covers ?? []
        const next = estimates.get(session.id)?.covers
        return !node || moved.has(session.id) || node.title !== session.title || node.summary !== session.summary || (next ? JSON.stringify(covers) !== JSON.stringify(next) : covers.map((cover) => cover.id).join() !== session.covers.join())
    }
    const touched = sessions.filter(changed)
    return {
        changes: [
            ...sheets.map((part) => `${part.target === "new" ? "sheet" : "use"}:${part.id}`),
            ...added.map((part) => `add:${part.id}`),
            ...updated.map((part) => `update:${part.id}`),
            ...touched.map((session) => `session:${session.id}`),
            ...leaving.map((node) => `join:${node.id}`),
        ],
        counts: { sheets: sheets.filter((part) => part.target === "new").length, added: added.length, updated: updated.length, sessions: touched.length },
        blocked: sheets.filter((part) => part.target === null).map((part) => part.id),
        tied: tiedSessions(content, chapterId, leaving),
        scripted: leaving.filter((node) => scripts.has(node.id)).map((node) => node.title),
    }
}

/**
 * Sessões que sairiam do plano e a que algo de outro capítulo está ligado, por exigência, escolha ou caminho. Tirá-las mudaria esse
 * outro capítulo, então a divisão não pode ser aplicada.
 */
function tiedSessions(content: PlanContent, chapterId: string, leaving: readonly PlanNode[]): ChapterPreview["tied"] {
    const tree = planTree(content)
    const inside = new Set(tree.subtreeOf(chapterId).map((node) => node.id))
    return leaving.flatMap((session) => {
        const linked = [
            ...content.nodes.filter((node) => node.requires.some((group) => group.nodeIds.includes(session.id)) || node.milestone?.choices.some((choice) => choice.targetId === session.id)).map((node) => node.id),
            ...content.paths.flatMap((path) => (path.from === session.id ? [path.to] : path.to === session.id ? [path.from] : [])),
        ]
        return [...new Set(linked)].filter((id) => !inside.has(id)).map((id) => ({ session: session.title, by: tree.byId.get(id)!.title }))
    })
}

/**
 * O que não é deste capítulo e mudou entre dois planos: precisa ser vazio. Vale para os outros itens, a ordem deles, os caminhos que
 * não ficam inteiros dentro do capítulo, os arcos, a história e o momento atual.
 */
export function changedOutside(before: PlanContent, after: PlanContent, chapterId: string): string[] {
    const inside = new Set([...planTree(before).subtreeOf(chapterId), ...planTree(after).subtreeOf(chapterId)].map((node) => node.id))
    const outside = (content: PlanContent) =>
        new Map<string, string>([
            ...content.nodes.filter((node) => !inside.has(node.id)).map((node) => [node.id, JSON.stringify(node)] as const),
            ...content.paths.filter((path) => !inside.has(path.from) || !inside.has(path.to)).map((path) => [path.id, JSON.stringify(path)] as const),
            ["arcs", JSON.stringify(content.arcs)],
            ["story", JSON.stringify(content.story)],
            ["now", JSON.stringify(content.currentNodeId)],
        ])
    const [a, b] = [outside(before), outside(after)]
    const out = [...new Set([...a.keys(), ...b.keys()])].filter((key) => a.get(key) !== b.get(key))
    // Do próprio capítulo, o lugar, o nome, o resumo e as ligações são do mestre.
    const own = (content: PlanContent) => {
        const node = content.nodes.find((row) => row.id === chapterId)
        return node && JSON.stringify([node.title, node.summary, node.order, node.arcIds, node.sceneId, node.imageId, node.entryId, node.requires, node.levels])
    }
    return own(before) === own(after) ? out : [...out, chapterId]
}
