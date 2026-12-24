import { journalRefs } from "./links"
import type { Divergence, DivergenceInput } from "../divergence/types"
import type { PlanNode } from "../plan/types"
import { planTree, type PlanTree } from "../plan/tree"
import { hasHappened } from "../plan/view"
import { refsOf, textsOf } from "../session-prep/types"
import type { Hold } from "./constants"
import type { Affects, Board, Cause, CauseInfo, Target } from "./types"

/**
 * O que pode mudar (DND-134): só o que está preparado, não foi jogado e é alcançado por uma divergência que vale. O que é só sugerido
 * recebe o contexto quando for preparado, e nunca uma proposta. Módulo puro.
 */

const sessionOf = (tree: PlanTree, node: PlanNode) => (node.kind === "session" ? node : tree.ancestorsOf(node.id).find((row) => row.kind === "session"))
const chapterOf = (tree: PlanTree, node: PlanNode) => (node.kind === "chapter" ? node : tree.ancestorsOf(node.id).find((row) => row.kind === "chapter"))
const sceneOf = (tree: PlanTree, node: PlanNode) => (node.kind === "scene" ? node : tree.ancestorsOf(node.id).find((row) => row.kind === "scene"))

/** O escopo é feito de sessões, capítulos e cenas: um item entra pelo lugar ou pela cena em que está. */
export const inScope = (scope: ReadonlySet<string>, { placeId, sceneId }: { placeId: string; sceneId: string | null }) => scope.has(placeId) || (sceneId !== null && scope.has(sceneId))

/** Sessões com algo pronto: marcadas como preparadas ou com roteiro escrito, nelas ou nas cenas delas. */
export function preparedSessions({ content, blocks }: Pick<Board, "content" | "blocks">): Set<string> {
    const tree = planTree(content)
    const written = new Set(blocks.flatMap((block) => (block.removed ? [] : (block.sceneId ?? block.sessionId ?? []))))
    return new Set(content.nodes.flatMap((node) => (node.kind === "session" && (node.status === "prepared" || written.has(node.id) || tree.childrenOf(node.id).some((child) => written.has(child.id))) ? [node.id] : [])))
}

/** Tudo o que está preparado, com o que impede cada item de mudar agora. */
export function targetsOf(board: Board): Map<string, Target> {
    const { content, blocks, lived, table, locked, machine } = board
    const tree = planTree(content)
    const prepared = preparedSessions(board)
    const out = new Map<string, Target>()

    /** A história já passou por aqui, ou por onde isto está. */
    const happened = (node: PlanNode) => [node, ...tree.ancestorsOf(node.id)].some((row) => row.kind !== "chapter" && hasHappened(row, lived)) || hasHappened(chapterOf(tree, node), lived)
    const holdOf = (node: PlanNode, scene: PlanNode | undefined, id: string, { fixed = false, opening = false } = {}): Hold | null => {
        const session = sessionOf(tree, node)
        const chapter = chapterOf(tree, node)
        if (happened(node) || (scene && table.done.has(scene.id)) || table.found.has(id)) return "played"
        // O texto geral de uma sessão que já começou, e a abertura de um capítulo em curso, já foram usados.
        if (!scene && session && node.kind !== "milestone" && table.started.has(session.id)) return "played"
        if (opening && chapter && tree.subtreeOf(chapter.id).some((row) => table.started.has(row.id) || (row.id !== chapter.id && hasHappened(row, lived)))) return "played"
        if (scene && ((scene.sceneId && table.published.has(scene.sceneId)) || table.current === scene.id || content.currentNodeId === scene.id)) return "live"
        if (table.fighting.has(id)) return "fighting"
        if (fixed) return "locked"
        return board.protected.has(id) ? "protected" : null
    }
    const put = (target: Omit<Target, "scene"> & { scene: PlanNode | undefined }) => out.set(target.id, { ...target, scene: target.scene ?? null })

    for (const node of tree.sequence) {
        const session = sessionOf(tree, node)
        const chapter = chapterOf(tree, node)
        const scene = sceneOf(tree, node)
        if (scene && table.skipped.has(scene.id)) continue
        // O marco é texto do capítulo preparado, mesmo posto numa sessão que ainda é só sugestão.
        const own = node.status === "prepared" || node.brief.length > 0 || (node.kind === "session" && prepared.has(node.id)) || (node.kind === "scene" && blocks.some((block) => block.sceneId === node.id && !block.removed))
        if (!own || (session && !prepared.has(session.id) && node.kind !== "milestone")) continue
        const placeId = session && prepared.has(session.id) ? session.id : (chapter?.id ?? node.id)
        put({ id: node.id, kind: "node", subject: { kind: "node", node }, title: node.title, nodeId: node.id, scene, placeId, hold: holdOf(node, scene, node.id, { fixed: locked.has(node.id) }), mine: !machine.has(node.id), archivable: node.kind === "scene" })
        for (const block of node.brief)
            put({ id: block.id, kind: "brief", subject: { kind: "brief", block }, title: block.title, nodeId: node.id, scene: undefined, placeId: node.id, hold: holdOf(node, undefined, block.id, { fixed: locked.has(block.id), opening: block.section === "opening" }), mine: !machine.has(block.id), archivable: false })
    }
    for (const block of blocks) {
        const node = tree.byId.get(block.sceneId ?? block.sessionId ?? "")
        const session = node && sessionOf(tree, node)
        if (block.removed || !node || !session || (block.sceneId && table.skipped.has(block.sceneId))) continue
        const scene = block.sceneId ? node : undefined
        put({ id: block.id, kind: "script", subject: { kind: "script", content: block.content }, title: block.content.title, nodeId: node.id, scene, placeId: session.id, hold: holdOf(node, scene, block.id, { fixed: block.locked }), mine: block.edited, archivable: block.content.kind !== "pace" })
    }
    // Arquivar uma cena leva o que está nela: algo que não pode mudar segura a cena.
    for (const target of out.values()) {
        if (target.kind !== "node" || !target.archivable) continue
        if ([...out.values()].some((row) => row.id !== target.id && row.scene?.id === target.id && row.hold)) target.archivable = false
    }
    return out
}

export const markOf = ({ key, stamp }: Pick<Divergence, "key" | "stamp">) => `${key}@${stamp}`

const cites = (target: Target, entryId: string): boolean => {
    const { subject } = target
    if (subject.kind === "script") return refsOf(subject.content).some((ref) => ref.type === "entry" && ref.id === entryId) || textsOf(subject.content).some((text) => journalRefs(text).includes(entryId))
    if (subject.kind === "brief") return subject.block.entryId === entryId || subject.block.ways.some((way) => way.entryId === entryId) || [subject.block.text, ...subject.block.ways.map((way) => way.text)].some((text) => journalRefs(text).includes(entryId))
    return subject.node.involved.includes(entryId) || journalRefs(subject.node.summary).includes(entryId)
}

/** O que cada divergência alcança, item a item. As decididas pelo mestre não alcançam nada. */
export function affectsOf(input: Pick<DivergenceInput, "nights" | "current">, divergences: readonly Divergence[], targets: ReadonlyMap<string, Target>, sessions: ReadonlySet<string>): Affects {
    const tree = planTree(input.current)
    const all = [...targets.values()]
    const causes = new Map<string, Cause[]>()
    const info = new Map<string, CauseInfo>()
    const context = new Map<string, Affects["context"][number]>()
    const facts = new Map(
        input.nights.flatMap((night) => [
            ...night.outcomes.map((row) => [row.id, { title: row.title, text: row.text, night: night.title }] as const),
            ...night.changes.map((row) => [row.id, { title: `${row.entry}: ${row.label}`, text: `Era “${row.before || "nada"}” e passou a ser “${row.after || "nada"}”.`, night: night.title }] as const),
        ]),
    )
    // Só a última noite que mudou um campo ainda pesa no que vem.
    const latest = new Map(input.nights.flatMap((night) => night.changes.map((change) => [change.slot, change.id] as const)))
    const weighs = new Set(latest.values())

    for (const divergence of divergences) {
        if (divergence.verdict) continue
        const { key, entryId } = divergence
        const mark = markOf(divergence)
        const add = (target: Target, how: string) => {
            const list = causes.get(target.id) ?? []
            if (list.some((row) => row.mark === mark)) return
            causes.set(target.id, [...list, { key, mark, how }])
            info.set(mark, { key, mark, title: divergence.title, cause: divergence.cause, effect: divergence.effect, facts: divergence.factIds.flatMap((id) => facts.get(id) ?? []), sources: divergence.sources })
        }
        for (const row of divergence.affected) {
            const how = [...row.chain.map((step, i) => (i ? `${step.how} “${row.chain[i - 1]!.title}”` : "")).filter(Boolean), ...(row.why ? [row.why.text] : [])].at(-1) ?? divergence.effect
            const node = tree.byId.get(targets.get(row.unitId)?.nodeId ?? row.unitId)
            const own = targets.get(row.unitId)
            if (row.impact === "context" || (!own && !(node && all.some((target) => target.nodeId === node.id)))) {
                const place = tree.byId.get(row.placeId)
                if (place && !own) context.set(row.unitId, { id: row.unitId, title: row.title, placeId: row.placeId })
                continue
            }
            for (const target of reach(all, row.unitId, entryId)) add(target, target.id === row.unitId ? how : `faz parte de “${row.title}”, que ${how.charAt(0).toLowerCase()}${how.slice(1)}`)
        }
        // A comparação só acompanha pistas e encontros: aqui, qualquer trecho que cite quem mudou.
        if (entryId && divergence.factIds.some((id) => weighs.has(id))) for (const target of all) if (cites(target, entryId)) add(target, `cita “${divergence.title}”`)
    }
    for (const id of [...context.keys()]) if (causes.has(id)) context.delete(id)
    // Uma sessão só sugerida nunca é ajustada, mesmo que algo dela seja texto do capítulo.
    for (const row of divergences.flatMap((divergence) => (divergence.verdict ? [] : divergence.affected))) if (tree.byId.get(row.unitId)?.kind === "session" && !sessions.has(row.unitId)) context.set(row.unitId, { id: row.unitId, title: row.title, placeId: row.unitId })
    return { causes, info, context: [...context.values()] }
}

/** O item afetado e o que está escrito nele. Se só alguns trechos citam quem mudou, são só eles. */
export function reach(all: readonly Target[], unitId: string, entryId: string | null): Target[] {
    const own = all.filter((target) => target.id === unitId)
    if (own[0] && (own[0].kind !== "node" || own[0].subject.kind !== "node")) return own
    const node = own[0]?.subject.kind === "node" ? own[0].subject.node : null
    // Uma situação do capítulo é um item à parte na comparação.
    const inside = all.filter((target) => target.nodeId === unitId && target.kind !== "node" && !(target.subject.kind === "brief" && target.subject.block.section === "situation"))
    if (node?.kind !== "scene" && entryId) {
        const citing = [...own, ...inside].filter((target) => cites(target, entryId))
        if (citing.length) return citing
    }
    return [...own, ...inside]
}

/** A próxima sessão preparada e o capítulo dela; sem nenhuma, o primeiro lugar com algo a ajustar. */
export function defaultPlaces(board: Board, targets: ReadonlyMap<string, Target>, causes: Affects["causes"]): string[] {
    const tree = planTree(board.content)
    const prepared = preparedSessions(board)
    const places = new Set([...targets.values()].map((target) => target.placeId))
    const next = tree.sequence.find((node) => node.kind === "session" && prepared.has(node.id) && [...targets.values()].some((target) => target.placeId === node.id && target.hold !== "played"))
    if (next) return [next.id, ...(next.parentId && places.has(next.parentId) ? [next.parentId] : [])]
    const first = [...causes.keys()].map((id) => targets.get(id)!.placeId)[0]
    return first ? [first] : []
}
