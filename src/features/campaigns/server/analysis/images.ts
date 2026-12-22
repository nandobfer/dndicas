import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { deployment } from "@/lib/integrations/deployment"
import { logger } from "@/lib/logger"
import type { SessionAnalysisSettings } from "@/features/ai/session-analysis"
import type { AnalysisFailure } from "../../analysis/constants"
import type { SceneRequest } from "../../media/schema"
import { JournalEntries } from "../../models/journal"
import { Assets, Jobs } from "../../models/media"
import { Characters, Npcs } from "../../models/preparation"
import { analyses, items, stages, type AnalysisDoc, type ItemDoc, type ItemImage, type StageDoc } from "../../models/session-analysis"
import { normalizeSearch } from "../../recordings/transcript-types"
import { actor, type Actor } from "../media/access"
import { availability, requeueUnsent, reserveScene, schedule, settleStale } from "../media/generations"
import { loadCast } from "../recordings/transcription/attribution"
import { notifyAnalysis } from "./realtime"

/**
 * Ilustrações dos destaques (DND-103). Correm fora da posse da análise: a revisão libera sem esperar imagem. A operação
 * do job é fixa por geração (`analysis:<sessão>:<destaque>:<geração>`), então retomar encontra o mesmo job. O que falhou
 * antes do envio ao provedor repete sozinho; depois do envio, só com um clique do mestre, porque pode ter sido cobrado.
 */
const POLL = 3000
const LEASE = 60000
const HOUR = 3600000
const REFERENCE_BYTES = 5242880
const IMAGE_MIMES = ["image/png", "image/webp", "image/jpeg"]

const instance = () => deployment("livekit").instance
export const imageKey = (item: string) => `image:${item}`
export const isImageStage = /^image:/
export const imageOperation = (session: string, item: string, generation: number) => `analysis:${session}:${item}:${generation}`

/** Etapa zerada para a geração em vigor; a anterior, se houver, é substituída. */
export async function queueImage(sessionId: string, item: string, generation: number, session: ClientSession) {
    const doc: StageDoc = { _id: `${sessionId}:${imageKey(item)}`, session: sessionId, key: imageKey(item), instance: instance(), generation, state: "pending", attempts: 0, next: 0, updatedAt: Date.now() }
    await stages().replaceOne({ _id: doc._id }, doc, { upsert: true, session })
}

export type ReferenceOption = { id: string; name: string; kind: "character" | "npc" | "location" }
/** Referências oferecidas numa cena: retratos de personagens e NPCs ativos e imagens anexadas às entradas de Local. */
export async function referenceOptions(campaignId: string, sessionId: string): Promise<ReferenceOption[]> {
    const portrait = { campaignId, active: true, portraitKey: { $nin: [null, ""] } }
    const [cast, characters, npcs, places] = await Promise.all([
        loadCast(campaignId, sessionId),
        Characters.distinct("_id", portrait),
        Npcs.distinct("_id", portrait),
        JournalEntries.find({ campaignId, kind: "location", deletedAt: null, "draft.attachments.0": { $exists: true } })
            .select({ "draft.title": 1, "draft.attachments": 1 })
            .limit(200)
            .lean(),
    ])
    const pictured = new Set([...characters, ...npcs].map(String))
    const files = await Assets.find({ campaignId, _id: { $in: places.flatMap((p) => p.draft.attachments) }, status: "ready", mime: { $in: IMAGE_MIMES }, size: { $lte: REFERENCE_BYTES } })
        .select("_id")
        .lean()
    const usable = new Set(files.map((f) => String(f._id)))
    return [
        ...cast.characters.filter((c) => pictured.has(c.id)).map((c) => ({ id: `character:${c.id}`, name: c.label, kind: "character" as const })),
        ...cast.npcs.filter((n) => pictured.has(n.id)).map((n) => ({ id: `npc:${n.id}`, name: n.label, kind: "npc" as const })),
        ...places.flatMap((p) => p.draft.attachments.filter((id) => usable.has(id)).map((id) => ({ id, name: p.draft.title, kind: "location" as const }))),
    ]
}

/** Quem e onde a cena cita, pelo nome exato; um nome repetido fica de fora, para não ilustrar a pessoa errada. */
export function matchReferences(names: string[], options: ReferenceOption[]) {
    const wanted = new Set(names.map((name) => normalizeSearch(name).trim()).filter(Boolean))
    const matched = new Map<string, ReferenceOption[]>()
    for (const option of options) {
        const name = normalizeSearch(option.name).trim()
        if (wanted.has(name)) matched.set(name, [...(matched.get(name) ?? []), option])
    }
    return [...matched.values()]
        .flatMap((same) => (same.length === 1 || same.every((o) => o.kind === "location") ? [same[0]!.id] : []))
        .slice(0, 6)
}

/** Escolhe os primeiros destaques sem imagem até o máximo automático da sessão, na transação da etapa. */
export async function pickImages(analysis: AnalysisDoc, settings: SessionAnalysisSettings, options: ReferenceOption[], session: ClientSession) {
    const all = await items().find({ session: analysis._id, group: "highlight" }, { session }).sort({ order: 1 }).toArray()
    const free = settings.automaticImages - all.filter((item) => item.image).length
    for (const item of all.filter((i) => !i.image && i.status !== "rejected").slice(0, Math.max(0, free))) {
        const { text, names } = { ...item.machine, ...item.edit } as { text?: string; names?: string[] }
        const image: ItemImage = { generation: 1, description: String(text ?? ""), references: matchReferences(names ?? [], options), ratio: "16:9" }
        await items().updateOne({ _id: item._id }, { $set: { image, updatedAt: Date.now() } }, { session })
        await queueImage(analysis._id, item._id, image.generation, session)
    }
}

/** Uma passada sobre as ilustrações pendentes. Devolve quando a próxima vence, ou `null` se não houver nenhuma. */
export async function advanceImages(attempts: number): Promise<number | null> {
    const due = await stages()
        .find({ instance: instance(), state: "pending", next: { $lte: Date.now() } })
        .sort({ next: 1 })
        .limit(20)
        .toArray()
    await Promise.allSettled(due.map((stage) => step(stage, attempts)))
    const [first] = await stages().find({ instance: instance(), state: "pending" }).sort({ next: 1 }).limit(1).toArray()
    return first?.next ?? null
}

type Change = Partial<Pick<StageDoc, "state" | "attempts" | "next" | "code" | "model" | "usage">>
const failed = (code: AnalysisFailure): Change => ({ state: "failed", code })

async function step(stage: StageDoc, max: number) {
    const claimed = await stages().updateOne({ _id: stage._id, state: "pending", generation: stage.generation, next: stage.next }, { $set: { next: Date.now() + LEASE } })
    if (!claimed.modifiedCount) return
    const itemId = stage.key.slice("image:".length)
    const [analysis, item] = await Promise.all([analyses().findOne({ _id: stage.session }), items().findOne({ _id: itemId, session: stage.session })])
    // Destaque apagado, rejeitado ou com outra imagem pedida: esta etapa não tem mais dono.
    if (!analysis || !item?.image || item.status === "rejected" || item.image.generation !== stage.generation) {
        await stages().deleteOne({ _id: stage._id, generation: stage.generation })
        return
    }
    let change: Change
    try {
        change = await progress(analysis, item, item.image, stage, max)
    } catch (error) {
        change = await failure(analysis, error, stage, max)
    }
    const { code, ...rest } = change
    const saved = await stages().updateOne(
        { _id: stage._id, state: "pending", generation: stage.generation },
        { $set: { ...rest, ...(code ? { code } : {}), updatedAt: Date.now() }, ...(code ? {} : { $unset: { code: 1 } }) },
    )
    if (saved.matchedCount && ((change.state ?? "pending") !== stage.state || change.code !== stage.code)) await notifyAnalysis(analysis)
}

async function progress(analysis: AnalysisDoc, item: ItemDoc, image: ItemImage, stage: StageDoc, max: number): Promise<Change> {
    const a = await actor(analysis.campaignId, analysis.createdBy, null, true)
    const filter = { campaignId: a.campaignId, createdBy: a.userId, operation: imageOperation(item.session, item._id, image.generation) }
    let job = await Jobs.findOne(filter)
    if (!job) job = await reserveScene(a, filter.operation, await fit(a, image))
    else if (job.status === "queued") schedule(job)
    else if (job.status === "running" || job.status === "saving") {
        await settleStale({ campaignId: a.campaignId, _id: String(job._id) })
        job = (await Jobs.findOne(filter)) ?? job
    }
    if (job.status === "done") return job.assetId ? finish(item, image, String(job._id), job.assetId, job.model ?? undefined) : failed("internal")
    if (job.status !== "failed") return { next: Date.now() + POLL }
    if (job.dispatched) return failed("dispatched")
    // `attempts` conta as repetições; a primeira geração não entra na conta.
    if (stage.attempts + 1 >= max) return failed("internal")
    const wait = (job.completedAt?.getTime() ?? 0) + Math.min(60000, 1000 * 2 ** stage.attempts)
    if (wait > Date.now()) return { next: wait }
    await requeueUnsent(a, String(job._id))
    return { attempts: stage.attempts + 1, next: Date.now() + POLL }
}

/** O pedido usa o que o modelo atual aceita; a proporção e as referências que ele não suporta ficam de fora. */
async function fit(a: Actor, image: ItemImage): Promise<SceneRequest> {
    const config = await availability(a)
    if (!config.available || !config.ratios.length) throw new DomainError(409, "Gerador indisponível.")
    return {
        kind: "scene",
        description: image.description,
        references: config.references ? image.references : [],
        ratio: config.ratios.includes(image.ratio) ? image.ratio : config.ratios[0]!,
    }
}

async function finish(item: ItemDoc, image: ItemImage, job: string, assetId: string, model?: string): Promise<Change> {
    await items().updateOne({ _id: item._id, "image.generation": image.generation }, { $set: { "image.assetId": assetId, ...(model ? { "image.model": model } : {}), updatedAt: Date.now() } })
    const spent = await AiConsumption.findOne({ dedupKey: `campaign-image:${job}` })
        .lean()
        .catch(() => null)
    return {
        state: "done",
        ...(model ? { model } : {}),
        ...(spent ? { usage: { input: spent.inputTokens ?? 0, output: spent.outputTokens ?? 0, cost: spent.costUsd ?? null } } : {}),
    }
}

async function failure(analysis: AnalysisDoc, error: unknown, stage: StageDoc, max: number): Promise<Change> {
    const status = error instanceof DomainError ? error.status : 0
    logger.warn({ session: stage.session, stage: stage.key, status }, "Ilustração da análise pendente.")
    if (status === 429) {
        const a = await actor(analysis.campaignId, analysis.createdBy).catch(() => null)
        const next = a ? (await availability(a)).next : undefined
        return { code: "quota", next: Math.max(next ?? 0, Date.now() + (next ? 1000 : HOUR)) }
    }
    if ([400, 403, 404].includes(status)) return failed("reference")
    if (status === 409) return failed("unavailable")
    if (stage.attempts + 1 >= max) return failed("internal")
    return { attempts: stage.attempts + 1, next: Date.now() + Math.min(60000, 1000 * 2 ** stage.attempts) }
}
