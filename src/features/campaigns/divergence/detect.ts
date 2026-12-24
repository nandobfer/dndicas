import { planTree, type PlanTree } from "../plan/tree"
import type { Confidence, DivergenceKind } from "./constants"
import { applyVerdicts } from "./decisions"
import { holderOf, isBroken, lineageOf, type Unit } from "./graph"
import { affectedBy, impactOf, relevanceOf, startsFrom, startsFromEntry, startsFromReadings, type Start } from "./impact"
import { readStory, type LivedUnit, type Story } from "./story"
import type { Divergence, DivergenceInput, DivergenceResult, FactSource, Night, NightOutcome } from "./types"

/**
 * As nove divergências (DND-133), calculadas a cada leitura a partir do que o mestre confirmou: se um fato muda, elas mudam junto.
 * O plano nunca é tocado, e a falta de registro nunca vira omissão. Módulo puro.
 */

const quote = (title: string) => `“${title}”`
const APPROXIMATE = "Não há cópia do plano usado naquela noite: a comparação usa a versão mais próxima."

interface Draft {
    kind: DivergenceKind
    /** Item, entrada ou fato que dá identidade à divergência. */
    of: string
    title: string
    cause: string
    effect: string
    night: Night | null
    unitId?: string | null
    otherId?: string | null
    entryId?: string | null
    facts?: { id: string; stamp: string; source: FactSource }[]
    confidence?: Confidence
    by?: Divergence["by"]
    uncertainties?: string[]
    starts?: Start[]
    about?: (string | null)[]
}

function build(story: Story, draft: Draft): Divergence {
    const { night, facts = [] } = draft
    const effects = story.input.readings.effects.filter((row) => !row.contradicts && facts.some((fact) => fact.id === row.factId))
    const affected = affectedBy(story, [...(draft.starts ?? []), ...startsFromReadings(story, effects, draft.title)])
    return {
        key: `${draft.kind}:${draft.of}`,
        kind: draft.kind,
        title: draft.title,
        cause: draft.cause,
        effect: draft.effect,
        nightId: night?.id ?? null,
        unitId: draft.unitId ?? null,
        otherId: draft.otherId ?? null,
        entryId: draft.entryId ?? null,
        factIds: facts.map((fact) => fact.id),
        sources: facts.map((fact) => fact.source),
        confidence: draft.confidence ?? "sure",
        by: draft.by ?? "rule",
        uncertainties: [...(draft.uncertainties ?? []), ...(night?.approximate && !["world", "relation"].includes(draft.kind) ? [APPROXIMATE] : [])],
        relevance: relevanceOf(story, draft.about ?? [draft.unitId ?? null], affected),
        impact: impactOf(affected),
        affected,
        stamp: facts.map((fact) => fact.stamp).join("|"),
        verdict: null,
        changed: false,
        revision: 0,
    }
}

const byOf = ({ by }: Pick<LivedUnit, "by">): Divergence["by"] => (by === "review" ? "rule" : by)
const asked = (confidence: Confidence, title: string) => (confidence === "sure" ? [] : [`A IA ligou este fato a ${quote(title)}. Confira se foi mesmo isso.`])
const factOf = (outcome: NightOutcome | null) => (outcome ? [{ id: outcome.id, stamp: outcome.stamp, source: outcome.source }] : [])

/** Onde o item estava no plano daquela noite, se era depois do que se jogou. */
function laterPlace(unit: Unit, night: Night, usedTree: PlanTree | null, current: PlanTree) {
    if (!night.sessionId) return null
    const tree = usedTree?.byId.has(unit.nodeId) && usedTree.byId.has(night.sessionId) ? usedTree : current
    if (!tree.byId.has(unit.nodeId) || !tree.byId.has(night.sessionId)) return null
    const at = tree.positionOf(night.sessionId)
    if (unit.kind === "situation") {
        const sessions = tree.sequence.filter((node) => node.session?.covers.some((cover) => cover.id === unit.id))
        if (sessions.length) return sessions.every((node) => tree.positionOf(node.id) > at) ? sessions[0]! : null
    }
    const session = holderOf(tree, unit.nodeId, "session")
    if (session) return tree.positionOf(session.id) > at ? session : null
    const chapter = holderOf(tree, unit.nodeId, "chapter")
    return chapter && chapter.id !== holderOf(tree, night.sessionId, "chapter")?.id && tree.positionOf(chapter.id) > at ? chapter : null
}

function anticipations(story: Story): Draft[] {
    const trees = new Map(story.input.nights.map((night) => [night.id, night.plan && planTree(night.plan)]))
    const rows = [...story.lived, ...[...story.likely].filter(([id]) => !story.lived.has(id))]
    const early = rows.flatMap(([unitId, lived]) => {
        const unit = story.graph.units.get(unitId)
        const place = unit && lived.night && laterPlace(unit, lived.night, trees.get(lived.night.id) ?? null, story.graph.tree)
        return unit && place ? [{ unit, lived, place, night: lived.night! }] : []
    })
    const ids = new Set(early.map((row) => row.unit.id))
    return early
        .filter(({ unit }) => !lineageOf(story.graph.tree, unit.nodeId).some((node) => node.id !== unit.id && ids.has(node.id)))
        .map(({ unit, lived, place, night }) => ({
            kind: "anticipation" as const,
            of: unit.id,
            title: unit.title,
            cause: `Aconteceu em ${quote(night.title)}, antes do previsto.`,
            effect: place.id === unit.id ? "Já foi vivido: o que vem antes dele no plano ainda não." : `Estava previsto para ${quote(place.title)}, que ainda conta com isso.`,
            night,
            unitId: unit.id,
            facts: factOf(lived.outcome),
            confidence: lived.confidence,
            by: byOf(lived),
            uncertainties: asked(lived.confidence, unit.title),
            starts: [
                ...(place.id !== unit.id && story.graph.units.has(place.id) ? [{ unitId: place.id, chain: [{ unitId: unit.id, title: unit.title, how: "" }, { unitId: place.id, title: place.title, how: "contava com" }], follow: false }] : []),
                ...startsFrom(story, unit.id),
            ],
        }))
}

/** O que ficou num caminho que a história não tomou, com o que se viveu no lugar. */
type Closed = Map<string, LivedUnit>

/** O improviso ou a outra alternativa que ficou no lugar do item. */
function substitutions(story: Story): { drafts: Draft[]; taken: Set<string>; closed: Closed } {
    const { graph, matches, outcomes, lived, states } = story
    const drafts: Draft[] = []
    const taken = new Set<string>()
    for (const match of matches) {
        const unit = match.way === "replaces" && match.unitId ? graph.units.get(match.unitId) : undefined
        if (!unit || lived.has(unit.id)) continue
        const { night, outcome } = outcomes.get(match.factId)!
        if (match.confidence === "sure") taken.add(unit.id)
        drafts.push({
            kind: "substitution",
            of: `${unit.id}:${match.factId}`,
            title: unit.title,
            cause: `${quote(outcome.title)} ocupou o lugar dele em ${quote(night.title)}.`,
            effect: match.why || "O que contava com este item agora parte de outro acontecimento.",
            night,
            unitId: unit.id,
            facts: factOf(outcome),
            confidence: match.confidence,
            by: byOf(match),
            uncertainties: asked(match.confidence, unit.title),
            starts: [...startsFrom(story, unit.id, { self: true }), ...startsFrom(story, unit.id, { next: true })],
        })
    }

    // Uma escolha feita fecha as outras saídas, menos as que ainda são alcançadas pela que se viveu.
    const reached = new Set<string>()
    for (const { targets } of graph.forks) {
        for (const id of targets) if (lived.has(id)) reach(id)
    }
    function reach(start: string) {
        const queue = [start]
        for (const id of queue) for (const other of graph.next.get(id) ?? []) if (!reached.has(other)) queue.push((reached.add(other), other))
    }
    const closed: Closed = new Map()
    for (const { from, targets } of graph.forks) {
        const chosen = targets.find((id) => lived.has(id))
        if (!chosen) continue
        for (const id of targets) {
            if (id === chosen || lived.has(id) || reached.has(id) || taken.has(id) || states[id] === "postponed") continue
            const unit = graph.units.get(id)!
            const instead = lived.get(chosen)!
            const { night, outcome, confidence } = instead
            const inside = lost(story, id, closed, instead)
            taken.add(id)
            drafts.push({
                kind: "substitution",
                of: `${id}:${chosen}`,
                title: unit.title,
                cause: `Em ${quote(graph.units.get(from)!.title)}, a história seguiu por ${quote(graph.units.get(chosen)!.title)}.`,
                effect: "Este caminho ficou para trás, com o que só se alcança por ele.",
                night,
                unitId: id,
                otherId: chosen,
                facts: factOf(outcome),
                confidence,
                by: byOf(instead),
                starts: [...startsFrom(story, id, { self: true }), ...inside.filter((other) => other !== id).map((other): Start => ({ unitId: other, chain: [{ unitId: id, title: unit.title, how: "" }, { unitId: other, title: graph.units.get(other)!.title, how: "só se alcança por" }], follow: true }))],
            })
        }
    }
    return { drafts, taken, closed }
}

/** O item, o que está dentro dele e o que só se alcança por ele. */
function lost({ graph, isPast }: Story, start: string, closed: Closed, instead: LivedUnit): string[] {
    const own: string[] = []
    const queue = [start]
    for (const id of queue) {
        if (closed.has(id) || (id !== start && isPast(id))) continue
        closed.set(id, instead)
        own.push(id)
        for (const node of graph.tree.subtreeOf(id)) if (!closed.has(node.id)) queue.push(node.id)
        for (const other of graph.next.get(id) ?? []) if ((graph.sources.get(other) ?? []).every((source) => closed.has(source))) queue.push(other)
    }
    return own
}

/** Adiados e pulados que o mestre confirmou. O que está dentro de outro na mesma situação não se repete. */
function leftBehind(story: Story, taken: ReadonlySet<string>): Draft[] {
    const { graph, pending } = story
    return [...pending].flatMap(([id, { night, outcome }]): Draft[] => {
        const unit = graph.units.get(id)
        if (!unit || taken.has(id) || graph.tree.ancestorsOf(id).some((node) => pending.get(node.id)?.outcome.outcome === outcome.outcome || taken.has(node.id))) return []
        const postponed = outcome.outcome === "postponed"
        return [
            {
                kind: postponed ? "postponement" : "omission",
                of: id,
                title: unit.title,
                cause: `O mestre confirmou que ficou ${postponed ? "para depois" : "de fora"} em ${quote(night.title)}.`,
                effect: postponed ? "Continua valendo, mas o que contava com ele precisa esperar." : "Não aconteceu, e o que contava com ele perdeu esse apoio.",
                night,
                unitId: id,
                facts: factOf(outcome),
                starts: startsFrom(story, id, { next: true }),
            },
        ]
    })
}

function invalidations(story: Story, closed: Closed): Draft[] {
    const { graph, states, isPast, pending, input } = story
    // O que foi substituído ainda pode ter o papel cumprido por outro acontecimento: só o pulado e o caminho fechado encerram uma exigência.
    const replaced = new Set(story.matches.flatMap((match) => (match.way === "replaces" && match.confidence === "sure" && match.unitId ? [match.unitId] : [])))
    const over = { has: (id: string) => !replaced.has(id) && (closed.has(id) || states[id] === "skipped") }
    const rules = [...graph.units.values()].flatMap((unit): Draft[] => {
        if (isPast(unit.id) || closed.has(unit.id)) return []
        const groups = unit.node ? unit.node.requires : (unit.piece?.requires ?? []).map((id) => ({ mode: "all" as const, nodeIds: [id] }))
        const broken = groups.filter((group) => isBroken({ ...group, nodeIds: group.nodeIds.filter((id) => graph.units.has(id)) }, over) && group.nodeIds.some((id) => graph.units.has(id)))
        if (!broken.length) return []
        const missing = [...new Set(broken.flatMap((group) => group.nodeIds.filter((id) => graph.units.has(id) && over.has(id))))]
        const last = missing.flatMap((id) => pending.get(id) ?? closed.get(id) ?? []).at(-1)
        const any = broken.some((group) => group.mode === "any" && group.nodeIds.length > 1)
        return [
            {
                kind: "invalidation",
                of: unit.id,
                title: unit.title,
                cause: `${any ? "Nenhuma das opções que ele exigia resta" : "Exigia o que não vai mais acontecer"}: ${missing.map((id) => quote(graph.units.get(id)!.title)).join(", ")}.`,
                effect: "Como está escrito, este item não tem mais como acontecer.",
                night: last?.night ?? null,
                unitId: unit.id,
                otherId: missing[0] ?? null,
                facts: factOf(last?.outcome ?? null),
                starts: startsFrom(story, unit.id, { self: true }),
            },
        ]
    })
    const told = new Set(rules.map((row) => row.unitId))
    const read = input.readings.effects.flatMap((row): Draft[] => {
        const unit = graph.units.get(row.unitId)
        const fact = factIn(story, row.factId)
        if (!row.contradicts || !unit || !fact || told.has(unit.id) || isPast(unit.id) || closed.has(unit.id)) return []
        return [
            {
                kind: "invalidation",
                of: `${unit.id}:${row.factId}`,
                title: unit.title,
                cause: `${quote(fact.title)}, em ${quote(fact.night.title)}, contradiz o que ele supõe.`,
                effect: row.why,
                night: fact.night,
                unitId: unit.id,
                facts: [fact],
                confidence: row.confidence,
                by: "ai",
                uncertainties: ["Leitura da IA: confira o trecho antes de mudar a preparação."],
                starts: startsFrom(story, unit.id, { self: true }),
            },
        ]
    })
    return [...rules, ...read]
}

/** Um resultado do roteiro ou uma mudança do mundo, pela identidade. */
function factIn({ input: { nights } }: Story, id: string) {
    for (const night of nights) {
        const outcome = night.outcomes.find((row) => row.id === id)
        if (outcome) return { night, id, title: outcome.title, stamp: outcome.stamp, source: outcome.source }
        const change = night.changes.find((row) => row.id === id)
        if (change) return { night, id, title: `${change.entry}: ${change.label}`, stamp: change.stamp, source: change.source }
    }
    return null
}

/** Trechos vividos que o plano não previa e, depois deles, a volta a um marco previsto. */
function detours(story: Story): Draft[] {
    const { steps, graph, matchOf, outcomes, input, lived } = story
    const nights = new Map(input.nights.map((night) => [night.id, night]))
    const drafts: Draft[] = []
    let run: typeof steps = []
    let last: string | null = null
    /** Desde o último marco vivido, a história saiu do que estava previsto. */
    let off = false
    const flush = (index: number) => {
        const night = run[0] && nights.get(run[0].nightId!)
        const back = steps.slice(index).find((step) => !step.improvised)?.unitId
        if (night)
            drafts.push({
                kind: "branch",
                of: run[0]!.factId!,
                title: run[0]!.title,
                cause: run.length > 1 ? `${run.length} acontecimentos de ${quote(night.title)} não estavam no plano.` : `Aconteceu em ${quote(night.title)} e não estava no plano.`,
                effect: back ? `Depois disso, a história voltou a ${quote(graph.units.get(back)!.title)}.` : "Daqui a história segue por um caminho que o plano ainda não conhece.",
                night,
                unitId: last,
                otherId: back ?? null,
                facts: run.flatMap((step) => factOf(outcomes.get(step.factId!)!.outcome)),
                about: [],
            })
        run = []
    }
    for (const [index, step] of steps.entries()) {
        const match = step.factId ? matchOf.get(step.factId) : undefined
        if (run.length && step.nightId !== run[0]!.nightId) flush(index)
        if (step.improvised) {
            off = true
            // Um improviso que ocupou o lugar de um item, ou que a IA ligou a um, já é contado como tal.
            if (match && !match.unitId) run.push(step)
            else flush(index)
            continue
        }
        flush(index)
        last = step.unitId
        const unit = graph.units.get(step.unitId ?? "")
        if (unit?.kind !== "milestone") continue
        const around = unit.node!.requires.flatMap((group) => (group.nodeIds.some((id) => lived.has(id)) && (group.mode === "any" || group.nodeIds.every((id) => lived.has(id))) ? [] : group.nodeIds.filter((id) => graph.units.has(id) && !lived.has(id))))
        const night = step.nightId ? nights.get(step.nightId) : undefined
        if (night && (off || around.length))
            drafts.push({
                kind: "convergence",
                of: unit.id,
                title: unit.title,
                cause: around.length ? `Foi alcançado sem ${around.map((id) => quote(graph.units.get(id)!.title)).join(", ")}.` : `Foi alcançado em ${quote(night.title)} por um caminho que o plano não previa.`,
                effect: "O marco previsto aconteceu: o que depende dele continua valendo.",
                night,
                unitId: unit.id,
                facts: factOf(outcomes.get(step.factId ?? "")?.outcome ?? null),
                uncertainties: around.filter((id) => story.states[id] === "unknown").map((id) => `${quote(graph.units.get(id)!.title)} está sem registro: pode ter acontecido sem a revisão notar.`),
            })
        off = false
    }
    flush(steps.length)
    return drafts
}

/** O que mudou no mundo e nas relações, por ficha e por noite. Só a última mudança de um campo ainda pesa no que vem. */
function shifts(story: Story): Draft[] {
    const { nights } = story.input
    const latest = new Map(nights.flatMap((night) => night.changes.map((change) => [change.slot, night.id] as const)))
    return nights.flatMap((night) => {
        const groups = Map.groupBy(night.changes, (change) => `${change.kind}:${change.entryId}`)
        return [...groups.values()].map((changes): Draft => {
            const [first] = changes
            const current = changes.some((change) => latest.get(change.slot) === night.id)
            return {
                kind: first!.kind,
                of: `${first!.entryId}:${night.id}`,
                title: first!.entry,
                cause: `Em ${quote(night.title)}: ${changes.map((change) => `${change.label}, de ${change.before || "nada"} para ${change.after || "nada"}`).join("; ")}.`,
                effect: current ? "O que cita esta ficha pode contar com o que ela era antes." : "Mudou de novo em uma sessão seguinte.",
                night,
                entryId: first!.entryId,
                facts: changes,
                starts: current ? startsFromEntry(story, first!.entryId, first!.entry) : [],
            }
        })
    })
}

/** Efeitos que a IA viu num fato que não gerou nenhuma divergência. */
function echoes(story: Story, told: ReadonlySet<string>): Draft[] {
    const loose = story.input.readings.effects.filter((row) => !row.contradicts && !told.has(row.factId) && story.graph.units.has(row.unitId) && !story.isPast(row.unitId))
    return [...new Set(loose.map((row) => row.factId))].flatMap((id): Draft[] => {
        const fact = factIn(story, id)
        if (!fact) return []
        const own = loose.filter((row) => row.factId === id)
        return [{ kind: "world", of: id, title: fact.title, cause: `Aconteceu em ${quote(fact.night.title)}.`, effect: own[0]!.why, night: fact.night, facts: [fact], confidence: own.some((row) => row.confidence === "likely") ? "likely" : "possible", by: "ai", uncertainties: ["Leitura da IA: confira o trecho antes de mudar a preparação."] }]
    })
}

export function detectDivergences(input: DivergenceInput): DivergenceResult {
    const story = readStory(input)
    const { drafts, taken, closed } = substitutions(story)
    const rules = [...anticipations(story), ...drafts, ...leftBehind(story, taken), ...invalidations(story, closed), ...detours(story), ...shifts(story)]
    const told = new Set(rules.flatMap((draft) => (draft.facts ?? []).map((fact) => fact.id)))
    const night = new Map(input.nights.map((row, i) => [row.id, i]))
    const divergences = [...rules, ...echoes(story, told)].map((draft) => build(story, draft)).sort((a, b) => (night.get(b.nightId ?? "") ?? -1) - (night.get(a.nightId ?? "") ?? -1))
    return { divergences: applyVerdicts(divergences, input.decisions.verdicts), steps: story.steps, matches: story.matches, states: story.states }
}
