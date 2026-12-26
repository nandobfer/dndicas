import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { encounters } from "../../models/encounters"
import { reconcileApplications, reconcileShelf, type ReconcileShelfDoc } from "../../models/reconcile"
import { linksPlace } from "../../plan/commands"
import type { PlanCommand } from "../../plan/schema"
import { planTree } from "../../plan/tree"
import type { PlanContent, PlanNode } from "../../plan/types"
import { cutLinks } from "../../reconcile/archive"
import type { PrepBlock } from "../../session-prep/types"
import { requestDistribution } from "../cast/distribution/request"
import { planDocOf } from "../chapters/round"
import type { JournalViewer } from "../journal/visibility"
import { contentOf, editPlanIn, planConflict, planEdited } from "../plan/plan"
import { aliveResources } from "../plan/references"
import { storePrepBlocks } from "../session-prep/blocks"
import { openScript, type Editing } from "../session-prep/edit"
import { notifyPreps } from "../session-prep/realtime"
import { existingEntries } from "../session-prep/versions"
import { reconcileConflict } from "./queue"
import { notifyReconcile } from "./realtime"

/** Gravação dos ajustes (DND-134): plano e roteiros de várias sessões na mesma transação, com uma cópia de cada um antes. */

export interface Written {
    planVersion: number | null
    planRevision: number | null
    commands: PlanCommand[]
    sessions: { sessionId: string; version: number | null }[]
}
export class Writer {
    private readonly scripts = new Map<string, { editing: Editing; blocks: PrepBlock[] }>()
    constructor(
        readonly viewer: JournalViewer,
        readonly session: ClientSession,
        readonly operation: string,
        /** `reconcile`: cópia que não sai na limpeza das automáticas. */
        private readonly copy: "auto" | "reconcile",
    ) {}

    /** O roteiro de uma sessão, com o que já mudou nesta gravação. A cópia de antes é guardada na primeira vez. */
    async script(sessionId: string) {
        const known = this.scripts.get(sessionId)
        if (known) return known
        const editing = await openScript(this.viewer, this.session, sessionId, { keep: true, kind: this.copy })
        const script = { editing, blocks: editing.blocks }
        this.scripts.set(sessionId, script)
        return script
    }
    async swap(sessionId: string, blockId: string, change: (block: PrepBlock, editing: Editing) => PrepBlock | Promise<PrepBlock>) {
        const script = await this.script(sessionId)
        const block = script.blocks.find((row) => row.id === blockId)
        if (!block) throw reconcileConflict()
        const next = await change(block, script.editing)
        script.blocks = script.blocks.map((row) => (row.id === blockId ? next : row))
        return next
    }

    /** Grava os roteiros e, depois, o plano: uma revisão só, seja qual for o número de itens. */
    async save(commands: PlanCommand[]): Promise<Written> {
        const { campaignId } = this.viewer
        const sessions: Written["sessions"] = []
        for (const [sessionId, { editing, blocks }] of this.scripts) {
            await storePrepBlocks(campaignId, editing.blocks, blocks, this.session)
            sessions.push({ sessionId, version: editing.version })
        }
        if (!commands.length) return { planVersion: null, planRevision: null, commands, sessions }
        const doc = await planDocOf(campaignId, this.session)
        if (!doc) throw planConflict()
        const planRevision = await editPlanIn(this.viewer, doc, commands, this.operation, this.session, this.copy)
        const after = await planDocOf(campaignId, this.session)
        return { planVersion: after!.lastVersion, planRevision, commands, sessions }
    }
}

/** O que os itens guardados citam e ainda existe na campanha. */
export async function aliveFor(campaignId: string, nodes: readonly PlanNode[], session: ClientSession) {
    const entries = [...new Set(nodes.flatMap((node) => [...node.involved, ...(node.milestone ? [...node.milestone.conditions, ...node.milestone.choices, ...node.milestone.consequences].flatMap((row) => row.entryIds) : [])]))]
    return {
        entries: await existingEntries(campaignId, entries, session),
        resources: await aliveResources(campaignId, { scenes: nodes.flatMap((node) => node.sceneId ?? []), images: nodes.flatMap((node) => node.imageId ?? []) }, session),
    }
}

const encounterPlans = async (campaignId: string, blocks: readonly PrepBlock[], session: ClientSession): Promise<ReconcileShelfDoc["encounters"]> => {
    const ids = blocks.flatMap((block) => (block.content.kind === "encounter" ? [block.id] : []))
    const rows = ids.length ? await encounters().find({ campaignId, _id: { $in: ids } }, { session }).toArray() : []
    return rows.map(({ _id, target, terrain, initiative, sceneId, mapKey, units, party, areas, waves, alternatives }) => ({ blockId: _id, target, terrain, initiative, sceneId, mapKey, units, party, areas, waves, ...(alternatives ? { alternatives } : {}) }))
}
/** Guarda inteiro o que sai da preparação: a cena com o que está nela, ou um encontro. */
export async function shelve(viewer: JournalViewer, content: PlanContent, blocks: readonly PrepBlock[], id: string, application: string, session: ClientSession, /** As cenas que saem nesta aplicação. */ leaving: readonly string[] = [id]) {
    const tree = planTree(content)
    const node = tree.byId.get(id)
    const nodes = node ? tree.subtreeOf(id) : []
    const kept = node ? blocks.filter((block) => block.sceneId === id) : blocks.filter((block) => block.id === id)
    const at = tree.byId.get(node?.parentId ?? kept[0]?.sceneId ?? kept[0]?.sessionId ?? "")
    const { campaignId } = viewer
    await reconcileShelf().replaceOne(
        { _id: id },
        {
            campaignId, application, kind: node ? "scene" : "encounter", title: node?.title ?? kept[0]!.content.title, place: at?.title ?? "", nodes: [...nodes], blocks: [...kept],
            encounters: await encounterPlans(campaignId, kept, session), links: cutLinks(content, new Set(nodes.map((row) => row.id)), new Set(leaving.flatMap((other) => tree.subtreeOf(other).map((row) => row.id)))), at: Date.now(),
        },
        { upsert: true, session },
    )
}
export { encounterPlans }

/** A operação já foi atendida nesta campanha: repetir não grava nada. */
export const isDone = async (campaignId: string, operation: string, session?: ClientSession) => Boolean(await reconcileApplications().findOne({ _id: operation, campaignId }, { session, projection: { _id: 1 } }))

/** Dois pedidos iguais ao mesmo tempo: o segundo encontra o primeiro pronto. */
export async function once<T>(campaignId: string, operation: string, run: Promise<T>): Promise<T | null> {
    try {
        return await run
    } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error
        if (await isDone(campaignId, operation)) return null
        throw reconcileConflict()
    }
}

/** Mapa ou imagem que passou a valer para uma cena nova: a preparação do lugar precisa saber de onde veio. */
export async function markPlaces(campaignId: string, before: PlanContent, commands: readonly PlanCommand[], session: ClientSession) {
    if (linksPlace(commands)) await (await import("../scene-prep/ground")).markLinked(campaignId, before, contentOf(await planDocOf(campaignId, session)), session)
}

/** Depois do commit: só quem precisa saber é avisado, e o elenco das sessões mexidas é redistribuído. */
export async function wrote(viewer: JournalViewer, { commands, planRevision, sessions }: Written) {
    const { campaignId, ownerId } = viewer
    if (planRevision !== null) await planEdited(viewer, commands, planRevision)
    if (sessions.length) await notifyPreps(campaignId, ownerId)
    for (const { sessionId } of sessions) await requestDistribution(campaignId, ownerId, sessionId)
    await notifyReconcile(campaignId, ownerId, true)
}
export const missingItem = (message = "Isto não está mais disponível. Confira como está agora.") => new DomainError(404, message, "NOT_FOUND")
export const newId = () => randomUUID()
