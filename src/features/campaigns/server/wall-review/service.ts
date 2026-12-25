import mongoose from "mongoose"
import { createHash } from "node:crypto"
import { aiEndUserOf } from "@/lib/ai/end-user"
import { DomainError } from "@/lib/api/route"
import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { jsonOf } from "../../analysis/schema"
import { nameContours, readReview, retype, WALL_REVIEW_FAILURES, WALL_REVIEW_STALE, type ApplyWalls, type EditableKind, type WallGroup, type WallReviewDto, type WallReviewFailure } from "../../barriers/review"
import { providerLimited } from "../../battlemaps/provider-limit"
import { MemberModel } from "../../models"
import { Scenes } from "../../models/scenes"
import { TableOps } from "../../models/table-operations"
import { wallReviews, type WallReviewDoc } from "../../models/wall-review"
import { missing, requireCampaignOwner } from "../access"
import { liveSceneMeter } from "../attempt-meter"
import { changed } from "../barrier-scenes"
import { writePrivateBarrier } from "../barriers"
import { holdDestinations } from "../cast/distribution/hold"
import { mayRead, type Master } from "../materials/access"
import { invalid } from "../preparation"
import { readAsset } from "../map-assets"
import { loadInspector, type Inspector } from "../scene-prep/inspect"
import { notifyPlaces } from "../scene-prep/realtime"
import { announceScene } from "../scene-notice"
import { sceneOnTable, writeLiveBarrier } from "../scene-table"
import { notifyScenes } from "../table-realtime"
import { besideRoom, mapArt, reviewScene, signatureOf } from "./context"
import { expireWallReviews } from "./expire"
import { reviewPicture } from "./picture"
import { INSTRUCTIONS, reviewPrompt } from "./prompt"

/**
 * Revisão das paredes de uma cena por IA (DND-162), pela etapa "Detecção e conferência" do agente Battlemaps. Uma chamada paga por
 * pedido, sem repetição sozinha. O resultado é uma proposta privada: só `applyWallReview` muda a cena, e só com o que o mestre marcou.
 */

const LEASE = 60_000
const BEAT = 15_000
const TIMEOUT = 180_000
const ORIGIN = "campaign-battlemap-walls"

const running = () => new DomainError(409, "As paredes já estão em revisão. Espere terminar ou pare antes de pedir outra.", "WALL_REVIEW_RUNNING")
const stale = () => new DomainError(409, "As paredes, as portas, o mapa ou a descrição do lugar mudaram depois da revisão. Nada foi aplicado. Revise de novo.", WALL_REVIEW_STALE)

class Refused extends Error {
    constructor(readonly code: WallReviewFailure | null) {
        super(code ?? "stopped")
    }
}
type Live = { controller: AbortController; done: Promise<void> }
const store = globalThis as typeof globalThis & { __campaignWallReviews?: Map<string, Live> }
const live = (store.__campaignWallReviews ??= new Map())
/** Espera as revisões deste processo terminarem. */
export const settleWallReviews = () => Promise.all([...live.values()].map((row) => row.done))

/** Só contagens e identificadores: motivos, nomes e posições nunca entram. */
async function audit(userId: string, sceneId: string, depois: Record<string, unknown>) {
    try {
        await recordAudit({ userId, entidade: "BarreiraCena", entidadeId: sceneId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ sceneId }, "Falha na auditoria da revisão de paredes")
    }
}

export async function readWallReview(master: Master, sceneId: string): Promise<WallReviewDto> {
    const { campaignId } = master
    const { graph, onTable, signature } = await reviewScene(campaignId, sceneId)
    await expireWallReviews(sceneId)
    const [doc, { available }] = await Promise.all([wallReviews().findOne({ _id: sceneId, campaignId }), loadInspector()])
    const blocked =
        master.status !== "active"
            ? "Esta campanha está arquivada."
            : !nameContours(graph).length
              ? "Esta cena não tem paredes para revisar."
              : available
                ? null
                : WALL_REVIEW_FAILURES.unavailable
    return {
        sceneId,
        blocked,
        running: doc?.job?.operation ?? null,
        failure: doc?.failure ? WALL_REVIEW_FAILURES[doc.failure] : null,
        proposal: doc?.proposal ? { id: doc.proposal.id, groups: doc.proposal.groups, stale: doc.proposal.signature !== signature, onTable } : null,
    }
}

export async function startWallReview(master: Master, sceneId: string, operation: string) {
    const { campaignId, userId } = master
    const scene = await reviewScene(campaignId, sceneId)
    const known = await wallReviews().findOne({ _id: sceneId, campaignId })
    if (known?.operations.includes(operation)) return
    if (known?.job && known.job.until > Date.now()) throw running()
    if (!nameContours(scene.graph).length) throw new DomainError(409, "Esta cena não tem paredes para revisar.")
    const { settings, available } = await loadInspector()
    if (!available) throw new DomainError(409, WALL_REVIEW_FAILURES.unavailable, "AI_UNAVAILABLE")
    const now = Date.now()
    await wallReviews().updateOne(
        { _id: sceneId, campaignId },
        { $setOnInsert: { createdBy: userId, job: null, operations: [], proposal: null, failure: null, createdAt: now, updatedAt: now } },
        { upsert: true },
    ).catch((error: { code?: number }) => {
        // Outra janela criou primeiro: a escrita abaixo decide quem revisa.
        if (error.code !== 11000) throw error
    })
    // Nenhuma outra revisão em curso, numa escrita só: dois cliques nunca pagam duas chamadas.
    const doc = await wallReviews().findOneAndUpdate(
        { _id: sceneId, campaignId, operations: { $ne: operation }, $or: [{ job: null }, { "job.until": { $lte: now } }] },
        { $set: { job: { operation, signature: scene.signature, until: now + LEASE }, proposal: null, failure: null, createdBy: userId, updatedAt: now }, $push: { operations: operation } },
        { returnDocument: "after" },
    )
    if (!doc) {
        if (await wallReviews().findOne({ _id: sceneId, campaignId, operations: operation })) return
        throw running()
    }
    const controller = new AbortController()
    const done = run(doc, settings, controller).finally(() => live.delete(operation))
    live.set(operation, { controller, done })
    await audit(userId, sceneId, { campaignId, operation, action: "revisão-pedir", walls: scene.graph.walls.length })
}

async function run(doc: WallReviewDoc, settings: Inspector, controller: AbortController) {
    const { _id, campaignId, createdBy } = doc
    const { operation, signature } = doc.job!
    const own = { _id, campaignId, "job.operation": operation }
    const sent = { value: false }
    const keep = async () => {
        const kept = await wallReviews().updateOne(own, { $set: { "job.until": Date.now() + LEASE } })
        if (!kept.matchedCount) controller.abort()
    }
    const beat = setInterval(() => void keep().catch(() => undefined), BEAT)
    try {
        const groups = await ask(doc, settings, controller.signal, sent)
        if (!(await mayRead(campaignId, createdBy))) throw new Refused("access")
        // Se a geometria, a planta ou o roteiro mudou enquanto a IA respondia, a proposta paga fica guardada e aparece como desatualizada.
        await wallReviews().updateOne(own, { $set: { proposal: { id: operation, signature, groups, createdAt: Date.now() }, job: null, failure: null, updatedAt: Date.now() } })
        logger.info({ module: ORIGIN, groups: groups.length }, "Paredes revisadas.")
    } catch (error) {
        const code = error instanceof Refused ? error.code : error instanceof DomainError ? "access" : sent.value ? "failed" : "lost"
        if (code) {
            logger.warn({ module: ORIGIN, campaignId, sceneId: _id, code, ...(error instanceof Refused ? {} : { reason: (error as Error)?.name }) }, "Paredes não revisadas.")
            // Se nem isto gravar, a posse vence e a falha aparece na próxima leitura.
            await wallReviews().updateOne(own, { $set: { job: null, failure: code, updatedAt: Date.now() } }).catch(() => undefined)
        }
    } finally {
        clearInterval(beat)
    }
    await notifyPlaces(campaignId, createdBy)
}

/** Uma chamada. Acesso, cena, geometria, planta, roteiro e posse são conferidos de novo logo antes de pagar. */
async function ask(doc: WallReviewDoc, settings: Inspector, stop: AbortSignal, sent: { value: boolean }): Promise<WallGroup[]> {
    const { _id, campaignId, createdBy } = doc
    const { operation, signature } = doc.job!
    const current = async () => {
        const scene = await reviewScene(campaignId, _id)
        if (scene.signature !== signature) throw new Refused("changed")
        return scene
    }
    const { graph, mapVersionId, plan, context } = await current()
    const contours = nameContours(graph)
    const art = await mapArt(campaignId, mapVersionId)
    const bytes = Buffer.from(await new Response(await readAsset(art.key)).arrayBuffer())
    const { art: clean, numbered, tiles } = await reviewPicture(bytes, art, contours)
    const prompt = reviewPrompt(contours, art, context)

    let refused: unknown
    const check = async () => {
        if (!(await mayRead(campaignId, createdBy))) throw new Refused("access")
        await current()
        const marked = await wallReviews().updateOne({ _id, campaignId, "job.operation": operation }, { $set: { "job.sent": true, "job.until": Date.now() + LEASE } })
        if (!marked.matchedCount) throw new Refused(null)
        sent.value = true
    }
    const image = (data: Buffer) => ({ type: "image" as const, image: data, mediaType: "image/jpeg" })
    const { generateAiText } = await import("@/lib/ai/stream")
    const text = await generateAiText({
        provider: settings.provider!,
        model: settings.model!,
        agent: settings.agent,
        variant: settings.variant,
        temperature: settings.temperature,
        maxOutputTokens: settings.maxOutputTokens,
        // As instruções da Detecção pedem coordenadas: aqui a IA só aponta trechos pelo nome.
        instructions: INSTRUCTIONS,
        prompt,
        messages: [
            {
                role: "user",
                content: [
                    { type: "text", text: prompt },
                    image(clean),
                    image(numbered),
                    ...tiles.flatMap((tile) => [{ type: "text" as const, text: tile.label }, image(tile.image)]),
                ],
            },
        ],
        title: "Revisão das paredes da cena",
        signal: AbortSignal.any([stop, AbortSignal.timeout(TIMEOUT)]),
        endUser: aiEndUserOf(createdBy),
        consumption: { origin: ORIGIN, subject: campaignId },
        consumptionKey: `wall-review:${operation}`,
        dispatch: () =>
            check().catch((error: unknown) => {
                refused = error
                throw error
            }),
    }).then(
        (result) => result.text,
        (error: unknown) => {
            // A mensagem do provedor nunca sai daqui.
            throw refused ?? new Refused(stop.aborted ? null : providerLimited(error) ? "limit" : sent.value ? "failed" : "lost")
        },
    )
    const groups = readReview(jsonOf(text), contours, plan ? besideRoom(plan) : undefined)
    if (!groups) throw new Refused("answer")
    return groups
}

/** Para só a revisão que o mestre viu. Se ela já terminou, não há o que parar; a de outra janela segue. */
export async function stopWallReview(master: Master, sceneId: string, operation: string) {
    const { campaignId, userId } = master
    // Quem diz se a chamada saiu é o documento no instante da parada.
    const stopped = await wallReviews().updateOne({ _id: sceneId, campaignId, "job.operation": operation }, [{ $set: { failure: { $cond: ["$job.sent", "stopped", null] }, job: null, updatedAt: Date.now() } }])
    if (!stopped.matchedCount) return
    live.get(operation)?.controller.abort()
    await audit(userId, sceneId, { campaignId, operation, action: "revisão-parar" })
}

export async function dismissWallReview(master: Master, sceneId: string, review: string) {
    const { campaignId } = master
    await wallReviews().updateOne({ _id: sceneId, campaignId, "proposal.id": review }, { $set: { proposal: null, updatedAt: Date.now() } })
}

/**
 * Troca o tipo dos trechos aceitos, sobre as paredes atuais da cena, com um passo de desfazer. Vale na hora se a cena está na mesa; senão,
 * fica na preparação. O que o mestre não marcou continua na proposta. Devolve a revisão da cena quando só a preparação mudou.
 */
export async function applyWallReview(master: Master, sceneId: string, operation: string, accessVersion: number, input: ApplyWalls, realUserId?: string): Promise<number | null> {
    const { campaignId, userId: actor } = master
    let onTable = false
    const attempt = mongoose.connection.transaction(async (session) => {
        const campaign = await requireCampaignOwner(campaignId, actor, session)
        const member = await MemberModel.findOne({ campaignId, userId: actor, status: "joined" }).session(session)
        if (!member) throw missing()
        if (campaign.accessVersion !== accessVersion) throw changed()
        const signature = createHash("sha256").update(JSON.stringify([actor, sceneId, "wall-review", input])).digest("hex")
        const old = await TableOps.findOne({ campaignId, operation }).session(session)
        if (old) {
            if (old.signature !== signature) throw changed()
            return { repeat: true, walls: 0, revision: old.version === -1 ? old.revision : null }
        }
        // Antes de reler: sem disputar a escrita do plano e dos trechos, uma edição confirmada depois da foto da transação passaria
        // despercebida. A planta já disputa: toda ação do Battlemaps grava a campanha, que a gravação das paredes também grava.
        await holdDestinations(campaignId, session)
        const scene = await Scenes.findOne({ _id: sceneId, campaignId }).session(session)
        const now = await reviewScene(campaignId, sceneId, session)
        const doc = await wallReviews().findOne({ _id: sceneId, campaignId, "proposal.id": input.review }, { session })
        if (!scene) throw missing()
        if (!doc?.proposal || doc.proposal.signature !== now.signature) throw stale()
        onTable = now.onTable
        if (now.onTable !== input.onTable) throw now.onTable ? sceneOnTable() : new DomainError(409, "Esta cena saiu da mesa. Confira a proposta e aplique de novo.", "SCENE_OFF_TABLE")
        const proposed = new Map(doc.proposal.groups.flatMap(({ walls, to }) => walls.map(({ id }): [string, EditableKind] => [id, to])))
        const accepted = new Map(input.walls.map((id) => [id, proposed.get(id)]))
        if ([...accepted.values()].some((to) => !to)) throw invalid()
        const graph = retype(now.graph, accepted as Map<string, EditableKind>)
        const who = { campaignId, sceneId, actor, memberId: String(member._id), ...(realUserId ? { realUserId } : {}) }
        if (now.onTable) await writeLiveBarrier({ campaign, scene, who, stamp: now.stamp, graph, operation, signature, session })
        else await writePrivateBarrier({ campaign, scene, who: { ...who, version: -1 }, cmd: { action: "replace", stamp: now.stamp, graph }, operation, signature, session })
        const groups = doc.proposal.groups.map((row) => ({ ...row, walls: row.walls.filter(({ id }) => !accepted.has(id)) })).filter((row) => row.walls.length)
        const rest = groups.length ? { ...doc.proposal, groups, signature: signatureOf(now.mapVersionId, graph, now.context) } : null
        await wallReviews().updateOne({ _id: sceneId, campaignId }, { $set: { proposal: rest, updatedAt: Date.now() } }, { session })
        return { repeat: false, walls: accepted.size, revision: now.onTable ? null : scene.revision }
    })
    const { repeat, walls, revision } = await liveSceneMeter(() => onTable)(attempt, (value) => value.repeat)
    if (repeat) return revision
    await audit(actor, sceneId, { campaignId, operation, realUserId, draft: !onTable, action: "revisão-aplicar", walls })
    await notifyScenes(campaignId, actor)
    if (onTable) await announceScene(campaignId, sceneId)
    return revision
}
