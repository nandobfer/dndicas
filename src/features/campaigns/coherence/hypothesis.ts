import { durationText } from "../arcs/calendar"
import type { Night, NightChange, NightOutcome } from "../divergence/types"
import { planGraph } from "../divergence/graph"
import { JOURNAL_STATUS_LABELS } from "../journal/constants"
import { relationKey, relationText, UNTYPED_RELATION } from "../journal/relations"
import { hasHappened } from "../plan/view"
import type { Target } from "../reconcile/types"
import { quote } from "./text"
import type { CoherenceBase, Entry, Hypothesis } from "./types"

/** A hipótese posta sobre uma cópia do que existe (DND-143): nada daqui é gravado, e o original não muda. Módulo puro. */
export const HYPOTHESIS = "hypothesis"
const titleIn = ({ board }: CoherenceBase, id: string) => quote(board.content.nodes.find((node) => node.id === id)?.title ?? "")
const nameIn = ({ entries }: CoherenceBase, id: string) => entries.get(id)?.title || "Sem nome"

export function hypothesisTitle(base: CoherenceBase, row: Hypothesis): string {
    if (row.type === "being") return `Se ${nameIn(base, row.entryId)} ${row.status === "dead" ? "morrer" : row.status === "missing" ? "desaparecer" : "voltar"}`
    if (row.type === "item") return row.holderId ? `Se ${quote(nameIn(base, row.entryId))} ficar com ${nameIn(base, row.holderId)}` : `Se ${quote(nameIn(base, row.entryId))} ficar sem dono`
    if (row.type === "scene") return `Se ${titleIn(base, row.nodeId)} ${row.outcome === "happened" ? "acontecer" : "for pulada"}`
    if (row.type === "path") return `Se, em ${titleIn(base, row.from)}, a história seguir por ${titleIn(base, row.to)}`
    if (row.type === "time") return `Se passar mais ${durationText(row.hours)}`
    const entry = base.entries.get(row.entryId)
    const relation = entry?.relations.find((item) => relationKey(item) === row.relation)
    return `Se terminar o vínculo entre ${nameIn(base, row.entryId)} e ${nameIn(base, relation?.entryId ?? "")}`
}

/** Por que a hipótese não vale para o que existe hoje. Nulo: pode simular. */
export function hypothesisProblem(base: CoherenceBase, row: Hypothesis): string | null {
    const { entries, board } = base
    const nodeProblem = (id: string) => {
        const node = board.content.nodes.find((item) => item.id === id)
        if (!node) return "Este item saiu do plano. Escolha outro."
        if (board.table.done.has(id) || hasHappened(node, board.lived)) return "Isto já aconteceu. Escolha algo que ainda não foi jogado."
        return board.table.skipped.has(id) ? "Este item já foi pulado. Escolha outro." : null
    }
    if (row.type === "time") return null
    if (row.type === "scene") return nodeProblem(row.nodeId)
    if (row.type === "path") return planGraph(board.content).forks.some((fork) => fork.from === row.from && fork.targets.includes(row.to)) ? nodeProblem(row.to) : "Este caminho não existe mais no plano. Escolha outro."
    const entry = entries.get(row.entryId)
    if (!entry) return "O registro foi excluído do diário. Escolha outro."
    if (row.type === "being") {
        if (entry.kind !== "npc" && entry.kind !== "character") return "Escolha um personagem ou NPC."
        return entry.status === row.status || (row.status === "alive" && entry.status !== "dead" && entry.status !== "missing") ? "Já é assim no diário. Escolha outra situação." : null
    }
    if (row.type === "item") {
        if (entry.kind !== "item") return "Escolha um item."
        if (row.holderId && !entries.has(row.holderId)) return "Quem ficaria com o item não existe mais no diário."
        return entry.holder === row.holderId ? "O item já está assim no diário. Escolha outra pessoa." : null
    }
    return entry.relations.some((relation) => relationKey(relation) === row.relation && !relation.until) ? null : "Este vínculo não existe mais ou já terminou."
}

const NOWHERE = { playId: null, analysisId: null, itemId: null, entryId: null, recordingId: null, at: null, lineId: null }
const outcome = (base: CoherenceBase, nodeId: string, result: "happened" | "skipped"): NightOutcome => {
    const node = base.board.content.nodes.find((row) => row.id === nodeId)
    return { id: `${HYPOTHESIS}:${nodeId}`, nodeId, kind: node?.kind ?? null, title: node?.title ?? "", text: "", outcome: result, source: NOWHERE, stamp: "" }
}
const change = (entry: Entry, field: string, label: string, before: string, after: string, kind: NightChange["kind"] = "world"): NightChange => ({ id: `${HYPOTHESIS}:${entry.id}`, slot: `${entry.id}:${field}`, kind, entryId: entry.id, entry: entry.title, label, before, after, source: NOWHERE, stamp: "" })

/** Uma noite que não existe, depois de todas, onde só a hipótese aconteceu. */
function withNight(base: CoherenceBase, { outcomes = [], changes = [] }: Partial<Pick<Night, "outcomes" | "changes">>): CoherenceBase["divergence"] {
    const night: Night = { id: HYPOTHESIS, analysisId: null, sessionId: null, title: "Hipótese", startedAt: Number.MAX_SAFE_INTEGER, finished: false, open: false, plan: null, earlier: [], approximate: false, outcomes, changes }
    return { ...base.divergence, nights: [...base.divergence.nights, night] }
}
const withEntry = ({ entries }: CoherenceBase, entry: Entry) => new Map(entries).set(entry.id, entry)

function reach(base: CoherenceBase, nodeId: string, result: "happened" | "skipped"): CoherenceBase {
    const { board, targets } = base
    const divergence = withNight(base, { outcomes: [outcome(base, nodeId, result)] })
    if (result === "skipped") return { ...base, divergence, board: { ...board, table: { ...board.table, skipped: new Set(board.table.skipped).add(nodeId) } } }
    const inside = new Set([nodeId, ...planGraph(board.content).tree.subtreeOf(nodeId).map((node) => node.id)])
    const kind = board.content.nodes.find((node) => node.id === nodeId)?.kind
    // Só uma cena se vive inteira de uma vez: começar um capítulo não joga o que há nele.
    const played = (target: Target) => target.nodeId === nodeId || (kind === "scene" && inside.has(target.nodeId))
    return { ...base, divergence, targets: new Map([...targets].map(([id, target]) => [id, played(target) ? { ...target, hold: "played" as const } : target])), board: { ...board, table: { ...board.table, done: new Set(board.table.done).add(nodeId) } } }
}

export function applyHypothesis(base: CoherenceBase, row: Hypothesis): CoherenceBase {
    if (row.type === "scene") return reach(base, row.nodeId, row.outcome)
    if (row.type === "path") return reach(base, row.to, "happened")
    if (row.type === "time") {
        const { story } = base
        const order = story.spans.reduce((max, span) => Math.max(max, span.order), 0) + 1
        return { ...base, story: { ...story, spans: [...story.spans, { id: HYPOTHESIS, kind: "other", title: "Hipótese", hours: row.hours, certainty: "exact", note: "", playId: null, playedAt: null, entryId: null, routeId: null, order, revision: 0, updatedAt: 0 }] } }
    }
    const entry = base.entries.get(row.entryId)!
    if (row.type === "being") return { ...base, entries: withEntry(base, { ...entry, status: row.status }), divergence: withNight(base, { changes: [change(entry, "status", "Situação", entry.status ? JOURNAL_STATUS_LABELS[entry.status] : "", JOURNAL_STATUS_LABELS[row.status])] }) }
    if (row.type === "item") {
        const name = (id: string | null) => (id ? nameIn(base, id) : "")
        // O item mudou de mãos: as entregas de antes já não dizem com quem ele está.
        return { ...base, entries: withEntry(base, { ...entry, holder: row.holderId }), deliveries: base.deliveries.filter((delivery) => delivery.entryId !== entry.id), divergence: withNight(base, { changes: [change(entry, "holder", "Com quem está", name(entry.holder), name(row.holderId))] }) }
    }
    const relation = entry.relations.find((item) => relationKey(item) === row.relation)!
    return { ...base, entries: withEntry(base, { ...entry, relations: entry.relations.filter((item) => item !== relation) }), divergence: withNight(base, { changes: [change(entry, `relation:${row.relation}`, `Vínculo com ${nameIn(base, relation.entryId)}`, relationText(relation) || UNTYPED_RELATION, "terminado", "relation")] }) }
}
