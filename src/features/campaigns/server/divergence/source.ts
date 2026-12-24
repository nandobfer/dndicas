import type { ClientSession } from "mongoose"
import { JOURNAL_DETAIL_LABELS } from "../../journal/details"
import { relationKey, relationText } from "../../journal/relations"
import { JOURNAL_STATUS_LABELS } from "../../journal/constants"
import { divergenceDecisions, divergenceReadings, type DivergenceDecisionDoc, type DivergenceReadingDoc } from "../../models/divergences"
import { JournalEntries } from "../../models/journal"
import { JournalMoments, type JournalMomentDoc, type MomentLayer } from "../../models/journal-moments"
import { CampaignPlans, CampaignPlanVersions, type CampaignPlanDoc, type CampaignPlanVersionDoc } from "../../models/plan"
import { plays, type PlayDoc } from "../../models/plays"
import { historyItems } from "../../models/history"
import { items, type ItemDoc } from "../../models/session-analysis"
import { sessionBlocks } from "../../models/session-prep"
import { holderOf, planGraph, type PlanGraph, type Unit } from "../../divergence/graph"
import { pieceOf, situationsOf } from "../../divergence/pieces"
import type { DivergenceInput, FactSource, Night, NightChange, NightOutcome, PlanBase, PlanPiece } from "../../divergence/types"
import { effective } from "../../history/types"
import type { PlanContent } from "../../plan/types"
import { playOf } from "../../play/when"
import { recordingOf, sourceHeads } from "../analysis/source"
import { planReviewOf } from "../analysis/apply-plan"
import { sha256 } from "../materials/job"
import { livedEntries } from "../plan/facts"
import { contentOf } from "../plan/plan"

/**
 * O que a comparação lê (DND-133): partidas em ordem, resultados que o mestre aprovou na revisão, épocas do diário e as versões do plano.
 * Só lê: nada do plano, do diário ou das partidas é gravado a partir daqui.
 */
const stampOf = (...parts: unknown[]) => sha256(JSON.stringify(parts)).slice(0, 16)
/** O que a IA leu para falar de um item: ele, o nome dos lugares onde está e, nos efeitos, o capítulo. Se algo disso muda, o que ela disse não vale mais. */
export function targetStamp({ tree }: PlanGraph, { nodeId, title, text }: Unit, kind: DivergenceReadingDoc["kind"]) {
    const chapter = kind === "effect" ? holderOf(tree, nodeId, "chapter") : undefined
    return stampOf(title, text, tree.ancestorsOf(nodeId).map((node) => node.title), chapter ? [chapter.title, chapter.summary] : null)
}
/** Leituras juntas; dentro de uma transação, uma de cada vez, porque a sessão não aceita leituras simultâneas. */
async function reads<T extends unknown[]>(session: ClientSession | undefined, ...tasks: { [K in keyof T]: () => PromiseLike<T[K]> }): Promise<T> {
    if (!session) return Promise.all(tasks.map((task) => task())) as Promise<T>
    const out: unknown[] = []
    for (const task of tasks) out.push(await task())
    return out as T
}
const NO_SOURCE: FactSource = { playId: null, analysisId: null, itemId: null, entryId: null, recordingId: null, at: null, lineId: null }

type Reviewed = Pick<ItemDoc, "_id" | "session" | "group" | "order" | "machine" | "edit" | "evidence" | "applied" | "linked">
function sourceOf(item: Reviewed, playId: string | null): FactSource {
    const evidence = item.evidence.find((row) => recordingOf(item.session, row)) ?? item.evidence[0]
    // O resumo e a anotação compartilhada levam a hora do fim da sessão: não dizem quando aquilo aconteceu.
    const timed = evidence && evidence.from !== "summary" && evidence.from !== "shared"
    return { playId, analysisId: item.session, itemId: item._id, entryId: item.applied?.entryId ?? null, recordingId: evidence ? recordingOf(item.session, evidence) : null, at: timed ? evidence.at : null, lineId: evidence?.lineId ?? null }
}
function outcomeOf(item: Reviewed, playId: string): NightOutcome {
    const { nodeId, kind, title, text, outcome } = planReviewOf(item)
    return { id: `item:${item._id}`, nodeId, kind, title, text, outcome, source: sourceOf(item, playId), stamp: stampOf(nodeId, title, text, outcome) }
}

/** As pistas entregues no Escudo. Só depois de encerrar: até lá o mestre ainda está marcando. */
const foundClues = ({ _id, status, clues }: PlayDoc, pieces: ReadonlyMap<string, PlanPiece>): NightOutcome[] =>
    status === "open"
        ? []
        : Object.entries(clues).flatMap(([id, { found, at }]): NightOutcome[] => {
              const piece = pieces.get(id)
              return found && piece ? [{ id: `clue:${_id}:${id}`, nodeId: id, kind: null, title: piece.title, text: "", outcome: "happened", source: { ...NO_SOURCE, playId: _id, at }, stamp: "found" }] : []
          })

type Copy = Pick<CampaignPlanVersionDoc, "version" | "content" | "createdAt">
const WITHOUT_TEXT = { "content.nodes.brief.text": 0, "content.nodes.brief.ways": 0, "content.story": 0 }
const completed = ({ content }: Copy) => contentOf({ ...content, nodes: content.nodes.map((node) => ({ ...node, brief: (node.brief ?? []).map((block) => ({ ...block, text: "", ways: [] })) })) })

/** As versões que valeram durante o jogo. Trocar a sessão do plano depois de encerrar guarda outra, que não é a daquela noite. */
const usedDuring = ({ versions, endedAt }: PlayDoc) => versions.filter((row, i) => i === 0 || endedAt === null || row.at < endedAt)

/** As cópias do plano que as partidas usaram e, nas que não guardaram nenhuma, a que mais se aproxima. */
async function usedPlans(campaignId: string, list: readonly PlayDoc[], original: number | null, session?: ClientSession) {
    const heads = await CampaignPlanVersions.find({ campaignId }).select({ version: 1, createdAt: 1 }).sort({ version: 1 }).session(session ?? null).lean<Pick<Copy, "version" | "createdAt">[]>()
    const known = new Set(heads.map((row) => row.version))
    const near = (at: number) => heads.filter((row) => row.createdAt.getTime() <= at).at(-1)?.version
    const choice = new Map(
        list.map((play) => {
            // Registrada depois de jogada: a cópia é do dia do registro, não da noite.
            if (play.origin === "manual" || play.origin === "import") return [play._id, [{ at: play.startedAt, version: near(play.startedAt) ?? original ?? play.versions[0]?.plan ?? null, approximate: true }]]
            return [
                play._id,
                usedDuring(play).map(({ at, plan }) => {
                    if (plan === null || (plan && known.has(plan))) return { at, version: plan, approximate: false }
                    return { at, version: near(at) ?? original ?? null, approximate: true }
                }),
            ]
        }),
    )
    const versions = [...new Set([...[...choice.values()].flatMap((used) => used.flatMap((row) => row.version ?? [])), ...(original === null ? [] : [original])])]
    const rows = versions.length ? await CampaignPlanVersions.find({ campaignId, version: { $in: versions } }).select(WITHOUT_TEXT).session(session ?? null).lean<Copy[]>() : []
    const contents = new Map<number, PlanBase>(rows.map((row) => [row.version, completed(row)]))
    const read = (version: number | null) => (version === null ? null : (contents.get(version) ?? null))
    return {
        original: read(original),
        /** As situações que elas tinham. O texto não vem: serve só para dizer de que se fala. */
        situations: [...contents.values()].flatMap(situationsOf),
        of: (id: string): Pick<Night, "plan" | "approximate" | "earlier"> => {
            const used = choice.get(id)!.map((row) => ({ at: row.at, plan: read(row.version), approximate: row.approximate }))
            const { plan, approximate } = used.at(-1)!
            return { plan, approximate, earlier: used.slice(0, -1).map((row, i) => ({ until: used[i + 1]!.at, plan: row.plan, approximate: row.approximate })) }
        },
    }
}

const LAYER = (root: "now" | "before") => ({ [`${root}.kind`]: 1, [`${root}.draft.status`]: 1, [`${root}.draft.relations`]: 1, [`${root}.draft.details`]: 1 })
type Moment = Pick<JournalMomentDoc, "entryId" | "session" | "startedAt" | "now" | "before">
type Slot = { slot: string; kind: NightChange["kind"]; label: string; value: string }

const detailed = (layer: Pick<MomentLayer, "draft">) => [layer.draft.details?.location, layer.draft.details?.holder, ...(layer.draft.relations ?? []).map((row) => row.entryId)].flatMap((id) => (id ? [id] : []))
function slotsOf({ draft }: Pick<MomentLayer, "draft">, names: ReadonlyMap<string, string>): Slot[] {
    const { status, relations = [], details } = draft
    const name = (id: string | null | undefined) => (id ? (names.get(id) ?? "Ficha removida") : "")
    return [
        { slot: "status", kind: "world", label: "Situação", value: status ? JOURNAL_STATUS_LABELS[status] : "" },
        { slot: "location", kind: "world", label: JOURNAL_DETAIL_LABELS.location, value: name(details?.location) },
        { slot: "holder", kind: "world", label: JOURNAL_DETAIL_LABELS.holder, value: name(details?.holder) },
        { slot: "bond", kind: "relation", label: JOURNAL_DETAIL_LABELS.bond, value: details?.bond ?? "" },
        ...relations.map((row): Slot => ({ slot: `relation-${relationKey(row)}`, kind: "relation", label: `Relação com ${name(row.entryId)}`, value: `${relationText({ type: row.type, label: row.label ?? "" }) || "ligação sem descrição"}${row.until ? " (encerrada)" : ""}` })),
    ]
}

/** O que cada ficha era no começo da sessão e o que ficou sendo. A que nasceu nela não mudou: é nova. */
function changesOf({ entryId, session, now, before }: Moment, names: ReadonlyMap<string, string>, source: FactSource): NightChange[] {
    const entry = names.get(entryId)
    if (!before || !entry) return []
    const was = new Map(slotsOf(before, names).map((row) => [row.slot, row]))
    const is = new Map(slotsOf(now, names).map((row) => [row.slot, row]))
    return [...new Map([...was, ...is]).values()].flatMap(({ slot, kind, label }): NightChange[] => {
        const from = was.get(slot)?.value ?? ""
        const to = is.get(slot)?.value ?? ""
        return from === to ? [] : [{ id: `${entryId}:${slot}:${session}`, slot: `${entryId}:${slot}`, kind, entryId, entry, label, before: from, after: to, source, stamp: stampOf(from, to) }]
    })
}

/** Depois da revisão, o mestre pode excluir a entrada que conta o fato ou desmarcar "Já aconteceu": ele deixa de contar. */
async function stillHappened(campaignId: string, reviewed: readonly Reviewed[], session?: ClientSession): Promise<Reviewed[]> {
    const entryOf = (item: Reviewed) => (item.group === "plan" ? item.applied?.entryId : undefined)
    const ids = [...new Set(reviewed.flatMap((item) => entryOf(item) ?? []))]
    const live = new Set(ids.length ? (await JournalEntries.distinct("_id", { campaignId, deletedAt: null, happened: true, _id: { $in: ids } }).session(session ?? null)).map(String) : [])
    return reviewed.filter((item) => {
        const entryId = entryOf(item)
        return !entryId || live.has(entryId)
    })
}

/** Acontecimentos que o mestre aprovou na reconstrução do histórico (DND-145), pela partida de cada um. O que ele não confirmou não conta. */
async function importedOutcomes(campaignId: string, { nodes }: Pick<PlanContent, "nodes">, told: ReadonlySet<string>, session?: ClientSession): Promise<Map<string, NightOutcome[]>> {
    const rows = await historyItems().find({ campaignId, kind: "event", status: "approved", "applied.uncertain": false, "applied.entry": { $exists: true } }, { session }).sort({ pos: 1, _id: 1 }).toArray()
    if (!rows.length) return new Map()
    const [held, live] = await reads(
        session,
        () => historyItems().find({ campaignId, kind: "session" }, { session, projection: { machine: 1, applied: 1 } }).toArray(),
        () => JournalEntries.distinct("_id", { campaignId, deletedAt: null, happened: true, _id: { $in: rows.map((row) => row.applied!.entry!.id) } }).session(session ?? null),
    )
    const playOf = new Map(held.map((row) => [row._id, row.applied?.play?.id ?? row.machine.play]))
    const alive = new Set(live.map(String))
    const kinds = new Map(nodes.map((node) => [node.id, node.kind]))
    return Map.groupBy(
        // O que a revisão da sessão já conta não vira um segundo fato.
        rows.flatMap((row) => {
            const { title, text, session, node } = effective(row)
            const entryId = row.applied!.entry!.id
            const playId = playOf.get(session ?? "")
            if (!playId || !alive.has(entryId) || told.has(entryId)) return []
            const outcome = node ? ("happened" as const) : ("improvised" as const)
            return [{ playId, fact: { id: `history:${row._id}`, nodeId: node, kind: kinds.get(node ?? "") ?? null, title, text, outcome, source: { ...NO_SOURCE, playId, entryId }, stamp: stampOf(node, title, text, outcome) } }]
        }),
        (row) => row.playId,
    ).entries().reduce((out, [id, list]) => out.set(id, list.map((row) => row.fact)), new Map<string, NightOutcome[]>())
}

const dayOf = (at: number) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short" }).format(at)

export interface DivergenceSource extends DivergenceInput {
    campaignId: string
    plan: { revision: number; originalVersion: number | null }
    /** Leituras da IA que perderam a base: o fato ou o item do plano mudou ou deixou de existir. */
    outdated: number
}

/** Os trechos do plano e os do roteiro que o mestre já tirou. */
async function loadPieces(campaignId: string, content: PlanContent, session?: ClientSession): Promise<{ pieces: PlanPiece[]; removed: PlanPiece[] }> {
    const blocks = await sessionBlocks().find({ campaignId, sessionId: { $ne: null }, "content.kind": { $in: ["clue", "encounter"] } }, { session }).sort({ sessionId: 1, order: 1 }).toArray()
    const written = (removed: boolean) => blocks.flatMap((block) => (block.removed === removed ? (pieceOf({ id: block._id, sceneId: block.sceneId, sessionId: block.sessionId!, content: block.content }) ?? []) : []))
    return { pieces: [...situationsOf(content), ...written(false)], removed: written(true) }
}

/** Com `session`, tudo é da mesma revisão: a da transação de quem vai gravar a partir daqui (DND-134). */
export async function loadDivergenceSource(campaignId: string, session?: ClientSession): Promise<DivergenceSource> {
    const [doc, list, moments, readings, decisions] = await reads(
        session,
        () => CampaignPlans.findOne({ campaignId }).session(session ?? null).lean<CampaignPlanDoc>().exec(),
        () => plays().find({ campaignId }, { session }).sort({ startedAt: 1, _id: 1 }).toArray(),
        () => JournalMoments.find({ campaignId }).select({ entryId: 1, session: 1, startedAt: 1, ...LAYER("now"), ...LAYER("before") }).session(session ?? null).lean<Moment[]>().exec(),
        () => divergenceReadings().find({ campaignId }, { session }).toArray(),
        () => divergenceDecisions().find({ campaignId }, { session }).toArray(),
    )
    const current = contentOf(doc)
    // A análise da partida de antes da DND-132 tem o id dela ou o da gravação.
    const analyses = new Map(list.flatMap((play) => (play.analysisId ? [play.analysisId] : [play._id, ...play.recordings]).map((id) => [id, play] as const)))
    const loose = [...new Set(moments.flatMap((row) => (analyses.has(row.session) ? [] : [row.session])))]
    const ids = [...new Set(moments.flatMap((row) => [row.entryId, ...detailed(row.now), ...(row.before ? detailed(row.before) : [])]))]
    const [{ pieces, removed }, lived, plans, approved, entries, heads] = await reads(
        session,
        () => loadPieces(campaignId, current, session),
        () => livedEntries(campaignId, current, session),
        () => usedPlans(campaignId, list, doc?.originalVersion ?? null, session),
        () => items()
            .find({ campaignId, session: { $in: [...analyses.keys(), ...loose] }, status: "approved", $or: [{ group: "plan" }, { "applied.entryId": { $exists: true } }] }, { session, projection: { session: 1, group: 1, order: 1, machine: 1, edit: 1, evidence: 1, applied: 1, linked: 1 } })
            .sort({ session: 1, order: 1, _id: 1 })
            .toArray() as Promise<Reviewed[]>,
        () => JournalEntries.find({ campaignId, deletedAt: null, _id: { $in: ids } }).select({ "draft.title": 1 }).session(session ?? null).lean<{ _id: unknown; draft: { title: string } }[]>().exec(),
        () => sourceHeads(campaignId, loose, session),
    )
    const reviewed = await stillHappened(campaignId, approved, session)
    const imported = await importedOutcomes(campaignId, current, new Set(reviewed.flatMap((item) => (item.group === "plan" ? (item.applied?.entryId ?? []) : []))), session)
    const names = new Map(entries.map((row) => [String(row._id), row.draft.title]))
    const former = [...plans.situations, ...removed]
    // Uma pista entregue continua entregue, mesmo que depois saia do roteiro.
    const pieceById = new Map([...former, ...pieces].map((piece) => [piece.id, piece]))
    const reviewedOf = Map.groupBy(reviewed, (item) => analyses.get(item.session)?._id ?? item.session)
    const momentsOf = Map.groupBy(moments, (row) => analyses.get(row.session)?._id ?? row.session)
    const told = (id: string, playId: string | null) =>
        (momentsOf.get(id) ?? []).flatMap((row) => {
            const item = (reviewedOf.get(id) ?? []).find((other) => other.group !== "plan" && other.applied?.entryId === row.entryId)
            return changesOf(row, names, item ? sourceOf(item, playId) : { ...NO_SOURCE, playId, analysisId: row.session, entryId: row.entryId })
        })

    const nights = [
        ...list.map((play): Night => {
            // Com gravação, a hora é a dela.
            const when = play.recordings.length ? undefined : play.when
            return {
                id: play._id,
                analysisId: play.analysisId ?? reviewedOf.get(play._id)?.[0]?.session ?? null,
                sessionId: play.sessionId,
                title: play.title || playOf("Sessão", play.startedAt, when, dayOf),
                startedAt: play.startedAt,
                ...(when ? { when } : {}),
                finished: play.closing?.finished === true,
                open: play.status === "open",
                ...plans.of(play._id),
                outcomes: [...(reviewedOf.get(play._id) ?? []).filter((item) => item.group === "plan").map((item) => outcomeOf(item, play._id)), ...(imported.get(play._id) ?? []), ...foundClues(play, pieceById)],
                changes: told(play._id, play._id),
            }
        }),
        // Gravação revisada sem partida: não fala do roteiro, mas muda o mundo.
        ...loose.flatMap((id): Night[] => {
            const head = heads.get(id)
            const changes = head ? told(id, null) : []
            return head && changes.length ? [{ id, analysisId: id, sessionId: null, title: `Sessão de ${dayOf(head.startedAt)}`, startedAt: head.startedAt, finished: false, open: false, plan: null, earlier: [], approximate: false, outcomes: [], changes }] : []
        }),
    ].sort((a, b) => a.startedAt - b.startedAt)

    const stamps = new Map(nights.flatMap((night) => [...night.outcomes, ...night.changes].map((fact) => [fact.id, fact.stamp] as const)))
    const graph = planGraph(current, pieces)
    const valid = readings.filter((row) => {
        const unit = graph.units.get(row.unitId ?? "")
        return stamps.get(row.factId) === row.stamp && unit && targetStamp(graph, unit, row.kind) === row.target
    })
    return {
        campaignId,
        plan: { revision: doc?.revision ?? 0, originalVersion: doc?.originalVersion ?? null },
        current,
        original: plans.original,
        pieces,
        former,
        lived,
        nights,
        readings: {
            matches: valid.flatMap((row) => (row.kind === "match" ? [matchOf(row)] : [])),
            effects: valid.flatMap((row) => (row.kind === "effect" ? [effectOf(row)] : [])),
        },
        decisions: {
            matches: decisions.flatMap((row) => (row.kind === "match" ? [{ factId: row.key, unitId: row.unitId, way: row.way, cleared: row.cleared, stamp: row.stamp, revision: row.revision }] : [])),
            verdicts: decisions.flatMap((row: DivergenceDecisionDoc) => (row.kind === "verdict" ? [{ key: row.key, verdict: row.verdict, stamp: row.stamp, revision: row.revision }] : [])),
        },
        outdated: readings.length - valid.length,
    }
}
const matchOf = ({ factId, unitId, way, confidence, why }: Extract<DivergenceReadingDoc, { kind: "match" }>) => ({ factId, unitId, way, confidence, why })
const effectOf = ({ factId, unitId, contradicts, confidence, why }: Extract<DivergenceReadingDoc, { kind: "effect" }>) => ({ factId, unitId, contradicts, confidence, why })

/** Resumo dos fatos: se não mudou, não há o que ler de novo. */
export const factsHash = ({ nights }: Pick<DivergenceInput, "nights">) =>
    stampOf(nights.flatMap((night) => [...night.outcomes.filter((row) => row.outcome === "happened" || row.outcome === "improvised"), ...night.changes].map((fact) => [fact.id, fact.stamp])))
/** O que do plano a IA leu: editar só ele oferece uma nova leitura, sem fazê-la sozinho. */
export const planHash = ({ current, pieces }: Pick<DivergenceInput, "current" | "pieces">) => stampOf(current.nodes.map((node) => [node.id, node.parentId, node.title, node.summary]), pieces.map((piece) => [piece.id, piece.title, piece.text]))
