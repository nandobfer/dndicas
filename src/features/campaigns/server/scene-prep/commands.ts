import { randomUUID } from "node:crypto"
import mongoose, { type ClientSession } from "mongoose"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DomainError } from "@/lib/api/route"
import { CampaignModel } from "../../models"
import { JournalEntries } from "../../models/journal"
import { Maps, MapAssets, MapVersions } from "../../models/maps"
import { Assets, Shares } from "../../models/media"
import { Scenes } from "../../models/scenes"
import { scenePreps, type PlaceAccepted, type PlaceInspection, type ScenePrepDoc } from "../../models/scene-prep"
import { sourceKey } from "../../scene-prep/candidates"
import { PLACE_FAILURES, type Exposure } from "../../scene-prep/constants"
import type { CorrectionDto, ExposureDto } from "../../scene-prep/dto"
import { isUntouched, keepsGeometry } from "../../scene-prep/edit"
import type { ChooseInput, CorrectInput, ExposureInput, InspectInput, PlaceStartInput, ReviewInput } from "../../scene-prep/schema"
import type { PlaceSource } from "../../scene-prep/schema"
import { missing } from "../access"
import { announceAtlas, lockAtlas, trackAtlas } from "../atlas/realtime"
import { floorAt } from "../floors/access"
import type { Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { conflict } from "../media/access"
import { snapshot } from "../maps"
import { notifyScenes } from "../table-realtime"
import { placeConflict, placeNode, placeRunning } from "./access"
import { drawSource, materialVersion, openSource, PlaceError, placeFailure, storeMap } from "./extract"
import { chosenGround, groundOf, markPlace } from "./ground"
import { loadInspector, modelOf } from "./inspect"
import { requestDistribution } from "../cast/distribution/request"
import { countRequest, countResume, runsCancelled } from "../preparation-telemetry"
import { swapSceneMap } from "./link"
import { auditPlace, notifyPlaces } from "./realtime"
import { wakePlaces } from "./wake"

/** O que o mestre pede na preparação de um lugar (DND-136). Nada aqui publica nem mostra algo aos jogadores. */

const RELEASE = { claim: 1, until: 1, metered: 1 } as const
const unavailable = () => new DomainError(409, PLACE_FAILURES.unavailable, "AI_UNAVAILABLE")
export async function announcePlace(master: Master, sceneId: string, action: string, details: Record<string, unknown> = {}) {
    await auditPlace(master.userId, sceneId, { campaignId: master.campaignId, action, ...details })
    await notifyPlaces(master.campaignId, master.userId)
}

const blank = (master: Master, id: string, sessionId: string, name: string): ScenePrepDoc => ({
    _id: id,
    instance: instance(),
    campaignId: master.campaignId,
    sessionId,
    createdBy: master.userId,
    revision: 1,
    kind: null,
    origin: { state: "idle", candidates: [] },
    source: null,
    edit: null,
    name: name.slice(0, 120),
    image: { state: "idle", turn: 0 },
    review: { state: "idle", findings: [] },
    inspection: null,
    scene: { state: "idle", turn: 0, sceneId: null },
    tasks: [],
    attempts: 0,
    next: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
})
/** A preparação da cena, criada na primeira vez. */
async function ensurePlace(master: Master, sceneId: string): Promise<ScenePrepDoc> {
    const { node, sessionId } = await placeNode(master.campaignId, sceneId, { open: true })
    const { _id, ...fresh } = blank(master, sceneId, sessionId, node.title)
    await scenePreps().updateOne({ _id, campaignId: master.campaignId }, { $setOnInsert: fresh }, { upsert: true })
    // A cena pode ter mudado de sessão desde então.
    return (await scenePreps().findOneAndUpdate({ _id, campaignId: master.campaignId }, { $set: { sessionId } }, { returnDocument: "after" }))!
}
export async function requirePlace(campaignId: string, sceneId: string): Promise<ScenePrepDoc> {
    const doc = await scenePreps().findOne({ _id: sceneId, campaignId })
    if (!doc) throw new DomainError(404, "Este lugar ainda não foi preparado.", "NOT_FOUND")
    return doc
}
/** Grava sobre a revisão que o mestre viu. */
async function change(doc: ScenePrepDoc, revision: number, set: Record<string, unknown>, unset: Record<string, 1> = {}, session?: ClientSession) {
    const saved = await scenePreps().updateOne({ _id: doc._id, campaignId: doc.campaignId, revision, tasks: doc.tasks }, { $set: { ...set, updatedAt: Date.now() }, $inc: { revision: 1 }, ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { session })
    if (!saved.matchedCount) throw placeConflict()
}
const queue = (tasks: ScenePrepDoc["tasks"]) => ({ tasks, attempts: 0, next: Date.now(), instance: instance() })
const inspectionOf = (source: PlaceSource | null, limitUsd: number, model: string, batch: string, force = false): PlaceInspection => ({ state: "queued", key: source ? sourceKey(source) : "", source, operation: randomUUID(), limitUsd, batch, model, ...(force ? { force } : {}) })

/** Uma ou várias cenas da sessão. Todas entram na fila ou nenhuma entra; depois, cada uma anda sozinha. */
export async function startPlaces(master: Master, { sessionId, scenes, limitUsd }: PlaceStartInput) {
    const inspector = limitUsd === null ? null : await loadInspector()
    if (inspector && !inspector.available) throw unavailable()
    for (const id of scenes) if ((await placeNode(master.campaignId, id, { open: true })).sessionId !== sessionId) throw new DomainError(400, "Uma das cenas não é mais desta sessão. Atualize e tente de novo.")
    const docs = await Promise.all(scenes.map((id) => ensurePlace(master, id)))
    if (docs.some((doc) => doc.tasks.length)) throw placeRunning()
    const batch = randomUUID()
    let queued = 0
    for (const doc of docs) {
        const inspected = inspector ? { inspection: { ...inspectionOf(null, limitUsd!, modelOf(inspector.settings), batch), several: scenes.length > 1 } } : {}
        // Outra janela pode ter começado esta cena neste instante: a dela vale.
        const saved = await scenePreps().updateOne({ _id: doc._id, tasks: [] }, { $set: { ...queue(inspector ? ["origin", "inspect"] : ["origin"]), "origin.state": "queued", ...inspected, updatedAt: Date.now() }, $inc: { revision: 1 }, $unset: { "origin.failure": 1, ...RELEASE } })
        queued += saved.modifiedCount
    }
    // Só a procura do mapa. A conferência com a IA é outro trabalho, e só existe quando a procura acha uma imagem: o worker a conta.
    countRequest("scene.prepare", queued, scenes.length > 1 ? "batch" : "one")
    wakePlaces()
    await announcePlace(master, sessionId, "iniciar", { scenes: scenes.length, inspection: limitUsd !== null, limitUsd })
}

/** A origem é desta campanha, ainda existe e aceita o que foi pedido. */
async function requireSource(campaignId: string, source: PlaceSource) {
    if (source.source === "material")
        return void (await materialVersion(campaignId, source).catch((error: unknown) => {
            throw error instanceof PlaceError ? new DomainError(404, PLACE_FAILURES.missing) : error
        }))
    if (source.source === "media") {
        if (!(await Assets.exists({ campaignId, _id: source.id, status: "ready", mime: { $in: ["image/png", "image/jpeg", "image/webp"] } }))) throw new DomainError(404, PLACE_FAILURES.missing)
        return
    }
    if (!(await Maps.exists({ campaignId, _id: source.id, status: "active" }))) throw new DomainError(404, PLACE_FAILURES.missing)
    return (await snapshot(campaignId, source.id, source.versionId)).asset
}
const videoOnly = () => new DomainError(400, "Este mapa é um vídeo: recortar, girar e cobrir valem só para imagens. Use o mapa inteiro ou escolha outra origem.")

/** O que está pronto agora, para voltar a ele se o pedido novo for parado. */
function acceptedOf({ kind, source, edit, name, image, review, scene, ground }: ScenePrepDoc): PlaceAccepted | null {
    if (image.state !== "done" || !kind || !source || !edit) return image.before ?? null
    return { kind, source, edit, name, mapId: image.mapId ?? null, versionId: image.versionId ?? null, assetId: image.assetId ?? null, review, scene: scene.state, ground: ground ?? null }
}

/** `made`: a marca do texto de que o mapa saiu, quando quem escolhe já sabe. */
export async function choosePlace(master: Master, sceneId: string, revision: number | null, input: ChooseInput, made?: string) {
    const doc = revision === null ? await ensurePlace(master, sceneId) : await requirePlace(master.campaignId, sceneId)
    const seen = revision ?? doc.revision
    const { node } = await placeNode(master.campaignId, sceneId, { open: true })
    if (doc.revision !== seen) throw placeConflict()
    if (doc.tasks.length) throw placeRunning()
    if (input.kind === "none") {
        await change(doc, seen, { kind: "none", "origin.state": "done", "image.state": "idle", "review.state": "idle", "scene.state": "done" }, { "origin.failure": 1, "image.failure": 1 })
        await markPlace(master.campaignId, node, "none", { stamp: await groundOf(master.campaignId, sceneId), at: Date.now() })
        return announcePlace(master, sceneId, "não-precisa")
    }
    const asset = await requireSource(master.campaignId, input.source)
    if (asset?.video && !isUntouched(input.edit)) throw videoOnly()
    const ground = { stamp: made ?? (await chosenGround(master.campaignId, sceneId, input.source)), at: Date.now() }
    await change(
        doc,
        seen,
        { kind: input.kind, source: input.source, edit: input.edit, name: input.name, ground, "origin.state": "done", "image.state": "queued", "image.turn": doc.image.turn + 1, "image.before": acceptedOf(doc), "review.state": "idle", "scene.state": "idle", ...queue(["image"]) },
        { "origin.failure": 1, "image.failure": 1, "review.confirmedAt": 1, ...RELEASE },
    )
    countRequest("scene.prepare", 1)
    wakePlaces()
    await announcePlace(master, sceneId, "escolher", { kind: input.kind, source: input.source.source, covers: input.edit.covers.length })
}

/** Refaz só a parte que falhou. A conferência paga nunca é refeita por aqui. */
export async function retryPlace(master: Master, sceneId: string, revision: number) {
    await placeNode(master.campaignId, sceneId, { open: true })
    const doc = await requirePlace(master.campaignId, sceneId)
    if (doc.tasks.length) throw placeRunning()
    const step = doc.image.state === "failed" ? "image" : doc.origin.state === "failed" ? "origin" : null
    if (!step) throw new DomainError(409, "Não há nada para tentar de novo neste lugar.")
    await change(doc, revision, { [`${step}.state`]: "queued", ...queue([step]) }, { [`${step}.failure`]: 1, ...RELEASE })
    countResume("scene.prepare", "master")
    wakePlaces()
    await announcePlace(master, sceneId, "tentar-de-novo", { step })
}

export async function cancelPlace(master: Master, sceneId: string, revision: number) {
    const doc = await requirePlace(master.campaignId, sceneId)
    if (!doc.tasks.length) return
    const { before } = doc.image
    const set: Record<string, unknown> = { tasks: [], attempts: 0 }
    if (doc.origin.state === "queued") set["origin.state"] = doc.kind ? "done" : doc.origin.candidates.length ? "waiting" : "idle"
    if (doc.tasks.includes("image")) {
        // Volta ao que estava pronto antes deste pedido, com a conferência que já tinha.
        set["image.state"] = before ? "done" : "waiting"
        if (before) Object.assign(set, { kind: before.kind, source: before.source, edit: before.edit, name: before.name, "image.mapId": before.mapId, "image.versionId": before.versionId, "image.assetId": before.assetId, review: before.review, "scene.state": before.scene, ground: before.ground ?? null })
    }
    if (doc.tasks.includes("inspect")) {
        const sent = (await requirePlace(master.campaignId, sceneId)).inspection
        // Uma chamada já enviada pode ter sido cobrada, e isso fica registrado.
        if (sent?.dispatched) Object.assign(set, { "inspection.state": "failed", "inspection.failure": "interrupted" })
        else set.inspection = null
    }
    await change(doc, revision, set, RELEASE)
    // A gravação só vale para a fila que foi lida. A conferência que ainda esperava a imagem não chegou a ser um trabalho.
    runsCancelled("scene.prepare")
    await announcePlace(master, sceneId, "parar")
}

/** Uma chamada paga, para uma imagem, dentro do valor que o mestre autorizou. */
export async function inspectPlace(master: Master, sceneId: string, revision: number | null, { limitUsd, source }: InspectInput) {
    const { settings, available } = await loadInspector()
    if (!available) throw unavailable()
    const doc = revision === null ? await ensurePlace(master, sceneId) : await requirePlace(master.campaignId, sceneId)
    await placeNode(master.campaignId, sceneId, { open: true })
    if (doc.tasks.length) throw placeRunning()
    await requireSource(master.campaignId, source)
    // O mesmo pedido sobre a mesma imagem é uma chamada nova, e não a resposta de antes.
    const again = doc.inspection?.key === sourceKey(source)
    await change(doc, revision ?? doc.revision, { inspection: inspectionOf(source, limitUsd, modelOf(settings), randomUUID(), again), ...queue(["inspect"]) }, RELEASE)
    countRequest("scene.prepare", 1)
    wakePlaces()
    await announcePlace(master, sceneId, "conferir-com-ia", { limitUsd, again })
}

const exposureChange = (exposure: Exposure | null) => (exposure ? { $set: { exposure } } : { $unset: { exposure: 1 } })

/** Marca a imagem de um mapa. Devolve os jogadores que viram o atlas mudar com isso, mesmo que o primeiro lugar surja no mesmo momento. */
async function exposeMap(campaignId: string, assetId: string, exposure: Exposure | null, session: ClientSession): Promise<string[]> {
    await lockAtlas(campaignId, session)
    return (await trackAtlas(campaignId, session, () => MapAssets.updateOne({ campaignId, _id: assetId }, exposureChange(exposure), { session }))).readers
}

/** A decisão do mestre sobre o que os jogadores podem ver. Vale para o mapa e para a imagem deste lugar. */
export async function reviewPlace(master: Master, sceneId: string, revision: number, { exposure, findings }: ReviewInput) {
    const doc = await requirePlace(master.campaignId, sceneId)
    if (doc.tasks.length) throw placeRunning()
    if (doc.image.state !== "done") throw new DomainError(409, "Prepare a imagem antes de conferir o que os jogadores podem ver.")
    const { campaignId } = master
    const { mapId, versionId, assetId } = doc.image
    // A revisão diz qual arquivo foi mostrado. O mapa pode ter ganhado outra imagem desde então, e ela não foi conferida aqui.
    const readers = await mongoose.connection.transaction(async (session) => {
        await change(doc, revision, { "review.state": "done", "review.findings": findings, "review.confirmedAt": Date.now() }, {}, session)
        let seen: string[] = []
        if (mapId) {
            const version = await MapVersions.findOne({ campaignId, mapId, _id: versionId }).select("assetId").session(session).lean()
            if (!version) throw missing()
            seen = await exposeMap(campaignId, version.assetId, exposure, session)
        }
        if (assetId) await Assets.updateOne({ campaignId, _id: assetId }, exposureChange(exposure), { session })
        return seen
    })
    await notifyScenes(campaignId, master.userId)
    if (mapId) await announceAtlas(campaignId, master.userId, readers)
    await announcePlace(master, sceneId, "conferir", { exposure, findings: findings.length })
}

/** Marca um mapa ou uma imagem da biblioteca, fora de uma preparação. */
export async function setExposure(master: Master, { target, id, versionId, exposure }: ExposureInput): Promise<ExposureDto> {
    const { campaignId } = master
    let shown = false
    if (target === "map") {
        const map = await Maps.findOne({ campaignId, _id: id }).select("currentVersionId").lean()
        if (!map) throw missing()
        const { v } = await snapshot(campaignId, id, versionId ?? map.currentVersionId)
        const readers = await mongoose.connection.transaction((session) => exposeMap(campaignId, v.assetId, exposure, session))
        const campaign = await CampaignModel.findById(campaignId).select("table").lean()
        const live = [campaign?.table?.activeScene, ...(campaign?.table?.floors ?? [])].flatMap((scene) => (scene ? [scene.mapVersionId] : []))
        shown = !!(await MapVersions.exists({ campaignId, _id: { $in: live }, assetId: v.assetId }))
        await notifyScenes(campaignId, master.userId)
        await announceAtlas(campaignId, master.userId, readers)
    } else {
        const saved = await Assets.updateOne({ campaignId, _id: id, status: "ready" }, exposureChange(exposure))
        if (!saved.matchedCount) throw missing()
        shown = !!(await Shares.exists({ campaignId, assetId: id, revokedAt: null })) || !!(await JournalEntries.exists({ campaignId, "publication.images": id, "visibility.mode": { $ne: "master" }, deletedAt: null }))
    }
    await announcePlace(master, id, "classificar", { target, exposure, shown })
    return { exposure, shown }
}

/** Corrige a imagem de um mapa pronto: cobrir mantém a grade, as paredes e as cenas; recortar ou girar pede outra calibração. */
export async function correctMap(master: Master, mapId: string, operation: string, { versionId, edit, exposure, scenes, confirmed }: CorrectInput): Promise<CorrectionDto> {
    const { campaignId, userId } = master
    if (isUntouched(edit)) throw new DomainError(400, "Recorte, gire ou cubra alguma área antes de salvar.")
    const kept = keepsGeometry(edit)
    if (scenes.length && !kept) throw new DomainError(400, "Recortar ou girar muda as medidas do mapa: as cenas atuais continuam com a imagem de antes.")
    const map = await Maps.findOne({ campaignId, _id: mapId, status: "active" }).lean()
    if (!map) throw missing()
    const source = { source: "map" as const, id: mapId, versionId }
    const done = await MapVersions.findOne({ campaignId, operation }).select("_id").lean()
    const { asset } = await snapshot(campaignId, mapId, versionId)
    if (!done && (await snapshot(campaignId, mapId, map.currentVersionId)).asset._id.toString() !== asset._id.toString()) throw conflict()
    if (asset.video) throw videoOnly()
    // Só cenas que usam esta mesma imagem: as medidas são as mesmas, e as paredes delas continuam no lugar.
    const versions = await MapVersions.find({ campaignId, mapId, assetId: String(asset._id) }).select("_id").lean()
    const using = await Scenes.find({ campaignId, _id: { $in: scenes }, mapVersionId: { $in: versions.map((row) => String(row._id)) } }).select("mapVersionId").lean()
    if (!done && using.length !== scenes.length) throw conflict()
    // Antes de gerar o arquivo: a imagem corrigida entraria na mesa agora, e ela é só do mestre.
    const table = (await CampaignModel.findById(campaignId).select("table").lean())?.table
    if (exposure === "master" && !confirmed && table && using.some((row) => floorAt({ table }, String(row._id))))
        throw new DomainError(409, `“${map.name}” ficará como “Só mestre”, e uma das cenas está na mesa. Confirme para mostrar a imagem inteira aos jogadores.`, "MASTER_ONLY")

    const dir = await mkdtemp(join(tmpdir(), "dndicas-place-"))
    let saved: Awaited<ReturnType<typeof storeMap>>
    try {
        const drawn = done ? null : await drawSource(await openSource(campaignId, source, dir), edit)
        saved = drawn ? await storeMap({ campaignId, userId, operation, drawn, name: map.name, origin: { source, edit }, mapId, lineage: kept ? versionId : null }) : { mapId, versionId: String(done!._id), created: false }
    } catch (error) {
        if (error instanceof PlaceError) throw new DomainError(502, PLACE_FAILURES[placeFailure(error).code])
        throw error
    } finally {
        await rm(dir, { recursive: true, force: true })
    }
    const { v } = await snapshot(campaignId, mapId, saved.versionId)
    await MapAssets.updateOne({ campaignId, _id: v.assetId }, exposureChange(exposure))
    let swapped = 0
    if (v.calibrated) for (const row of using) swapped += Number(await swapSceneMap({ campaignId, actor: userId, sceneId: String(row._id), mapId, from: row.mapVersionId, versionId: saved.versionId, operation: `${operation}:${row._id}`, confirmed }))
    await notifyScenes(campaignId, userId)
    await announcePlace(master, mapId, "corrigir-mapa", { covers: edit.covers.length, kept, exposure, scenes: swapped })
    if (swapped) await requestDistribution(campaignId, userId)
    return { mapId, versionId: saved.versionId, calibrated: v.calibrated, scenes: swapped }
}
