import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { AiProviderError } from "@/lib/ai/errors"
import { logger } from "@/lib/logger"
import { campaignImageRatios, imageModelSupportsReferences } from "@/lib/ai/providers"
import { withTimeout } from "@/features/ai/server/image-runtime"
import { noLettering } from "@/features/ai/image-prompts"
import { Jobs, Assets } from "../../models/media"
import { Characters, Npcs } from "../../models/preparation"
import { Pregens } from "../../models/pregens"
import { providerLimited } from "../../battlemaps/provider-limit"
import { requestImage, requestScene, storedImageRequest, type Availability, type ImageRequest, type Job, type SceneRequest } from "../../media/schema"
import { missing } from "../access"
import { asset, actor, mutate, denied, conflict, checkGeneratorAccess, type Actor } from "./access"
import { reference, store } from "./files"
import type { ImageCause } from "../../media/failures"
import { notice } from "./realtime"
const unavailable = () => new DomainError(409, "Gerador indisponível. Envie uma imagem ou escolha na biblioteca.")
export async function settings() {
    const { getImageGeneratorSettings } = await import("@/features/ai/server/settings")
    const { settings: s, availability } = await getImageGeneratorSettings()
    if (!availability.available || !s.provider || !s.model) throw unavailable()
    return {
        provider: s.provider,
        model: s.model,
        ratios: campaignImageRatios(s.provider, s.model),
        references: imageModelSupportsReferences(s.provider, s.model),
    }
}
export async function availability(a: Actor): Promise<Availability> {
    try {
        const s = await settings()
        return { available: true, ratios: s.ratios, references: s.references, ...(a.owner ? { model: s.model } : {}) }
    } catch {
        return { available: false, ratios: [], references: false }
    }
}
async function material(a: Actor, id: string, s: ClientSession | null) {
    const item = await asset(a, id, s)
    if (!["image/png", "image/webp", "image/jpeg"].includes(item.mime) || item.size > 5242880)
        throw new DomainError(400, "Use referências PNG, JPEG ou WebP de até 5 MiB.")
    return item.key
}
/** Referências de uma cena: retratos de personagens e NPCs ativos desta campanha ou imagens da biblioteca dela. */
async function sceneKeys(a: Actor, r: SceneRequest, s: ClientSession | null) {
    if (!a.owner) throw denied()
    const keys: string[] = []
    for (const reference of r.references) {
        const [kind, id] = reference.split(":")
        if (!id) {
            keys.push(await material(a, reference, s))
            continue
        }
        const filter = { campaignId: a.campaignId, _id: id, active: true }
        const row = await (kind === "npc" ? Npcs.findOne(filter).select("portraitKey").session(s) : Characters.findOne(filter).select("portraitKey").session(s))
        if (!row?.portraitKey) throw missing()
        keys.push(row.portraitKey)
    }
    return keys
}
export const checkScene = async (a: Actor, r: SceneRequest) => void (await sceneKeys(a, r, null))
async function resolve(a: Actor, r: ImageRequest | SceneRequest, s: ClientSession | null = null) {
    if (r.kind === "scene") return sceneKeys(a, r, s)
    const filter = { campaignId: a.campaignId, _id: r.target, active: true }
    if (!a.owner && r.kind !== "characters") throw denied()
    const target =
        r.kind === "characters"
            ? await Characters.findOne({ ...filter, ...(!a.owner ? { memberId: a.memberId } : {}) }).session(s)
            : r.kind === "pregens"
              ? await Pregens.findOne(filter).session(s)
              : r.kind === "npcs" && r.target
                ? await Npcs.findOne(filter).session(s)
                : null
    const draftNpc = a.owner && r.kind === "npcs" && !r.target
    if (r.kind !== "token" && ((!target && !draftNpc) || r.ratio !== "1:1")) throw missing()
    const keys: string[] = []
    for (const id of r.references) {
        if (id === "current") {
            if (!target?.portraitKey) throw missing()
            keys.push(target.portraitKey)
        } else keys.push(await material(a, id, s))
    }
    return keys
}
type Row = InstanceType<typeof Jobs>
const dto = (j: Row): Job => ({
    id: String(j._id),
    createdAt: j.createdAt.toISOString(),
    counts: j.counts,
    status: j.status,
    assetId: j.assetId ?? undefined,
    ...(j.cause ? { cause: j.cause } : {}),
})
export const reserve = async (a: Actor, operation: string, data: unknown) => dto(await reserveJob(a, operation, requestImage.parse(data)))
export const reserveScene = (a: Actor, operation: string, data: SceneRequest) => reserveJob(a, operation, requestScene.parse(data))
async function reserveJob(a: Actor, operation: string, input: ImageRequest | SceneRequest) {
    const request = JSON.stringify(input),
        filter = { campaignId: a.campaignId, createdBy: a.userId, operation }
    const existing = await Jobs.findOne(filter)
    const job =
        existing ??
        (await (async () => {
            const config = await settings()
            return mutate(a, async (session) => {
                const prior = await Jobs.findOne(filter).session(session)
                if (prior) return prior
                if (!config.ratios.includes(input.ratio)) throw new DomainError(409, "Selecione uma proporção disponível no modelo atual.")
                if (input.references.length && !config.references)
                    throw new DomainError(409, "O modelo mudou. Remova as referências e confirme novamente.")
                await resolve(a, input, session)
                return new Jobs({ ...filter, request, memberId: a.memberId, status: "queued" }).save({ session })
            })
        })())
    if (job.request !== request || job.memberId !== a.memberId) throw conflict()
    schedule(job)
    return job
}
/** Devolve à fila um job que falhou antes de chegar ao provedor. Depois do envio, nunca: pode ter sido cobrado. */
export async function requeueUnsent(a: Actor, id: string) {
    await settings()
    const job = await mutate(a, (session) =>
        Jobs.findOneAndUpdate(
            { _id: id, campaignId: a.campaignId, status: "failed", dispatched: { $ne: true } },
            { $set: { status: "queued", counts: true }, $unset: { startedAt: 1, completedAt: 1, cause: 1 } },
            { session, returnDocument: "after" },
        ),
    )
    if (job) schedule(job)
}
const waiting = new Map<string, Row>()
/** A planta pode levar 10 minutos: com vagas próprias, ela não segura as imagens das outras campanhas (DND-156). */
const lanes = { plan: 0, image: 0 }
const LANE = 2
const laneOf = (j: Row): keyof typeof lanes => (j.battlemap && j.request === "plan" ? "plan" : "image")
export function schedule(j: Row) {
    if (j.status !== "queued") return
    waiting.set(String(j._id), j)
    drain()
}
function drain() {
    for (const [id, job] of waiting) {
        const lane = laneOf(job)
        if (lanes[lane] >= LANE) continue
        waiting.delete(id)
        lanes[lane]++
        void run(job)
            .catch(() => logger.warn("Falha ao processar geração da campanha"))
            .finally(() => {
                lanes[lane]--
                drain()
            })
    }
}
/** Onde a geração estava: antes do gerador ou ao guardar, conferindo o gerador, ou à espera do provedor. */
type Phase = "local" | "config" | "provider"
function causeOf(error: unknown, phase: Phase): ImageCause {
    if (phase === "local") return "local"
    if (providerLimited(error)) return "limit"
    // Recusa nossa depois da resposta não é falha do provedor.
    if (phase === "provider") return !(error instanceof DomainError) ? "provider" : error.code === "AI_IMAGE_TOO_LARGE" ? "oversize" : "local"
    return error instanceof DomainError || error instanceof AiProviderError ? "config" : "local"
}
async function run(j: Row) {
    if (j.battlemap) return (await import("../battlemaps/jobs")).execute(j)
    const id = String(j._id),
        { campaignId, createdBy } = j
    if (!(await Jobs.updateOne({ _id: id, status: "queued" }, { status: "running", startedAt: new Date() })).modifiedCount) return
    let a: Actor | undefined,
        phase: Phase = "local"
    try {
        const user = await actor(campaignId, createdBy, null, true)
        a = user
        if (user.memberId !== j.memberId) throw denied()
        await notice(user, "generation")
        const input = storedImageRequest.parse(JSON.parse(j.request))
        phase = "config"
        const config = await settings()
        if (!config.ratios.includes(input.ratio) || (input.references.length && !config.references)) throw unavailable()
        phase = "local"
        const keys = await resolve(user, input)
        await checkGeneratorAccess(createdBy)
        const referenceImages = await Promise.all(keys.map(reference))
        const { generateAndStoreDndImage } = await import("@/features/ai/server/image-generator")
        phase = "config"
        await withTimeout(
            (signal) =>
                generateAndStoreDndImage({
                    userId: createdBy,
                    signal,
                    preferredAspectRatio: input.ratio,
                    referenceImages,
                    // O retrato criado junto com a ficha tem custo próprio (DND-170).
                    consumptionOrigin: j.operation.startsWith("pregen:") ? "campaign-pregen-image" : "campaign-image",
                    consumptionSubject: `${campaignId}/${id}`,
                    prompt: [
                        input.kind === "scene"
                            ? "Ilustração de uma cena de RPG, sem molduras."
                            : input.kind === "token"
                              ? "Arte para uma peça de RPG."
                              : "Retrato de RPG do peito para cima, centralizado.",
                        input.description,
                        noLettering,
                    ].join("\n"),
                    privateGeneration: {
                        provider: config.provider,
                        model: config.model,
                        dedupKey: `campaign-image:${id}`,
                        dispatch: async () => {
                            phase = "local"
                            const now = await actor(campaignId, createdBy, null, true)
                            if (now.memberId !== j.memberId || JSON.stringify(keys) !== JSON.stringify(await resolve(now, input)))
                                throw denied()
                            await checkGeneratorAccess(createdBy)
                            signal.throwIfAborted()
                            if (
                                !(
                                    await Jobs.updateOne(
                                        { _id: id, status: "running", dispatched: { $ne: true } },
                                        { dispatched: true, provider: config.provider, model: config.model, used: keys.length },
                                    )
                                ).modifiedCount
                            )
                                throw conflict()
                            phase = "provider"
                        },
                        save: async (image) => {
                            phase = "local"
                            signal.throwIfAborted()
                            if (
                                !(await Jobs.updateOne({ _id: id, status: "running" }, { status: "saving", responseId: image.responseId }))
                                    .modifiedCount
                            )
                                throw conflict()
                            await notice(user, "generation")
                            const assetId = await store(
                                user,
                                new Request("https://local.invalid", {
                                    method: "POST",
                                    body: new Uint8Array(image.buffer),
                                    headers: { "Content-Type": image.mimeType },
                                }),
                                `${input.kind === "scene" ? "Cena" : "Arte"} ${id.slice(-6)}`,
                                input.kind !== "scene" && input.kind !== "token",
                                id,
                            )
                            await Jobs.updateOne({ _id: id, status: "saving" }, { status: "done", assetId, completedAt: new Date() })
                            return assetId
                        },
                    },
                }),
            180000,
        )
    } catch (err) {
        const cause = causeOf(err, phase)
        const job = await Jobs.findById(id)
        if (job && job.status !== "done")
            await Jobs.updateOne({ _id: id, status: job.status }, { status: "failed", counts: !!job.dispatched, cause, completedAt: new Date() })
        logger.warn({ generationId: id, cause, sent: !!job?.dispatched, code: err instanceof DomainError ? err.status : "generation" }, "Falha na geração de campanha")
    } finally {
        if (a) await notice(a, "generation")
    }
}
/** Encerra jobs interrompidos por uma queda: com a imagem já guardada, concluído; sem ela, falha. */
export async function settleStale(filter: { campaignId: string } & Record<string, unknown>) {
    const stale = { ...filter, status: { $in: ["running", "saving"] }, startedAt: { $lt: new Date(Date.now() - 240000) } }
    for (const job of await Jobs.find(stale)) {
        const saved = await Assets.findOne({ campaignId: filter.campaignId, generationId: String(job._id), status: "ready" })
        await Jobs.updateOne(
            { ...stale, _id: job._id },
            {
                status: saved ? "done" : "failed",
                counts: !!saved || !!job.dispatched,
                assetId: saved ? String(saved._id) : undefined,
                ...(saved ? {} : { cause: "interrupted" }),
                completedAt: new Date(),
            },
        )
    }
}
export async function history(a: Actor, key?: string) {
    const filter = {
        campaignId: a.campaignId,
        battlemap: { $exists: false },
        ...(!a.owner ? { createdBy: a.userId, memberId: a.memberId } : {}),
    }
    await settleStale(filter)
    for (const job of await Jobs.find({ ...filter, status: "queued" }).limit(50)) schedule(job)
    const jobs = await Jobs.find({ ...filter, ...(key ? { _id: key } : {}) })
        .sort({ createdAt: -1 })
        .limit(50)
    if (key && !jobs.length) throw missing()
    return key ? dto(jobs[0]) : jobs.map(dto)
}
