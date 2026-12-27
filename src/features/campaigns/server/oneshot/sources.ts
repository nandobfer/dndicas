import { CHAPTER_FAILURES } from "../../chapters/constants"
import { chapterPreps, type ChapterPrepDoc } from "../../models/chapters"
import { materials, versions } from "../../models/materials"
import { oneShotRuns, type OneShotRunDoc } from "../../models/oneshot"
import type { ReadyRunDoc } from "../../models/ready"
import { sessionPreps } from "../../models/session-prep"
import { structures, type StructureDoc } from "../../models/structure"
import { oneShotStages, type OneShotSources, type WorkState } from "../../oneshot/rules"
import { planTree } from "../../plan/tree"
import type { PlanContent } from "../../plan/types"
import { hasHappened } from "../../plan/view"
import type { ReadyLevel, StepResult } from "../../ready/constants"
import { stepResults } from "../../ready/rules"
import { PREP_FAILURES } from "../../session-prep/constants"
import { isSheet, STRUCTURE_FAILURES } from "../../structure/constants"
import { planDocOf } from "../chapters/round"
import { chapterState } from "../chapters/state"
import type { Master } from "../materials/access"
import { LISTED } from "../materials/queries"
import { livedEntries } from "../plan/facts"
import { contentOf } from "../plan/plan"
import { selectSteps } from "../ready/plan"
import { loadReady, rememberReady } from "../ready/sources"
import { scriptedSessions } from "../session-prep/blocks"
import { loadItems } from "../structure/items"

/** O que outra rodada pediria nesta sessão, mais os mapas à espera do mestre. Vazio: o que falta é da Conferência. */
async function resumeOf(master: Master, sessionId: string, state: Awaited<ReturnType<typeof loadReady>>, level: ReadyLevel) {
    const { cast, documents, places, waiting } = await selectSteps(master, sessionId, state, { level, scenes: null, coordinated: true })
    const all = [...cast, ...documents, ...places, ...waiting]
    const steps = all.filter((step) => step.state !== "skipped")
    return { resume: steps.map((step) => step.key), todo: steps.some((step) => step.state === "pending"), left: stepResults({ steps: all, level }) }
}

/** O que uma preparação pedida pela one-shot deixou, mesmo que outra já tenha tomado o lugar dela. */
export const leftBy = (doc: ReadyRunDoc | null | undefined, operation: string): Record<string, StepResult> | null => (doc?.operation === operation ? stepResults(doc) : doc?.past?.operation === operation ? doc.past.results : null)

/** O que falhou na preparação de uma sessão e outra rodada ainda pediria. O que pode ter sido cobrado fica de fora: é do mestre. */
export const retryable = ({ resume }: Pick<OneShotSources["sessions"][number], "resume">, doc: Pick<ReadyRunDoc, "steps"> | undefined) => (doc?.steps ?? []).filter((step) => step.state === "failed" && resume.includes(step.key))

/** Lê tudo o que diz em que ponto a one-shot está (DND-174). Só grava de que roteiro cada recurso pronto saiu, como a Conferência. */

const work = <F extends string>(doc: { state: WorkState["state"]; revision: number; failure?: F; by?: string | null } | null | undefined, reasons: Record<F, string>): WorkState | null =>
    doc ? { state: doc.state, revision: doc.revision, failure: doc.state === "failed" && doc.failure ? reasons[doc.failure] : null, by: doc.by ?? null } : null

async function chapterChanges(doc: ChapterPrepDoc | undefined, content: PlanContent) {
    return doc?.state === "ready" && doc.appliedAt ? (await chapterState(doc, content)).preview.changes.length : 0
}

/** `level`: o que o mestre está escolhendo agora. Sem ele, o da rodada. Na aventura da biblioteca (DND-182) nada é gravado nem procurado para outra rodada. */
export async function loadOneShot(master: Master, level?: ReadyLevel) {
    const { campaignId } = master
    const playable = master.kind !== "adventure"
    const [run, plan, structure, items, preps, scripts, library, files] = await Promise.all([
        oneShotRuns().findOne({ _id: campaignId }),
        planDocOf(campaignId),
        structures().findOne({ _id: campaignId }),
        loadItems(campaignId),
        chapterPreps().find({ campaignId }).toArray(),
        sessionPreps().find({ campaignId }, { projection: { context: 0 } }).toArray(),
        materials().find({ campaignId, movedTo: { $exists: false } }, { projection: { title: 1, current: 1 } }).sort({ createdAt: 1 }).toArray(),
        versions().find({ campaignId, material: { $exists: true }, ...LISTED }, { projection: { material: 1, version: 1, state: 1 } }).toArray(),
    ])
    const content = contentOf(plan)
    const tree = planTree(content)
    const lived = await livedEntries(campaignId, content)
    const chapters = content.nodes.filter((node) => node.kind === "chapter").sort((a, b) => tree.positionOf(a.id) - tree.positionOf(b.id))
    const sessions = chapters.flatMap((chapter) => tree.childrenOf(chapter.id).flatMap((node) => (node.kind === "session" ? [{ node, chapter }] : [])))
    const written = await scriptedSessions(campaignId, content, sessions.map(({ node }) => node.id))
    const prepOf = new Map(preps.map((doc) => [doc._id, doc]))
    const scriptOf = new Map(scripts.map((doc) => [doc._id, doc]))
    const stateOf = new Map(files.map((doc) => [`${doc.material}:${doc.version}`, doc.state]))
    const waiting = items.filter((item) => item.status === "pending")

    const readyOf = new Map<string, ReadyRunDoc>()
    const sources: OneShotSources = {
        materials: library.flatMap((doc) => {
            const state = stateOf.get(`${doc._id}:${doc.current}`)
            return state ? [{ id: doc._id, title: doc.title, state }] : []
        }),
        story: { run: work(structure, STRUCTURE_FAILURES), pending: waiting.length, doubts: waiting.filter((item) => isSheet(item.kind) && item.target === null).length, reviewed: Boolean(structure?.reviewedAt) },
        chaptersInPlan: chapters.length,
        chapters: await Promise.all(
            chapters
                .filter((node) => !hasHappened(node, lived))
                .map(async ({ id, title }) => {
                    const doc = prepOf.get(id)
                    const count = sessions.filter((row) => row.chapter.id === id).length
                    return { id, title, sessions: count, run: work(doc, CHAPTER_FAILURES), applied: Boolean(doc?.appliedAt) && count > 0, changes: await chapterChanges(doc, content) }
                }),
        ),
        sessions: await Promise.all(
            sessions.map(async ({ node, chapter }) => {
                const past = hasHappened(node, lived)
                const has = written.has(node.id)
                const ready = has && !past ? await loadReady(master, node.id, playable) : null
                if (ready && playable) await rememberReady(master, node.id, ready)
                if (ready?.run) readyOf.set(node.id, ready.run)
                return { id: node.id, title: node.title, chapterId: chapter.id, chapter: chapter.title, lived: past, blocks: has ? 1 : 0, run: work(scriptOf.get(node.id), PREP_FAILURES), items: ready?.items.filter((item) => !item.out) ?? [], ready: ready?.run ? { state: ready.run.state } : null, ...(ready && playable ? await resumeOf(master, node.id, ready, level ?? run?.level ?? DEFAULT_LEVEL) : { resume: [], todo: false, left: {} }) }
            }),
        ),
    }
    return { run, sources, structure, content, pacing: plan?.pacing ?? null, ready: readyOf }
}
export type OneShotLoaded = Awaited<ReturnType<typeof loadOneShot>>

/** Os materiais de que a história parte: os da rodada ou, sem ela, os que a proposta usou. */
export const readingOf = (run: Pick<OneShotRunDoc, "story" | "unread"> | null, structure: Pick<StructureDoc, "config"> | null) => ({
    materials: run?.story?.materials ?? structure?.config.materials.map((row) => row.materialId) ?? null,
    unread: run?.unread ?? false,
})
export const DEFAULT_LEVEL = "reuse"
export const stagesOf = ({ run, sources, structure }: Pick<OneShotLoaded, "run" | "sources" | "structure">) => oneShotStages(sources, { level: run?.level ?? DEFAULT_LEVEL, ...readingOf(run, structure) })
/** Sem proposta nem capítulo, a história ainda precisa de uma ideia ou de um material. */
export const needsStory = ({ sources, structure }: Pick<OneShotLoaded, "sources" | "structure">) => !structure && !sources.chaptersInPlan
