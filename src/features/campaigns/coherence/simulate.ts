import { storyDate, durationText } from "../arcs/calendar"
import { clockState, decidedEvents, elapsed } from "../arcs/clocks"
import { completionEffects, outcomeOf, propose } from "../arcs/propose"
import type { Proposal, StoryInput, StoryMove } from "../arcs/types"
import { detectDivergences } from "../divergence/detect"
import { isBroken } from "../divergence/graph"
import type { Affected } from "../divergence/types"
import { JOURNAL_ENTRY_KIND_LABELS } from "../journal/constants"
import { relationKey, relationText, UNTYPED_RELATION } from "../journal/relations"
import { readFields } from "../reconcile/patch"
import { basisStamp } from "./basis"
import { findingsIn } from "./check"
import { COHERENCE_LIMITS as L, IMPACT_GROUPS } from "./constants"
import { contextOf, isBeing, isGone, statusRoot, whereOf, type Context } from "./context"
import { applyHypothesis, HYPOTHESIS, hypothesisTitle } from "./hypothesis"
import { blockOf, clueLost, waysOf } from "./rules/clue"
import { cites, list, plainText, quote, stampOf } from "./text"
import type { CoherenceBase, Finding, Hypothesis, Impact, Place, SimulationResult } from "./types"

/**
 * O que mudaria se a hipótese fosse verdade (DND-143): as mesmas regras, antes e depois, sobre uma cópia em memória. O resultado é sempre
 * condicional e nunca vira fato, divergência ou contexto de outra IA. Módulo puro.
 */

/** O texto dos achados fala do que é; aqui, do que seria. */
const WOULD: readonly (readonly [RegExp, string])[] = [
    [/morreu, segundo o diário/g, "teria morrido"],
    [/desapareceu, segundo o diário/g, "teria desaparecido"],
    [/O diário diz que o item já é de/g, "O item já estaria com"],
    [/O diário diz que o item está com/g, "O item estaria com"],
    [/O mestre pulou esta cena/g, "Esta cena seria pulada"],
    [/foi pulada/g, "seria pulada"],
    [/A história seguiu por/g, "A história teria seguido por"],
    [/não vai acontecer/g, "não aconteceria"],
    [/não vai mais acontecer/g, "não aconteceria mais"],
    [/não tem mais como acontecer/g, "não teria mais como acontecer"],
    [/não tem como ser descoberta/g, "não teria como ser descoberta"],
    [/ficou sem nenhuma forma/g, "ficaria sem nenhuma forma"],
    [/ficou sem saída/g, "ficaria sem saída"],
    [/já passou$/g, "já teria passado"],
    [/ venceu$/g, " venceria"],
]
const would = (text: string) => WOULD.reduce((value, [from, to]) => value.replace(from, to), text)

/** Um impacto antes de ganhar a versão. */
type Draft = Omit<Impact, "stamp"> & { /** A versão do achado de que ele vem. */ version?: string }

const subjectOf = (row: Hypothesis): string | null => ("entryId" in row ? row.entryId : null)
const clean = (places: readonly Place[]): Place[] => places.map(({ kind, id }) => ({ kind, id }))

function fromFinding(finding: Finding, context: Context, title: string, about: string | null): Draft {
    const { graph, targets, closed } = context
    const target = finding.targets.map((id) => targets.get(id)).find(Boolean)
    const last = finding.evidence.at(-1)!
    // Pelos itens que caíram, até a causa.
    const steps: string[] = []
    const seen = new Set<string>()
    if (finding.kind === "quest") for (let id: string | null | undefined = finding.key.startsWith("quest:node:") ? finding.key.slice(11) : null; id && !seen.has(id); id = closed.get(id)?.by) {
        seen.add(id)
        steps.unshift(quote(graph.tree.byId.get(id)?.title ?? ""))
    }
    const direct = about ? finding.root === statusRoot({ id: about }) || finding.entryIds.includes(about) : finding.kind === "time" || steps.length <= 2
    return {
        id: `finding:${finding.key}`,
        group: finding.nature === "missing" || finding.nature === "doubtful" || finding.nature === "intentional" || finding.certainty !== "sure" ? "uncertain" : direct ? "direct" : "indirect",
        title: would(finding.title),
        text: would(finding.text),
        chain: [title, ...(steps.length ? steps : [target ? whereOf(context, target) : last.label])],
        place: target ? { kind: "target", id: target.id } : { kind: last.kind, id: last.id },
        basis: clean(finding.evidence),
        suggestion: finding.adjust ?? finding.suggestion,
        targets: finding.targets,
        version: finding.stamp,
        ...(finding.byHand ? { byHand: true as const } : {}),
    }
}

function fromAffected(row: Affected, { targets }: Context, title: string): Draft {
    const own = targets.has(row.unitId) ? [row.unitId] : []
    const how = row.chain.at(-1)!.how
    return {
        id: `unit:${row.unitId}`,
        group: row.why ? "uncertain" : row.direct ? "direct" : "indirect",
        title: quote(row.title),
        text: row.why?.text ?? (how === "cita" ? "O texto cita quem mudaria. Confira se ele ainda faria sentido." : `Conta com algo que mudaria: ${how} ${quote(row.chain.at(-2)?.title ?? "")}.`),
        chain: [title, ...row.chain.slice(row.chain[0]!.unitId ? 0 : 1).map((step) => (step.how ? `${step.how} → ${quote(step.title)}` : quote(step.title)))],
        place: { kind: own.length ? "target" : "node", id: row.unitId },
        basis: row.chain.flatMap((step) => (step.unitId && step.unitId !== row.unitId ? [{ kind: "node" as const, id: step.unitId }] : [])),
        suggestion: own.length ? "Confira o texto e ajuste o que conta com isso." : "",
        targets: own,
    }
}

/** Facções, missões e pessoas alcançadas pelos vínculos do diário. Uma volta para no primeiro repetido. */
function throughBonds(base: CoherenceBase, start: string, title: string, only: string | null): Draft[] {
    const seen = new Set([start])
    const impacts: Draft[] = []
    let front = [{ id: start, chain: [title], doubtful: false }]
    const near = Map.groupBy(
        [...base.entries.values()].flatMap((entry) => entry.relations.flatMap((row) => (row.until || !base.entries.has(row.entryId) ? [] : [{ from: entry.id, to: row.entryId, row }, { from: row.entryId, to: entry.id, row }]))),
        (link) => link.from,
    )
    for (let depth = 1; depth <= L.depth && front.length; depth++) {
        const next: typeof front = []
        for (const { id, chain, doubtful } of front) {
            for (const { to, row } of near.get(id) ?? []) {
                if (seen.has(to) || (depth === 1 && only && relationKey(row) !== only)) continue
                const entry = base.entries.get(to)!
                // Uma pessoa só conta por perto; dali em diante, o que se move são facções e missões.
                if (entry.kind === "quest" ? entry.status && entry.status !== "active" : entry.kind !== "faction" && !(depth === 1 && isBeing(entry) && !isGone(entry))) continue
                seen.add(to)
                const unsure = doubtful || Boolean(row.doubtful)
                const how = relationText(row) || UNTYPED_RELATION
                const path = [...chain, `${how} → ${entry.title}`]
                impacts.push({
                    id: `entry:${to}`,
                    group: unsure ? "uncertain" : depth === 1 ? "direct" : "indirect",
                    title: `${JOURNAL_ENTRY_KIND_LABELS[entry.kind]} ${quote(entry.title)}`,
                    text: unsure ? "Há um vínculo no caminho que o diário marca como duvidoso." : entry.kind === "faction" ? "A facção perderia ou mudaria este vínculo. Pense em como ela reage." : entry.kind === "quest" ? "A missão tem vínculo com quem mudaria. Confira se ela segue." : `${entry.title} tem um vínculo com quem mudaria. Pense em como reage.`,
                    chain: path,
                    place: { kind: "entry", id: to },
                    basis: [{ kind: "entry", id }, { kind: "entry", id: to }],
                    suggestion: "",
                    targets: [],
                })
                if (!isBeing(entry)) next.push({ id: to, chain: path, doubtful: unsure })
            }
        }
        front = next
    }
    return impacts
}

/** Aceita em memória o que o tempo moveria e segue para os relógios que esperam por outros. */
function throughClocks(before: StoryInput, after: StoryInput, title: string): Draft[] {
    const old = new Set(propose(before).map((row) => row.key))
    const now = elapsed(after.spans)
    const chains = new Map<string, string[]>()
    const moved = new Map<string, Proposal[]>()
    let input = after
    for (let round = 0; round <= after.clocks.length; round++) {
        const fresh = propose(input).filter((row) => (row.kind === "move" || row.kind === "deadline") && row.clockId && !old.has(row.key) && !moved.get(row.clockId)?.some((other) => other.key === row.key))
        if (!fresh.length) break
        for (const row of fresh) {
            moved.set(row.clockId!, [...(moved.get(row.clockId!) ?? []), row])
            const trigger = after.clocks.find((clock) => clock.id === row.clockId)!.triggers.find((item) => item.id === row.triggerId)
            if (!chains.has(row.clockId!)) chains.set(row.clockId!, trigger?.kind === "clock" ? (chains.get(trigger.clockId) ?? [title]) : [title])
            const clock = after.clocks.find((item) => item.id === row.clockId)!
            if (chains.get(clock.id)!.at(-1) !== quote(clock.title)) chains.set(clock.id, [...chains.get(clock.id)!, quote(clock.title)])
        }
        input = { ...input, moves: [...input.moves, ...fresh.map((row): StoryMove => ({ id: `${HYPOTHESIS}:${row.key}`, key: row.key, source: row.source, verdict: "accepted", clockId: row.clockId, arcId: row.arcId, stepId: null, triggerId: row.triggerId, unit: row.unit, factId: null, delta: row.delta, at: row.at, until: null, note: "", entryId: null, outcome: null, createdAt: 0, active: true }))] }
    }
    return after.clocks.flatMap((clock): Draft[] => {
        const rows = moved.get(clock.id)
        if (!rows) return []
        const { from, to, completes } = outcomeOf(clock, decidedEvents(clock, before.moves), rows)
        const chain = chains.get(clock.id)!
        const due = clock.deadline !== null && now >= clock.deadline
        return from === to ? [] : [{ id: `clock:${clock.id}`, group: chain.length > 2 ? "indirect" : "direct", title: `O relógio ${quote(clock.title)} ${completes ? "completaria" : `iria de ${from} para ${to} de ${clock.segments}`}`, text: completes ? completionEffects(clock, after.clocks).join(" ") : due ? "O prazo dele também venceria." : "Você decide se ele avança, em Arcos e tempo.", chain, place: { kind: "clock", id: clock.id }, basis: [{ kind: "clock", id: clock.id }], suggestion: "", targets: [] }]
    })
}

/** O que segura a história mesmo assim: outra forma de chegar à pista ou outra opção da exigência. */
function alternatives(before: Context, after: Context, title: string): Draft[] {
    const clues = after.ahead.flatMap((target): Draft[] => {
        const ways = waysOf(target)
        if (!ways || clueLost(after, target)) return []
        const gone = ways.filter((way) => blockOf(after, way) && !blockOf(before, way))
        const left = ways.filter((way) => !blockOf(after, way))
        return gone.length ? [{ id: `clue:${target.id}`, group: "alternative", title: `${quote(target.title)} ainda pode ser descoberta`, text: `${left.length > 1 ? "Continuam valendo" : "Continua valendo só"}: ${list(left.map((way) => plainText(way.text)))}`, chain: [title, whereOf(after, target)], place: { kind: "target", id: target.id }, basis: left.flatMap((way) => (way.entryId ? [{ kind: "entry" as const, id: way.entryId }] : [])), suggestion: left.length > 1 ? "" : "Dê mais uma forma de chegar a esta pista.", targets: left.length > 1 ? [] : [target.id], byHand: true }] : []
    })
    const { tree } = after.graph
    const newly = new Set([...after.closed.keys()].filter((id) => !before.closed.has(id)))
    const nodes = tree.sequence.flatMap((node): Draft[] => {
        if (after.closed.has(node.id) || after.board.table.done.has(node.id)) return []
        const kept = node.requires.filter((group) => group.mode === "any" && group.nodeIds.some((id) => newly.has(id)) && !isBroken(group, after.closed))
        const sources = after.graph.sources.get(node.id) ?? []
        const ways = kept.length ? kept.flatMap((group) => group.nodeIds) : sources.some((id) => newly.has(id)) ? sources : []
        const left = ways.filter((id) => tree.byId.has(id) && !after.closed.has(id))
        return left.length ? [{ id: `route:${node.id}`, group: "alternative", title: `Ainda se chega a ${quote(node.title)}`, text: `Por ${list(left.map((id) => quote(tree.byId.get(id)!.title)))}.`, chain: [title, quote(node.title)], place: { kind: after.targets.has(node.id) ? "target" : "node", id: node.id }, basis: left.map((id) => ({ kind: "node", id })), suggestion: "", targets: [] }] : []
    })
    return [...clues, ...nodes]
}

/** Os arcos por onde a mudança passa. */
function throughArcs(context: Context, impacts: readonly Draft[], title: string): Draft[] {
    const { board, graph, story } = context
    const clocks = new Map(story.clocks.map((clock) => [clock.id, clock]))
    return board.content.arcs.flatMap((arc): Draft[] => {
        const via = impacts.filter(({ group, place, targets }) => {
            if (group === "alternative" || !place) return false
            if (place.kind === "clock") return clocks.get(place.id)?.arcId === arc.id
            return [place.id, ...targets].some((id) => {
                const node = graph.tree.byId.get(context.targets.get(id)?.nodeId ?? graph.units.get(id)?.nodeId ?? "")
                return node?.arcIds.includes(arc.id)
            })
        })
        const main = via.find((row) => row.group !== "uncertain") ?? via[0]
        return main ? [{ id: `arc:${arc.id}`, group: main.group === "uncertain" ? "uncertain" : "indirect", title: `Arco ${quote(arc.title)}`, text: `${via.length > 1 ? `${via.length} coisas que mudariam fazem` : "Algo que mudaria faz"} parte deste arco.`, chain: [...main.chain, `faz parte de → ${quote(arc.title)}`], place: null, basis: main.basis, suggestion: "", targets: [] }] : []
    })
}

/**
 * A versão do impacto: o que a tela mostra e o que o sustenta, com o texto inteiro dos itens citados. A evidência pode mudar sem que o resumo
 * mude, e um ajuste escrito sobre a de antes não vale para a nova.
 */
function sealed(base: CoherenceBase, { version, ...row }: Draft): Impact {
    const places = [...(row.place ? [row.place] : []), ...row.basis, ...row.targets.map((id): Place => ({ kind: "target", id }))]
    const texts = [...new Set(places.map((place) => place.id))].sort().flatMap((id) => {
        const target = base.targets.get(id)
        return target ? [[id, readFields(target.subject)]] : []
    })
    return { ...row, stamp: stampOf(row, version, basisStamp(base, places), texts) }
}

export function simulate(base: CoherenceBase, hypothesis: Hypothesis): SimulationResult {
    const title = hypothesisTitle(base, hypothesis)
    const next = applyHypothesis(base, hypothesis)
    const [before, after] = [contextOf(base), contextOf(next)]
    const about = subjectOf(hypothesis)
    const known = new Map(findingsIn(before).map((row) => [row.key, row]))
    const found = findingsIn(after)
    const impacts = new Map<string, Draft>()
    const add = (rows: readonly Draft[]) => rows.forEach((row) => impacts.has(row.id) || impacts.set(row.id, row))

    add(found.filter((row) => known.get(row.key)?.stamp !== row.stamp).map((row) => fromFinding(row, after, title, about)))
    const told = new Set([...impacts.values()].flatMap((row) => row.targets))
    const past = (id: string) => next.targets.get(id)?.hold === "played" || after.closed.has(after.graph.units.get(id)?.nodeId ?? "")
    const affected = detectDivergences(next.divergence).divergences.flatMap((row) => (row.nightId === HYPOTHESIS ? row.affected : []))
    // O caminho escolhido fecha os outros: o que caiu com eles aparece, mesmo sem ninguém depender dele.
    const lost = [...after.closed].flatMap(([id, closing]): Draft[] => (before.closed.has(id) || closing.why === "skipped" || impacts.has(`finding:quest:node:${id}`) ? [] : [{ id: `unit:${id}`, group: closing.why === "path" ? "direct" : "indirect", title: `${quote(after.graph.tree.byId.get(id)!.title)} não aconteceria mais`, text: closing.why === "path" ? "Fica no caminho que ficaria para trás." : "Fica num lugar que não aconteceria mais.", chain: [title, ...(closing.by && closing.why !== "path" ? [quote(after.graph.tree.byId.get(closing.by)?.title ?? "")] : []), quote(after.graph.tree.byId.get(id)!.title)], place: { kind: after.targets.has(id) ? "target" : "node", id }, basis: closing.by ? [{ kind: "node", id: closing.by }] : [], suggestion: "", targets: [] }]))
    add(lost)
    // Quem ainda tem outra opção não perde nada: aparece só entre os caminhos alternativos.
    const others = alternatives(before, after, title)
    const kept = new Set(others.map((row) => row.id))
    add(affected.filter((row) => !told.has(row.unitId) && !past(row.unitId) && !kept.has(`route:${row.unitId}`)).map((row) => fromAffected(row, after, title)))
    // Quem volta ou um item que troca de mãos não desfaz vínculos: só quem sai e o vínculo que termina mexem com os outros.
    if (hypothesis.type === "being" && hypothesis.status !== "alive") add(throughBonds(base, hypothesis.entryId, title, null))
    if (hypothesis.type === "bond") add(throughBonds(base, hypothesis.entryId, title, hypothesis.relation))
    if (hypothesis.type === "time") add(throughClocks(base.story, next.story, title))
    if (about && hypothesis.type === "being")
        add(
            base.story.clocks.flatMap((clock) =>
                clock.triggers.flatMap((trigger): Draft[] => {
                    const entry = base.entries.get(about)!
                    return trigger.kind === "fact" && clockState(clock, base.story.moves).completedAt === null && cites(trigger.text, entry) ? [{ id: `trigger:${clock.id}:${trigger.id}`, group: "uncertain", title: `O relógio ${quote(clock.title)} pode se mover`, text: `Ele espera por isto: ${trigger.text}`, chain: [title, quote(clock.title)], place: { kind: "clock", id: clock.id }, basis: [{ kind: "clock", id: clock.id }], suggestion: "", targets: [] }] : []
                }),
            ),
        )
    add(others)
    add(throughArcs(after, [...impacts.values()], title))

    const sorted = [...impacts.values()].sort((a, b) => IMPACT_GROUPS.indexOf(a.group) - IMPACT_GROUPS.indexOf(b.group))
    const keys = new Set(found.map((row) => row.key))
    return { title, impacts: sorted.slice(0, L.impacts).map((row) => sealed(base, row)), solved: [...known.values()].flatMap((row) => (keys.has(row.key) ? [] : [row.title])), left: Math.max(0, sorted.length - L.impacts) }
}
/** "daqui a 3 dias, em 4 de Hammer". */
export const futureText = ({ story, calendar }: Pick<CoherenceBase, "story" | "calendar">, hours: number) => `${durationText(hours)} depois: ${storyDate(calendar, elapsed(story.spans) + hours)}`
