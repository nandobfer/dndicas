import type { Target } from "../../reconcile/types"
import { fateOf, isGone, statusEvidence, statusRoot, statusTitle, targetEvidence, whereOf, type Context } from "../context"
import { reachIn } from "../reach"
import { list, plainText, quote } from "../text"
import type { Draft, Entry, Evidence } from "../types"

export interface Way {
    id: string
    /** O trecho de que ela faz parte. */
    targetId: string
    text: string
    entryId: string | null
    sceneId: string | null
}
/** As formas de chegar a uma informação: as da pista no roteiro ou as da descoberta do capítulo. Nulo: não é uma pista. */
export function waysOf({ id: targetId, subject }: Pick<Target, "id" | "subject">): Way[] | null {
    if (subject.kind === "script" && subject.content.kind === "clue") return subject.content.ways.map(({ id, text, source, sceneId }) => ({ id, targetId, text, entryId: source?.type === "entry" ? source.id : null, sceneId }))
    if (subject.kind === "brief" && subject.block.section === "revelation") return subject.block.ways.map(({ id, text, entryId }) => ({ id, targetId, text, entryId, sceneId: null }))
    return null
}

export interface Block {
    way: Way
    why: string
    evidence: Evidence
    /** Quem está indisponível, quando é por causa de alguém. */
    entryId: string | null
}
/** A forma já conta com a morte ou o sumiço da fonte: pelas palavras dela, ou por um trecho dela que a IA leu e o servidor conferiu. */
function reached({ readings }: Pick<Context, "readings">, way: Way, entry: Entry): boolean {
    const text = flat(way.text)
    return reachIn(way.text, entry) !== null || readings.some((row) => row.type === "justifies" && row.targetId === way.targetId && row.entryId === entry.id && text.includes(flat(row.quote.replace(/…$/, ""))))
}
const flat = (text: string) => plainText(text).replace(/\s+/g, " ").toLowerCase()
/** Por que esta forma não funciona mais. Nulo: ainda dá para usar. */
export function blockOf(context: Context, way: Way): Block | null {
    const { entries, closed, graph } = context
    const entry = way.entryId ? entries.get(way.entryId) : undefined
    if (way.entryId && !entry) return { way, why: "a fonte não existe mais no diário", evidence: { kind: "entry", id: way.entryId, label: "Diário", text: "O registro foi excluído." }, entryId: null }
    if (isGone(entry) && !reached(context, way, entry)) return { way, why: `${entry.title} ${fateOf(entry)}`, evidence: statusEvidence(entry), entryId: entry.id }
    if (!way.sceneId) return null
    const scene = graph.tree.byId.get(way.sceneId)
    if (!scene) return { way, why: "a cena saiu do plano", evidence: { kind: "node", id: way.sceneId, label: "Plano", text: "A cena saiu do plano." }, entryId: null }
    const closing = closed.get(scene.id)
    return closing ? { way, why: `${quote(scene.title)} ${closing.why === "skipped" ? "foi pulada" : "não vai acontecer"}`, evidence: { kind: "node", id: scene.id, label: `Cena ${quote(scene.title)}`, text: closing.why === "skipped" ? "O mestre pulou esta cena." : "Esta cena não tem mais como acontecer." }, entryId: null } : null
}
/** Todas as formas de descobrir falharam. */
export function clueLost(context: Context, target: Target): Block[] | null {
    const ways = waysOf(target)
    if (!ways?.length) return null
    const blocks = ways.flatMap((way) => blockOf(context, way) ?? [])
    return blocks.length === ways.length ? blocks : null
}

export function clue(context: Context): Draft[] {
    return context.ahead.flatMap((target): Draft[] => {
        const ways = waysOf(target)
        if (!ways) return []
        const important = target.subject.kind === "script" && target.subject.content.kind === "clue" && target.subject.content.important
        const own = { kind: "clue" as const, targets: [target.id], title: `${quote(target.title)} não tem como ser descoberta` }
        if (!ways.length) {
            if (!important) return []
            return [{ ...own, key: `clue:${target.id}`, nature: "missing", severity: "attention", byHand: true, root: `clue:${target.id}`, rootTitle: `Pista ${quote(target.title)}`, title: `Falta dizer como descobrir ${quote(target.title)}`, text: "A pista é importante, mas nenhuma forma de chegar a ela foi escrita.", evidence: [targetEvidence(context, target, "Nenhuma forma de descobrir.")], entryIds: [], suggestion: "Escreva ao menos duas formas de descobrir que não dependam da mesma pessoa." }]
        }
        const blocks = clueLost(context, target)
        if (!blocks) return []
        const people = [...new Set(blocks.flatMap((block) => block.entryId ?? []))]
        const only = people.length === 1 && blocks.every((block) => block.entryId) ? context.entries.get(people[0]!)! : null
        const reasons = [...new Set(blocks.map((block) => block.why))]
        return [
            {
                ...own,
                key: `clue:${target.id}`,
                nature: "contradiction",
                severity: important ? "blocks" : "attention",
                root: only ? statusRoot(only) : `clue:${target.id}`,
                rootTitle: only ? statusTitle(only) : `Pista ${quote(target.title)}`,
                text: `${whereOf(context, target)} ficou sem nenhuma forma de ser descoberta: ${list(reasons)}.`,
                evidence: [...new Map(blocks.map((block) => [`${block.evidence.kind}:${block.evidence.id}`, block.evidence])).values(), targetEvidence(context, target, blocks.map((block) => plainText(block.way.text)).join(" · "))],
                entryIds: people,
                suggestion: "Troque a fonte desta pista por alguém ou algum lugar que ainda possa revelá-la.",
            },
        ]
    })
}
