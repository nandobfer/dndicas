import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { sessionPreps, sessionVersions, type SessionPrepDoc, type SessionVersionDoc } from "../../models/session-prep"
import { applyPlan, PlanError } from "../../plan/commands"
import { planTree } from "../../plan/tree"
import type { PlanContent, PlanNode } from "../../plan/types"
import { PREP_LIMITS as L, type PrepVersionKind } from "../../session-prep/constants"
import type { PrepBlock } from "../../session-prep/types"
import type { Route } from "../../session-routes/types"
import { holdPlan } from "../cast/distribution/hold"
import { requestDistribution } from "../cast/distribution/request"
import { ownerTransaction } from "../journal/entries"
import { pacingOf } from "../defaults"
import type { Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { setHouseRules } from "../plan/house-rules"
import { contentOf, planConflict, storePlan } from "../plan/plan"
import { notifyPlan } from "../plan/realtime"
import { aliveResources } from "../plan/references"
import { snapshot } from "../plan/versions"
import { planDocOf } from "../chapters/round"
import { blockMissing, isPlayed, livedSession, playedScene, prepRunning, requireSession, sessionMissing } from "./access"
import { blocksElsewhere, loadPrepBlocks, scenesOf, storePrepBlocks } from "./blocks"
import { auditPrep, notifyPreps } from "./realtime"
import { hasHappened, type LivedEntries } from "../../plan/view"
import { livedEntries } from "../plan/facts"

/** Versões do roteiro (DND-130): as que o mestre salva com nome e as cópias automáticas, com as cenas como estavam. */

export const versionMissing = () => new DomainError(404, "Versão não encontrada.", "NOT_FOUND")

/** O mestre pode escrever o roteiro à mão, sem nunca chamar a IA. */
export async function ensurePrep(campaignId: string, ownerId: string, sessionId: string, session: ClientSession): Promise<SessionPrepDoc> {
    const known = await sessionPreps().findOne({ _id: sessionId, campaignId }, { session })
    if (known) return known
    const now = Date.now()
    const { pacing } = await pacingOf(campaignId, (await planDocOf(campaignId, session))?.pacing)
    const doc: SessionPrepDoc = {
        _id: sessionId, campaignId, instance: instance(), ownerId, config: { minutes: pacing?.minutes ?? null, pace: pacing?.pace ?? "normal", freedom: "balanced", scopes: [], guidance: "", manual: true },
        state: "ready", revision: 1, generation: 1, round: 0, batch: randomUUID(), waits: [], alone: [], context: null, wrote: [], progress: { stage: "scope", done: 0, total: 1 },
        gaps: [], trimmed: 0, attempts: 0, next: now, startedAt: now, updatedAt: now, lastVersion: 0,
    }
    await sessionPreps().insertOne(doc, { session })
    return doc
}

interface Script {
    /** As do plano, ou as que uma partida já tinha copiado (DND-178). */
    scenes: readonly (PlanNode | SessionVersionDoc["scenes"][number])[]
    blocks: readonly PrepBlock[]
    route?: Route
}
/** Guarda o roteiro de agora. Vazio, não há o que guardar. */
export async function snapshotPrep(campaignId: string, sessionId: string, kind: PrepVersionKind, { scenes, blocks, route }: Script, session: ClientSession, name = ""): Promise<number | null> {
    if (!scenes.length && !blocks.some((block) => !block.removed)) return null
    const prep = await sessionPreps().findOneAndUpdate({ _id: sessionId, campaignId }, { $inc: { lastVersion: 1 }, $set: { savedAt: Date.now() } }, { session, returnDocument: "after", projection: { lastVersion: 1 } })
    if (!prep) throw sessionMissing()
    const version = prep.lastVersion
    await sessionVersions().insertOne({ _id: randomUUID(), campaignId, sessionId, version, kind, name, scenes: scenes.map(({ id, title, summary, involved, sceneId, imageId }) => ({ id, title, summary, involved, sceneId, imageId })), blocks: [...blocks], ...(route ? { route } : {}), createdAt: Date.now() }, { session })
    if (kind === "auto" || kind === "restore") {
        // A versão usada numa partida é o que o mestre leu naquela noite, e a de antes dos ajustes (DND-134) é a volta deles: nunca saem sozinhas.
        const old = await sessionVersions().find({ campaignId, sessionId, kind: { $in: ["auto", "restore"] } }, { session, projection: { _id: 1 } }).sort({ version: -1 }).skip(L.autoVersions).toArray()
        if (old.length) await sessionVersions().deleteMany({ _id: { $in: old.map((row) => row._id) } }, { session })
    }
    return version
}

/** Antes de o mestre mudar algo: guarda o que a IA entregou e, depois de um tempo parado, o que ele tinha deixado. */
export async function beforeEdit(prep: SessionPrepDoc, script: Script, session: ClientSession, force = false, kind: "auto" | "reconcile" = "auto"): Promise<number | null> {
    // Quem confere o roteiro disputa o preparo (`holdDestinations`), e um que acabou de nascer não disputa: a primeira edição grava o plano.
    if (!prep.editedAt) await holdPlan(prep.campaignId, session)
    const first = !prep.editedAt || (prep.finishedAt ?? 0) > prep.editedAt
    const version = force || first || Date.now() - prep.editedAt! > L.idleMs ? await snapshotPrep(prep.campaignId, prep._id, kind, script, session) : null
    await sessionPreps().updateOne({ _id: prep._id, campaignId: prep.campaignId }, { $set: { editedAt: Date.now() } }, { session })
    return version
}

export async function readScript(campaignId: string, sessionId: string, content: PlanContent, session?: ClientSession) {
    const scenes = scenesOf(content, sessionId)
    return { scenes, blocks: await loadPrepBlocks(campaignId, sessionId, scenes.map((scene) => scene.id), session) }
}

export async function savePrepVersion(master: Master, sessionId: string, name: string) {
    const { viewer, version } = await ownerTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const content = contentOf(await planDocOf(viewer.campaignId, session))
        requireSession(content, sessionId)
        await ensurePrep(viewer.campaignId, viewer.ownerId, sessionId, session)
        if ((await sessionVersions().countDocuments({ campaignId: viewer.campaignId, sessionId, kind: "manual" }, { session })) >= L.manualVersions) throw new DomainError(400, `Cada sessão guarda até ${L.manualVersions} versões com nome.`, "PREP_LIMIT")
        const version = await snapshotPrep(viewer.campaignId, sessionId, "manual", await readScript(viewer.campaignId, sessionId, content, session), session, name)
        if (version === null) throw new DomainError(400, "O roteiro ainda está vazio.", "PREP_EMPTY")
        return { viewer, version }
    })
    await auditPrep(master.userId, sessionId, { action: "salvar-versao", version })
    await notifyPreps(viewer.campaignId, viewer.ownerId)
}

export const listPrepVersions = (campaignId: string, sessionId: string) => sessionVersions().find({ campaignId, sessionId }, { projection: { version: 1, kind: 1, name: 1, createdAt: 1, "scenes.id": 1, "blocks.id": 1, "blocks.removed": 1 } }).sort({ version: -1 }).toArray()

export async function loadPrepVersion(campaignId: string, sessionId: string, version: number, session?: ClientSession): Promise<SessionVersionDoc> {
    const doc = await sessionVersions().findOne({ campaignId, sessionId, version }, { session })
    if (!doc) throw versionMissing()
    return doc
}

/** Os recursos que a versão tinha. O que saiu da campanha, ou que a cópia não guardou, não mexe no que a cena tem agora. */
const linksOf = (scene: SessionVersionDoc["scenes"][number], alive: ReadonlySet<string>) =>
    Object.fromEntries((["sceneId", "imageId"] as const).flatMap((key) => (scene[key] === null || (scene[key] && alive.has(scene[key])) ? [[key, scene[key]]] : []))) as { sceneId?: string | null; imageId?: string | null }

/** As cenas como na versão. A que foi para outra sessão fica lá, e a que já foi jogada não muda. */
function restoredScenes(before: PlanContent, sessionId: string, saved: SessionVersionDoc["scenes"], alive: ReadonlySet<string>, lived: LivedEntries): { plan: PlanContent; scenes: Set<string> } {
    let plan = before
    const scenes = new Set<string>()
    const wanted = new Set(saved.map((scene) => scene.id))
    for (const node of scenesOf(before, sessionId)) {
        if (isPlayed(before, node.id, lived)) continue
        if (!wanted.has(node.id)) plan = applyPlan(plan, [{ type: "remove", id: node.id }])
    }
    let previous: string | null = null
    for (const scene of saved) {
        const { id, title, summary, involved } = scene
        const links = linksOf(scene, alive)
        const node = plan.nodes.find((row) => row.id === id)
        if (node && node.parentId !== sessionId) continue
        const siblings = planTree(plan).childrenOf(sessionId).filter((row) => row.id !== id)
        const index = previous ? siblings.findIndex((row) => row.id === previous) + 1 : Math.max(0, siblings.findIndex((row) => row.kind === "scene"))
        previous = id
        if (node && isPlayed(before, id, lived)) continue
        scenes.add(id)
        if (node) plan = applyPlan(plan, [{ type: "move", id, parentId: sessionId, index }, { type: "update", id, changes: { title, summary, involved, ...links } }])
        else plan = applyPlan(plan, [{ type: "add", id, kind: "scene", parentId: sessionId, index, changes: { title, summary, involved, ...links, status: "prepared" } }])
    }
    return { plan, scenes }
}

/** Volta a sessão inteira, ou um trecho dela, para uma versão. O de agora é guardado antes. */
export async function restorePrepVersion(master: Master, sessionId: string, version: number, blockId: string | null) {
    const { viewer } = await ownerTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const { campaignId } = viewer
        const doc = await planDocOf(campaignId, session)
        const content = contentOf(doc)
        requireSession(content, sessionId)
        const [prep, saved] = [await sessionPreps().findOne({ _id: sessionId, campaignId }, { session }), await loadPrepVersion(campaignId, sessionId, version, session)]
        if (!doc || !prep) throw versionMissing()
        if (prep.state === "running") throw prepRunning()
        const lived = await livedEntries(campaignId, content, session)
        const script = await readScript(campaignId, sessionId, content, session)
        await snapshotPrep(campaignId, sessionId, "restore", script, session)
        await sessionPreps().updateOne({ _id: sessionId, campaignId }, { $set: { editedAt: Date.now() } }, { session })
        const current = new Set(script.blocks.map((block) => block.id))
        const elsewhere = await blocksElsewhere(campaignId, content, saved.blocks.flatMap((block) => (current.has(block.id) ? [] : [block.id])), session)
        if (blockId) {
            const old = saved.blocks.find((block) => block.id === blockId)
            if (!old) throw blockMissing()
            if (elsewhere.has(blockId)) throw new DomainError(409, "Este trecho agora faz parte de outra sessão, que não muda. Leve-o de volta antes de restaurar.", "INVALID_STATE")
            const now = script.blocks.find((block) => block.id === blockId)
            const sceneId = now ? now.sceneId : old.sceneId
            if (sceneId && !script.scenes.some((scene) => scene.id === sceneId)) throw new DomainError(409, "A cena deste trecho não está mais na sessão. Restaure a sessão inteira.", "INVALID_STATE")
            if (sceneId && isPlayed(content, sceneId, lived)) throw playedScene()
            const back: PrepBlock = { ...(now ?? { ...old, order: script.blocks.filter((block) => block.sceneId === sceneId).length }), content: old.content, trace: old.trace, alerts: old.alerts, edited: true, removed: false, suggestion: null }
            await storePrepBlocks(campaignId, script.blocks, now ? script.blocks.map((block) => (block.id === blockId ? back : block)) : [...script.blocks, back], session)
            return { viewer }
        }
        if (hasHappened(content.nodes.find((node) => node.id === sessionId), lived)) throw livedSession()
        const resources = await aliveResources(campaignId, { scenes: saved.scenes.flatMap((scene) => scene.sceneId ?? []), images: saved.scenes.flatMap((scene) => scene.imageId ?? []) }, session)
        const { plan, scenes } = (() => {
            try {
                return restoredScenes(content, sessionId, saved.scenes, resources, lived)
            } catch (error) {
                throw error instanceof PlanError ? new DomainError(400, error.message, error.code) : error
            }
        })()
        const cited = [...new Set(plan.nodes.flatMap((node) => (scenes.has(node.id) ? node.involved : [])))]
        const alive = await existingEntries(campaignId, cited, session)
        const clean = { ...plan, nodes: plan.nodes.map((node) => (scenes.has(node.id) ? { ...node, involved: node.involved.filter((id) => alive.has(id)) } : node)) }
        const lastVersion = await snapshot(viewer, doc.lastVersion + 1, "auto", content, session)
        await storePlan(viewer, doc, clean, { operation: `session:${randomUUID()}`, lastVersion, originalVersion: doc.originalVersion }, session)
        // Fica como está o que é de uma cena já jogada ou que hoje está em outra sessão; o resto volta inteiro.
        const fixed = script.blocks.filter((block) => block.sceneId && isPlayed(content, block.sceneId, lived))
        const kept = new Set([...elsewhere, ...fixed.map((block) => block.id)])
        const back = saved.blocks.filter((block) => !kept.has(block.id) && (!block.sceneId || scenes.has(block.sceneId)))
        await storePrepBlocks(campaignId, script.blocks, [...fixed, ...back], session)
        return { viewer }
    }).catch((error: { code?: number }) => {
        throw error.code === 11000 ? planConflict() : error
    })
    await auditPrep(master.userId, sessionId, { action: "restaurar", version, scope: blockId ? "trecho" : "sessao" })
    if (!blockId) await notifyPlan(viewer.campaignId, viewer.ownerId)
    await notifyPreps(viewer.campaignId, viewer.ownerId)
    await requestDistribution(viewer.campaignId, viewer.ownerId, sessionId)
}

export async function existingEntries(campaignId: string, ids: readonly string[], session?: ClientSession): Promise<Set<string>> {
    if (!ids.length) return new Set()
    const { JournalEntries } = await import("../../models/journal")
    const rows = await JournalEntries.find({ campaignId, deletedAt: null, _id: { $in: [...ids] } }).select({ _id: 1 }).session(session ?? null).lean()
    return new Set(rows.map((row) => String(row._id)))
}

/** As regras da casa valem para as três preparações; mudá-las aqui muda para todas. */
export async function saveHouseRules(master: Master, houseRules: string) {
    const { viewer } = await ownerTransaction(master.campaignId, master.userId, async (viewer, session) => {
        await setHouseRules(viewer.campaignId, houseRules, session)
        return { viewer }
    })
    await auditPrep(master.userId, viewer.campaignId, { action: "regras-da-casa" })
    await notifyPreps(viewer.campaignId, viewer.ownerId)
}
