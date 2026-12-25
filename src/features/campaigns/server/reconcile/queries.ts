import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { reconcileApplications, reconcileRuns, type ReconcileRunDoc } from "../../models/reconcile"
import { planTree } from "../../plan/tree"
import { hasHappened } from "../../plan/view"
import { archiveEffects } from "../../reconcile/archive"
import { RECONCILE_LIMITS as L } from "../../reconcile/constants"
import type { ReconcileApplicationDto, ReconcileDto, ReconcileItemDto, ReconcilePlaceDto, ReconcileTargetDto, ResourceKind, ReusableDto } from "../../reconcile/dto"
import { fieldLabels, fieldOf, linkRefs, subjectLabel, textsIn } from "../../reconcile/patch"
import { linksBetween } from "../../reconcile/related"
import { defaultPlaces } from "../../reconcile/scope"
import type { PrepBlock } from "../../session-prep/types"
import type { Master } from "../materials/access"
import { citedIn } from "../session-prep/queries"
import { measuring, observeCycle } from "../preparation-telemetry"
import { costSum, paidRows } from "../structure/costs"
import { isMine, nextOf, type View } from "./board"
import { within } from "./queue"
import { ignoredIn } from "./reuse"
import { loadReconcileSource, type ReconcileSource } from "./source"
import { shelfOf, undoDto } from "./undo"

/** O que a tela de ajustes mostra (DND-134). Refeito a cada leitura; nada é gravado. */

const resourcesOf = (node: { sceneId: string | null; imageId: string | null } | null | undefined, blocks: readonly Pick<PrepBlock, "content">[]): ResourceKind[] => [
    ...(node?.sceneId ? ["map" as const] : []),
    ...(node?.imageId ? ["image" as const] : []),
    ...(blocks.some((block) => block.content.kind === "npc" || (block.content.kind === "encounter" && block.content.participants.length)) ? ["cast" as const] : []),
    ...(blocks.some((block) => block.content.kind === "encounter") ? ["encounter" as const] : []),
]

function itemDto(view: View, state: ReconcileSource): ReconcileItemDto | null {
    const { item } = view
    if (!item) return null
    return {
        state: item.state, action: item.action, base: item.base, fields: nextOf(item), edited: Boolean(item.edit), reason: item.reason, evidence: item.evidence, clashes: view.clashes, outdated: view.outdated, reopened: view.reopened, turn: item.earlier.length + 1,
        effects: item.action === "archive" && view.target.kind === "node" ? archiveEffects(state.board.content, view.target.id, state.board.blocks) : [],
    }
}

function targetDto(view: View, state: ReconcileSource, links: ReadonlyMap<string, ReadonlySet<string>>): ReconcileTargetDto {
    const { target } = view
    const { subject, scene } = target
    const own = state.board.blocks.filter((block) => !block.removed && (block.id === target.id || (target.kind === "node" && scene?.id === target.id && block.sceneId === target.id)))
    return {
        id: target.id, stamp: view.stamp, kind: target.kind, label: subjectLabel(subject), title: target.title, nodeId: target.nodeId, placeId: target.placeId, scene: scene?.title ?? null, sceneId: scene?.id ?? null, hold: target.hold, mine: isMine(view, state.targets),
        causes: view.pending, links: [...(links.get(target.id) ?? [])], resources: resourcesOf(scene, own), labels: fieldLabels(subject), now: view.now, item: itemDto(view, state),
    }
}

function placesOf(state: ReconcileSource): ReconcilePlaceDto[] {
    const { content, lived } = state.board
    const tree = planTree(content)
    const used = new Set([...state.targets.values()].map((target) => target.placeId))
    return tree.sequence.flatMap((node): ReconcilePlaceDto[] => {
        if (!used.has(node.id) || (node.kind !== "session" && node.kind !== "chapter")) return []
        const views = [...state.views.values()].filter((view) => view.target.placeId === node.id)
        return [{
            id: node.id, kind: node.kind, title: node.title, chapter: node.kind === "session" ? (tree.byId.get(node.parentId ?? "")?.title ?? "") : "",
            pending: views.filter((view) => view.pending.length && !view.target.hold).length,
            open: node.kind === "session" && state.sessions.has(node.id) && !hasHappened(node, lived),
            scenes: tree.childrenOf(node.id).flatMap((scene) => {
                const hold = state.targets.get(scene.id)?.hold
                return node.kind === "session" && scene.kind === "scene" && state.targets.has(scene.id) && hold !== "played" && hold !== "live" ? [{ id: scene.id, title: scene.title }] : []
            }),
        }]
    })
}

function reusableOf(state: ReconcileSource, shelf: Awaited<ReturnType<typeof shelfOf>>): ReusableDto[] {
    const { board } = state
    const tree = planTree(board.content)
    const fromShelf = [...shelf.values()].sort((a, b) => b.at - a.at).slice(0, L.shelf).map((row): ReusableDto => ({ from: "shelf", id: row._id, kind: row.kind, title: row.title, place: row.place, why: "archived", resources: resourcesOf(row.nodes[0], row.blocks) }))
    const fromPlan = [...board.table.skipped, ...board.table.postponed].flatMap((sceneId): ReusableDto[] => {
        const scene = tree.byId.get(sceneId)
        if (!scene) return []
        const why = board.table.skipped.has(sceneId) ? "skipped" : "postponed"
        return [sceneId, ...board.blocks.flatMap((block) => (block.sceneId === sceneId ? [block.id] : []))].flatMap((id) => {
            const found = ignoredIn(board, id)
            return found ? [{ from: "plan" as const, id, kind: found.kind, title: found.title, place: found.kind === "scene" ? (tree.byId.get(scene.parentId ?? "")?.title ?? "") : scene.title, why, resources: resourcesOf(found.nodes[0], found.blocks) } satisfies ReusableDto] : []
        })
    })
    return [...fromShelf, ...fromPlan]
}

/**
 * Encerra o ciclo dos ajustes quando nada mais espera nos lugares pedidos (decisão D3 do dono, DND-147). O fixado e o já jogado não o
 * seguram. O tempo vai até a decisão ou aplicação que zerou; por outro caminho, não se sabe quando foi, e ele fecha sem tempo.
 * `cycle` foi lido antes de `views`: o que o mestre fez no meio muda o ciclo, e quem ler depois encerra. Só uma leitura consegue fechar.
 */
async function closeCycle(campaignId: string, cycle: ReconcileRunDoc["cycle"], views: readonly View[]) {
    if (!cycle) return
    const places = new Set(cycle.places)
    const open = views.some((view) => view.pending.length > 0 && !view.target.hold && within(places, view))
    if (open && !cycle.acted) return
    const saved = await reconcileRuns().updateOne({ _id: campaignId, cycle }, { $unset: open ? { "cycle.acted": 1 } : { cycle: 1 } }).catch(() => null)
    if (!open && saved?.modifiedCount && cycle.acted) observeCycle(cycle.from, cycle.acted)
}

export async function readReconcile(master: Master): Promise<ReconcileDto> {
    const { campaignId } = master
    const cycle = measuring() ? (await reconcileRuns().findOne({ _id: campaignId }, { projection: { cycle: 1 } }))?.cycle : undefined
    const state = await loadReconcileSource(campaignId)
    const [run, available, paid, applied, shelf] = await Promise.all([
        reconcileRuns().findOne({ _id: campaignId }),
        loadCampaignStructurer().then(({ settings }) => structurerAvailability(settings)).then((row) => row.available, () => false),
        paidRows("campaign-reconcile", campaignId),
        reconcileApplications().find({ campaignId }).sort({ at: -1, _id: 1 }).limit(L.history).toArray(),
        shelfOf(campaignId),
    ])
    const links = linksBetween(state.source, state.targets)
    const views = [...state.views.values()]
    await closeCycle(campaignId, cycle, views)
    const shown = views.filter((view) => view.guard?.protected ? view.target.hold === "protected" : view.pending.length > 0 && view.target.hold !== "played")
    const marks = new Set(shown.flatMap((view) => view.pending.map((cause) => cause.mark)))
    const targets = shown.map((view) => targetDto(view, state, links))
    const applications = applied.map((doc): ReconcileApplicationDto => ({
        id: doc._id, kind: doc.kind, at: doc.at, planVersion: doc.planVersion, sessionVersions: doc.sessionVersions, undone: doc.undone && { at: doc.undone.at, left: doc.undone.left.length },
        changes: doc.changes.map((change) => {
            const target = state.targets.get(change.targetId)
            return { id: change.targetId, type: change.type, title: change.title, label: change.label, placeId: change.placeId, labels: target ? fieldLabels(target.subject) : {}, before: change.type === "text" ? change.before : {}, after: change.type === "text" ? change.after : {} }
        }),
        marks: doc.changes.map((change) => ({ id: change.targetId, marks: change.marks })),
        undo: undoDto(doc, state, shelf),
    }))
    const read = [...targets.flatMap(({ now, item }) => [now, ...(item ? [item.base, item.fields] : [])]), ...applications.flatMap(({ changes, undo }) => [...changes.flatMap(({ before, after }) => [before, after]), ...(undo?.edited ?? []).map((row) => ({ [fieldOf(row.id)]: row.now }))])]
    const { entries, images, catalogImages, catalog } = await citedIn(master, read.flatMap((fields) => Object.values(textsIn(fields))), read.flatMap(linkRefs))
    const sessions = new Set(targets.map((target) => target.placeId))
    return {
        campaignId,
        canEdit: master.status === "active",
        places: placesOf(state),
        scope: defaultPlaces(state.board, state.targets, state.affects.causes),
        causes: [...state.affects.info.values()].filter((row) => marks.has(row.mark)),
        targets,
        kept: views.flatMap((view) => (view.kept.length && !view.pending.length && !view.target.hold ? [{ id: view.target.id, stamp: view.stamp, label: subjectLabel(view.target.subject), title: view.target.title, placeId: view.target.placeId }] : [])),
        context: state.affects.context,
        applications,
        reusable: reusableOf(state, shelf),
        cited: { entries, images, catalogImages, catalog, scenes: state.board.content.nodes.flatMap((node) => (node.kind === "scene" && sessions.has(node.parentId ?? "") ? [{ id: node.id, title: node.title, placeId: node.parentId! }] : [])) },
        run: {
            state: run?.state ?? "idle",
            revision: run?.revision ?? 0,
            failure: run?.state === "failed" ? (run.failure ?? "internal") : null,
            progress: run?.state === "running" ? run.progress : null,
            left: run?.state === "ready" ? run.left : 0,
            finishedAt: run?.finishedAt ?? null,
            available,
            cost: costSum(paid),
            round: costSum(paid.filter((row) => row._id.round === String(run?.round ?? 0))),
        },
    }
}
