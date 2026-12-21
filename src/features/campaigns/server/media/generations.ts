import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { campaignImageRatios, imageModelSupportsReferences } from "@/lib/ai/providers"
import { withTimeout } from "@/features/ai/server/image-runtime"
import { noLettering } from "@/features/ai/image-prompts"
import { Jobs, Assets } from "../../models/media"
import { Characters, Npcs } from "../../models/preparation"
import { requestImage, type ImageRequest, type Job } from "../../media/schema"
import { missing } from "../access"
import { asset, actor, mutate, denied, conflict, checkGeneratorAccess, type Actor } from "./access"
import { reference, store } from "./files"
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
        campaign: s.campaignLimit ?? 10,
        user: s.campaignUserLimit ?? 10,
    }
}
const day = 86400000
// Cota da mídia da campanha. Battlemaps não entram nela nem são bloqueados por ela (DND-115).
export async function quota(a: Actor, limits: { campaign: number; user: number }, session: ClientSession | null = null) {
    const all = await Jobs.find({
        campaignId: a.campaignId,
        battlemap: { $exists: false },
        analysis: { $ne: true },
        counts: true,
        createdAt: { $gt: new Date(Date.now() - day) },
    })
        .select("createdBy createdAt")
        .sort({ createdAt: 1 })
        .session(session)
        .lean()
    const mine = all.filter((j) => j.createdBy === a.userId)
    const remaining = Math.max(0, Math.min(limits.campaign - all.length, limits.user - mine.length))
    const next = Math.max(
        all[all.length - limits.campaign]?.createdAt.getTime() || 0,
        mine[mine.length - limits.user]?.createdAt.getTime() || 0,
    )
    return { remaining, next: next && limits.campaign && limits.user ? next + day : undefined }
}
export async function availability(a: Actor) {
    try {
        const s = await settings()
        return { available: true, ratios: s.ratios, references: s.references, ...(await quota(a, s)) }
    } catch {
        return { available: false, ratios: [], references: false, remaining: 0 }
    }
}
async function resolve(a: Actor, r: ImageRequest, s: ClientSession | null = null) {
    const filter = { campaignId: a.campaignId, _id: r.target, active: true }
    if (!a.owner && r.kind !== "characters") throw denied()
    const target =
        r.kind === "characters"
            ? await Characters.findOne({ ...filter, ...(!a.owner ? { memberId: a.memberId } : {}) }).session(s)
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
        } else {
            const item = await asset(a, id, s)
            if (!["image/png", "image/webp", "image/jpeg"].includes(item.mime) || item.size > 5242880)
                throw new DomainError(400, "Use referências PNG, JPEG ou WebP de até 5 MiB.")
            keys.push(item.key)
        }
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
})
export async function reserve(a: Actor, operation: string, data: unknown) {
    const input = requestImage.parse(data),
        request = JSON.stringify(input),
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
                if (!(await quota(a, config, session)).remaining) throw new DomainError(429, "Cota esgotada. Aguarde a próxima liberação.")
                return new Jobs({ ...filter, request, memberId: a.memberId, status: "queued" }).save({ session })
            })
        })())
    if (job.request !== request || job.memberId !== a.memberId) throw conflict()
    schedule(job)
    return dto(job)
}
const waiting = new Map<string, Row>()
let running = 0
export function schedule(j: Row) {
    if (j.status !== "queued") return
    waiting.set(String(j._id), j)
    drain()
}
function drain() {
    while (running < 2 && waiting.size) {
        const job = waiting.values().next().value!
        waiting.delete(String(job._id))
        running++
        void run(job)
            .catch(() => logger.warn("Falha ao processar geração da campanha"))
            .finally(() => {
                running--
                drain()
            })
    }
}
async function run(j: Row) {
    if (j.battlemap) return (await import("../battlemaps/jobs")).execute(j)
    const id = String(j._id),
        { campaignId, createdBy } = j
    if (!(await Jobs.updateOne({ _id: id, status: "queued" }, { status: "running", startedAt: new Date() })).modifiedCount) return
    let a: Actor | undefined
    try {
        const user = await actor(campaignId, createdBy, null, true)
        a = user
        if (user.memberId !== j.memberId) throw denied()
        await notice(user, "generation")
        const input = requestImage.parse(JSON.parse(j.request)),
            config = await settings()
        if (!config.ratios.includes(input.ratio) || (input.references.length && !config.references)) throw unavailable()
        const keys = await resolve(user, input)
        await checkGeneratorAccess(createdBy)
        const referenceImages = await Promise.all(keys.map(reference))
        const { generateAndStoreDndImage } = await import("@/features/ai/server/image-generator")
        await withTimeout(
            (signal) =>
                generateAndStoreDndImage({
                    userId: createdBy,
                    signal,
                    preferredAspectRatio: input.ratio,
                    referenceImages,
                    consumptionOrigin: "campaign-image",
                    consumptionSubject: `${campaignId}/${id}`,
                    prompt: [
                        input.kind === "token" ? "Arte para uma peça de RPG." : "Retrato de RPG do peito para cima, centralizado.",
                        input.description,
                        noLettering,
                    ].join("\n"),
                    privateGeneration: {
                        provider: config.provider,
                        model: config.model,
                        dedupKey: `campaign-image:${id}`,
                        dispatch: async () => {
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
                        },
                        save: async (image) => {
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
                                `Arte ${id.slice(-6)}`,
                                input.kind !== "token",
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
        const job = await Jobs.findById(id)
        if (job && job.status !== "done")
            await Jobs.updateOne({ _id: id, status: job.status }, { status: "failed", counts: !!job.dispatched, completedAt: new Date() })
        logger.warn({ generationId: id, code: err instanceof DomainError ? err.status : "generation" }, "Falha na geração de campanha")
    } finally {
        if (a) await notice(a, "generation")
    }
}
export async function history(a: Actor, key?: string) {
    const filter = {
        campaignId: a.campaignId,
        battlemap: { $exists: false },
        ...(!a.owner ? { createdBy: a.userId, memberId: a.memberId } : {}),
    }
    const stale = { ...filter, status: { $in: ["running", "saving"] }, startedAt: { $lt: new Date(Date.now() - 240000) } }
    for (const job of await Jobs.find(stale)) {
        const saved = await Assets.findOne({ campaignId: a.campaignId, generationId: String(job._id), status: "ready" })
        await Jobs.updateOne(
            { ...stale, _id: job._id },
            {
                status: saved ? "done" : "failed",
                counts: !!saved || !!job.dispatched,
                assetId: saved ? String(saved._id) : undefined,
                completedAt: new Date(),
            },
        )
    }
    for (const job of await Jobs.find({ ...filter, status: "queued" }).limit(50)) schedule(job)
    const jobs = await Jobs.find({ ...filter, ...(key ? { _id: key } : {}) })
        .sort({ createdAt: -1 })
        .limit(50)
    if (key && !jobs.length) throw missing()
    return key ? dto(jobs[0]) : jobs.map(dto)
}
