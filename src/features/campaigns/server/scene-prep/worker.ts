import { randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { MapAssets, MapVersions } from "../../models/maps"
import { Assets } from "../../models/media"
import { scenePreps, type GridGuess, type PlaceTask, type ScenePrepDoc } from "../../models/scene-prep"
import { sourceKey } from "../../scene-prep/candidates"
import { needsImage, needsMap, PLACE_LIMITS as L } from "../../scene-prep/constants"
import { isFull, isUntouched, keepsGeometry, sameGeometry } from "../../scene-prep/edit"
import type { ImageEdit, PlaceSource } from "../../scene-prep/schema"
import { mayRead } from "../materials/access"
import { instance } from "../materials/uploads"
import { actor } from "../media/access"
import { claimed, countRequest, countResume, runEnded, runStarted } from "../preparation-telemetry"
import { backoff, free, LEASE, leased, LostLease } from "../structure/job"
import { placeNode } from "./access"
import { findCandidates } from "./candidates"
import { discardImage, drawSource, openSource, PlaceError, placeFailure, promoteImage, storeImage, storeMap, type OpenSource } from "./extract"
import { inspect } from "./inspect"
import { commit, requireLease, type PlaceJob } from "./job"
import { notifyPlaces } from "./realtime"
import { wakePlaces } from "./wake"

/**
 * Worker da preparação de lugares (DND-136): fila no Mongo, posse renovada e espera crescente. Cada cena anda, falha e é retomada
 * sozinha. São duas filas, uma cena por vez em cada: a imagem que o mestre acabou de escolher não espera um lote de conferências.
 */
const LANES = { local: { $in: ["origin", "image"] as PlaceTask[] }, ai: { $in: ["inspect"] as PlaceTask[] } }
type Lane = keyof typeof LANES
const busy = new Set<Lane>()

export async function sweepPlaces(options: { schedule?: boolean } = {}) {
    if (mongoose.connection.readyState !== 1) return
    await Promise.allSettled((Object.keys(LANES) as Lane[]).map(drain))
    if (options.schedule === false) return
    const next = await scenePreps().findOne({ instance: instance(), "tasks.0": { $exists: true } }, { sort: { next: 1 }, projection: { next: 1 } })
    if (next) wakePlaces(Math.min(30000, Math.max(2000, next.next - Date.now())))
}

async function drain(lane: Lane) {
    if (busy.has(lane)) return
    busy.add(lane)
    try {
        for (let doc = await claim(lane); doc; doc = await claim(lane)) await work(doc)
    } catch (error) {
        logger.warn({ module: "campaign-scene-prep", reason: (error as Error)?.name }, "Preparação de lugares pendente.")
    } finally {
        busy.delete(lane)
    }
}

async function claim(lane: Lane): Promise<ScenePrepDoc | null> {
    const now = Date.now()
    const set = { claim: randomUUID(), until: now + LEASE, updatedAt: now }
    const before = await scenePreps().findOneAndUpdate({ instance: instance(), "tasks.0": LANES[lane], ...free(now) }, { $set: set }, { sort: { next: 1, updatedAt: 1 }, returnDocument: "before" })
    return claimed<ScenePrepDoc, typeof set>(before, set, before?.tasks[0])
}

async function work(doc: ScenePrepDoc) {
    const owner = { _id: doc._id, claim: doc.claim! }
    await leased(
        () => scenePreps().updateOne(owner, { $set: { until: Date.now() + LEASE } }),
        async (signal) => {
            const job: PlaceJob = { doc, claim: doc.claim!, signal }
            try {
                // Na primeira tentativa, `next` é quando a tarefa entrou na fila ou chegou a vez dela.
                await runStarted("scene.prepare", doc, { round: doc.tasks[0]!, ...(doc.attempts ? {} : { since: doc.next }) }, (metered) => scenePreps().updateOne(owner, { $set: { metered } }))
                await run(job)
                runEnded("scene.prepare", doc, "ok")
            } catch (error) {
                if (error instanceof LostLease || signal.aborted) return
                await fail(job, error).catch((reason: unknown) => logger.error({ module: "campaign-scene-prep", campaignId: doc.campaignId, sceneId: doc._id, reason: (reason as Error)?.name }, "Não foi possível registrar a falha da preparação de um lugar."))
            }
        },
    )
    await scenePreps().updateOne(owner, { $unset: { claim: 1, until: 1 } }).catch(() => undefined)
    await notifyPlaces(doc.campaignId, doc.createdBy)
}

const STEP: Record<PlaceTask, "origin" | "image" | "inspection"> = { origin: "origin", image: "image", inspect: "inspection" }
/** A próxima passada continua do que faltar; soltar a posse entre uma parte e outra deixa a fila certa pegá-la. */
const rest = (job: PlaceJob) => ({ tasks: job.doc.tasks.slice(1), attempts: 0, next: Date.now() })

async function run(job: PlaceJob) {
    const { doc } = job
    if (!(await mayRead(doc.campaignId, doc.createdBy))) throw new PlaceError("access")
    const task = doc.tasks[0]!
    if (task === "origin") return origin(job)
    const dir = await mkdtemp(join(tmpdir(), "dndicas-place-"))
    try {
        if (task === "image") await image(job, dir)
        else await inspection(job, dir)
    } finally {
        // Falha, parada ou posse perdida. Sem isto, a limpeza de pendentes a apaga em um dia.
        if (job.staged) await discardImage(doc.campaignId, job.staged).catch((error: unknown) => logger.warn({ module: "campaign-scene-prep", campaignId: doc.campaignId, sceneId: doc._id, reason: (error as Error)?.name }, "Limpeza de ambientação pendente."))
        await rm(dir, { recursive: true, force: true })
    }
}

async function origin(job: PlaceJob) {
    const { doc } = job
    const place = await placeNode(doc.campaignId, doc._id).catch((error: unknown) => {
        // A cena saiu do roteiro: nada mais a fazer por ela.
        throw error instanceof DomainError ? new PlaceError("missing") : error
    })
    const candidates = await findCandidates(doc.campaignId, place)
    const target = doc.source ?? candidates[0]?.source ?? null
    const step = { "origin.state": doc.kind ? "done" : "waiting", "origin.candidates": candidates }
    if (!doc.tasks.includes("inspect")) return commit(job, { ...step, ...rest(job) }, { unset: ["origin.failure"] })
    // Sem imagem, não há o que conferir nem o que pagar.
    if (!target) return commit(job, { ...step, ...rest(job), tasks: [], inspection: null }, { unset: ["origin.failure"] })
    await commit(job, { ...step, ...rest(job), "inspection.source": target, "inspection.key": sourceKey(target) }, { unset: ["origin.failure"] })
    countRequest("scene.prepare", 1, doc.inspection?.several ? "batch" : "one")
}

/** Grade vista na imagem original, nos pixels da imagem pronta. Com giro, só o tamanho do quadrado serve. */
export function guessFor(grid: GridGuess | null | undefined, edit: ImageEdit, width: number) {
    if (!grid) return null
    const sideways = edit.rotation % 180 !== 0
    // A largura original só é conhecida pelo recorte quando a imagem não foi deitada.
    if (sideways) return null
    const full = width / edit.area.w
    const size = grid.size * full
    if (size < 4) return null
    if (edit.rotation || !isFull({ ...edit.area, y: 0, h: 1 })) return { size, x: 0, y: 0 }
    return { size, x: (grid.x * full) % size, y: isFull(edit.area) ? (grid.y * full) % size : 0 }
}

async function image(job: PlaceJob, dir: string) {
    const { doc, signal } = job
    const { campaignId, createdBy: userId, name, image: step } = doc
    const [kind, source, edit] = [doc.kind!, doc.source!, doc.edit!]
    const operation = `place:${doc._id}:${step.turn}`
    let drawn: Awaited<ReturnType<typeof drawSource>> | undefined
    const draw = async () => (drawn ??= await drawSource(await openSource(campaignId, source, dir, signal), edit, { signal }))
    const secret = await isSecret(campaignId, source)
    const before = step.before && sourceKey(step.before.source) === sourceKey(source) ? step.before : null
    let assetId: string | null = null
    if (needsImage(kind)) {
        if (source.source === "media" && isUntouched(edit)) assetId = source.id
        else {
            const file = await draw()
            await requireLease(job)
            assetId = job.staged = await storeImage({ campaignId, userId, operation, drawn: file, name, origin: { source, edit } })
        }
    }
    // A ambientação só entra na biblioteca junto com a conclusão: a de uma troca que falha ou é parada nunca aparece nela.
    const conclude = async (map: { mapId: string; versionId: string } | null, session?: ClientSession): Promise<void> => {
        if (job.staged && !session)
            return mongoose.connection.transaction(async (own) => {
                await actor(campaignId, userId, own, true)
                await conclude(map, own)
            })
        if (job.staged) await promoteImage(campaignId, job.staged, secret, session!)
        await commit(
            job,
            { "image.state": "done", "image.mapId": map?.mapId ?? null, "image.versionId": map?.versionId ?? null, "image.assetId": assetId, "review.state": "waiting", "scene.state": "waiting", ...rest(job) },
            { unset: ["image.failure", "review.confirmedAt", "scene.failure"], bump: true, session },
        )
    }
    if (!needsMap(kind)) return conclude(null)
    if (source.source === "map" && isUntouched(edit)) return conclude({ mapId: source.id, versionId: source.versionId })
    const file = await draw()
    await requireLease(job)
    // Mudar só a cobertura continua da imagem anterior, com a grade e as paredes dela.
    const lineage = before && before.versionId && sameGeometry(before.edit, edit) ? before.versionId : source.source === "map" && keepsGeometry(edit) ? source.versionId : null
    const guess = doc.inspection?.key === sourceKey(source) ? guessFor(doc.inspection.grid, edit, file.width) : null
    // Por último e junto com a conclusão: uma troca que falha ou é parada não muda a imagem atual do mapa, e a de antes ainda pode ser ligada.
    await storeMap({ campaignId, userId, operation, drawn: file, name, origin: { source, edit }, mapId: source.source === "map" ? source.id : (before?.mapId ?? null), lineage, secret, guess, conclude })
}

async function isSecret(campaignId: string, source: PlaceSource): Promise<boolean> {
    if (source.source === "media") return !!(await Assets.exists({ campaignId, _id: source.id, exposure: "master" }))
    if (source.source !== "map") return false
    const version = await MapVersions.findOne({ campaignId, _id: source.versionId, mapId: source.id }).select("assetId").lean()
    return !!version && !!(await MapAssets.exists({ campaignId, _id: version.assetId, exposure: "master" }))
}

async function inspection(job: PlaceJob, dir: string) {
    const { doc, signal } = job
    if (!doc.inspection?.source) return commit(job, { inspection: null, ...rest(job) })
    let file: OpenSource | undefined
    const result = await inspect(job, async () => (file ??= await openSource(doc.campaignId, doc.inspection!.source!, dir, signal)))
    await commit(job, { "inspection.state": "done", "inspection.area": result.area, "inspection.findings": result.findings, "inspection.grid": result.grid, ...rest(job) }, { unset: ["inspection.failure", "inspection.force"] })
}

/** Repetir só ajuda quando o motivo é passageiro. A falha de uma parte não desfaz as outras. */
async function fail(job: PlaceJob, error: unknown) {
    const { doc } = job
    const { code, final } = placeFailure(error)
    const task = doc.tasks[0]!
    const attempts = doc.attempts + 1
    logger.warn({ module: "campaign-scene-prep", campaignId: doc.campaignId, sceneId: doc._id, task, code, attempts, ...(code === "internal" ? { reason: (error as Error)?.name } : {}) }, "Preparação de lugar falhou.")
    if (!final && attempts < L.attempts) {
        await commit(job, { attempts, next: Date.now() + backoff(attempts) })
        return countResume("scene.prepare", "automatic")
    }
    const step = STEP[task]
    // Sem a origem, a conferência que viria depois não tem o que conferir.
    const lost = task === "origin" && doc.tasks.includes("inspect") ? { "inspection.state": "failed", "inspection.failure": code } : {}
    await commit(job, { [`${step}.state`]: "failed", [`${step}.failure`]: code, ...lost, attempts: 0, next: Date.now(), tasks: task === "origin" ? [] : doc.tasks.slice(1) }, { bump: task === "image" })
    runEnded("scene.prepare", doc, "error", code)
}
