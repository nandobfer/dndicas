import { randomUUID } from "node:crypto"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { routeRuns, type RouteRunDoc } from "../../models/session-routes"
import { proposedPlan } from "../../session-routes/apply"
import { CLUE_LOCKED, ROUTE_FAILURES, type EditableRoute, type RouteFailure } from "../../session-routes/constants"
import { checkRoute } from "../../session-routes/check"
import { cluesOf } from "../../session-routes/effective"
import type { ClueOptionsInput, RouteStartInput } from "../../session-routes/schema"
import type { RouteIssue } from "../../session-routes/types"
import { ownerTransaction } from "../journal/entries"
import { mayRead, type Master } from "../materials/access"
import { countRequest, countRouteIssues, runEnded, runsCancelled } from "../preparation-telemetry"
import { livedSession } from "../session-prep/access"
import { announce } from "../session-prep/commands"
import { notifyPreps } from "../session-prep/realtime"
import { payStage } from "../structure/ai"
import { settleBudget } from "../structure/capacity"
import { LostLease, StageError } from "../structure/job"
import { routeRunning, storeRoutes } from "./access"
import { checkInputOf, loadRouteContext } from "./context"
import { inputOf } from "./input"
import { clueOutput, clueRequest, fittedRequest, optionsOf, planOf, routeOutput } from "./prompts"

/**
 * Propostas de caminho com IA (DND-175): uma chamada por pedido do mestre, sem fila e sem retomada, como nas saídas dos encontros. O que
 * ela escreve é só proposta: usar um caminho é sempre decisão do mestre.
 */
const ORIGIN = "campaign-routes"
const LEASE = 60_000
const BEAT = 15_000
/** Pedidos lembrados por caminho. */
const KEPT = 20

type Live = { controller: AbortController; done: Promise<void> }
const store = globalThis as typeof globalThis & { __campaignRouteDrafts?: Map<string, Live> }
const live = (store.__campaignRouteDrafts ??= new Map())
/** Espera as propostas deste processo terminarem. */
export const settleRoutes = () => Promise.all([...live.values()].map((row) => row.done))

interface Request {
    master: Master
    sessionId: string
    route: EditableRoute
    operation: string
    /** Nulo, o caminho inteiro. */
    clueId: string | null
    minutes: number | null
}

async function start(request: Request) {
    const { master, sessionId, route, operation, clueId } = request
    const { campaignId, userId } = master
    const _id = `${sessionId}:${route}`
    const { script, happened } = await loadRouteContext(campaignId, sessionId)
    if (happened) throw livedSession()
    if (!script.scenes.length) throw new DomainError(400, "Escreva as cenas da sessão antes de pedir um caminho.", "ROUTE_EMPTY")
    const clue = clueId ? cluesOf(script.blocks).find((block) => block.id === clueId) : null
    if (clue === undefined) throw new DomainError(404, "Esta pista não está mais no roteiro.", "NOT_FOUND")
    if (clue?.locked) throw new DomainError(400, CLUE_LOCKED, "CLUE_LOCKED")
    await expireRoutes(sessionId)
    const known = await routeRuns().findOne({ _id, campaignId })
    if (known?.operations.includes(operation)) return
    if (known?.job) throw routeRunning()
    const { settings } = await loadCampaignStructurer()
    if (!(await structurerAvailability(settings)).available) throw new DomainError(409, ROUTE_FAILURES.unavailable, "AI_UNAVAILABLE")
    // Nenhum outro em curso, numa escrita só: dois cliques nunca pagam duas chamadas.
    const claimed = await routeRuns()
        .updateOne(
            { _id, campaignId, job: null, operations: { $ne: operation } },
            {
                $set: { job: { operation, clueId, until: Date.now() + LEASE }, failure: null, createdBy: userId, updatedAt: Date.now() },
                $setOnInsert: { sessionId, route, options: null, shortened: false },
                $push: { operations: { $each: [operation], $slice: -KEPT } },
            },
            { upsert: true },
        )
        .catch((error: { code?: number }) => {
            if (error.code === 11000) return null
            throw error
        })
    if (!claimed) {
        if (await routeRuns().findOne({ _id, campaignId, operations: operation })) return
        throw routeRunning()
    }
    countRequest("route.run", 1)
    const controller = new AbortController()
    const done = run(request, settings, controller).finally(() => live.delete(operation))
    live.set(operation, { controller, done })
    await announce(master, sessionId, clueId ? "caminho-pista-gerar" : "caminho-gerar", { route })
}
export const startRoute = (master: Master, sessionId: string, { route, minutes, operation }: RouteStartInput) => start({ master, sessionId, route, operation, minutes, clueId: null })
export const startClueOptions = (master: Master, sessionId: string, { route, clueId, operation }: ClueOptionsInput) => start({ master, sessionId, route, operation, minutes: null, clueId })

const failureOf = (error: unknown): RouteFailure => {
    if (error instanceof DomainError) return "access"
    if (!(error instanceof StageError)) return "failed"
    return error.code === "length" ? "invalid" : error.code in ROUTE_FAILURES ? (error.code as RouteFailure) : "failed"
}

async function run(request: Request, settings: CampaignStructurerSettings, controller: AbortController) {
    const { master, sessionId, route, operation, clueId, minutes } = request
    const { campaignId, userId } = master
    const _id = `${sessionId}:${route}`
    const own = { _id, campaignId, "job.operation": operation }
    const measure = { metered: { round: operation, at: Date.now() } }
    const keep = async () => {
        const kept = await routeRuns().updateOne(own, { $set: { "job.until": Date.now() + LEASE } })
        if (!kept.matchedCount) controller.abort()
        return kept.matchedCount > 0
    }
    const beat = setInterval(() => void keep().catch(() => undefined), BEAT)
    try {
        const [input, budget] = await Promise.all([inputOf(master, sessionId, route, minutes), settleBudget(undefined, settings)])
        const job = {
            campaignId,
            ownerId: userId,
            settings,
            signal: controller.signal,
            origin: ORIGIN,
            keyOf: (_stage: string, hash: string) => `route:${_id}:${operation}:${hash}`,
            owns: keep,
            sending: async () => {
                if (!(await routeRuns().updateOne(own, { $set: { "job.sent": true, "job.until": Date.now() + LEASE } })).matchedCount) throw new LostLease()
            },
            settled: async () => undefined,
        } as const
        const own_ = settings.structurer.instructions
        const ended = (set: Partial<RouteRunDoc>) => ({ $set: { job: null, failure: null, updatedAt: Date.now(), ...set } })
        if (clueId) {
            const { request: asked } = clueRequest(own_, input, clueId, budget)
            const rows = optionsOf(await payStage(job, "route-clue", clueOutput, asked), input, clueId)
            if (!rows.length) throw new StageError("invalid")
            if (!(await mayRead(campaignId, userId))) throw new StageError("access", true)
            if (!(await routeRuns().updateOne(own, ended({ options: { clueId, rows } }))).matchedCount) throw new LostLease()
        } else {
            const { request: asked, shortened } = fittedRequest(own_, input, budget)
            const proposal = planOf(await payStage(job, `route-${route}`, routeOutput, asked), input, randomUUID)
            if (!(await mayRead(campaignId, userId))) throw new StageError("access", true)
            const issues = await ownerTransaction(campaignId, userId, async (_viewer, session): Promise<RouteIssue[]> => {
                if (!(await routeRuns().updateOne(own, ended({ options: null, shortened }), { session })).matchedCount) throw new LostLease()
                // O roteiro e as travas de agora: o mestre pode ter mexido neles enquanto a IA respondia.
                const context = await loadRouteContext(campaignId, sessionId, session)
                const { doc, script, happened } = context
                if (happened) throw livedSession()
                const plan = proposedPlan(doc.routes[route], proposal, script, route, doc.added)
                await storeRoutes(doc, { routes: { ...doc.routes, [route]: plan } }, session)
                return checkRoute(checkInputOf(context), { key: route, plan, added: doc.added })
            })
            countRouteIssues(issues)
        }
        runEnded("route.run", measure, "ok")
    } catch (error) {
        // Parada pelo mestre ou já vencida: quem a encerrou gravou e contou o desfecho.
        if (!(error instanceof LostLease) && !controller.signal.aborted) {
            const code = failureOf(error)
            logger.warn({ module: ORIGIN, campaignId, sessionId, code, ...(code === "failed" ? { reason: (error as Error)?.name } : {}) }, "Caminho da sessão não preparado.")
            // Se nem isto gravar, a posse vence e a falha aparece na próxima leitura.
            const saved = await routeRuns().updateOne(own, { $set: { job: null, failure: { code, clueId }, updatedAt: Date.now() } }).catch(() => undefined)
            if (saved?.matchedCount) runEnded("route.run", measure, "error", code)
        }
    } finally {
        clearInterval(beat)
    }
    await notifyPreps(campaignId, userId)
}

/** Para só o pedido que o mestre viu. Se ele já terminou, não há o que parar. */
export async function stopRoute(master: Master, sessionId: string, operation: string) {
    const stopped = await routeRuns().updateOne({ campaignId: master.campaignId, sessionId, "job.operation": operation }, { $set: { job: null, failure: null, updatedAt: Date.now() } })
    if (!stopped.matchedCount) return
    runsCancelled("route.run")
    live.get(operation)?.controller.abort()
    await announce(master, sessionId, "caminho-parar")
}

/** Pedido cuja posse venceu: o processo caiu, e a chamada pode ter sido cobrada. Vira falha, e só o mestre pede outro. */
export async function expireRoutes(sessionId?: string): Promise<number> {
    const late = await routeRuns().find({ ...(sessionId ? { sessionId } : {}), "job.until": { $lte: Date.now() } }).toArray()
    let ended = 0
    for (const { _id, job } of late) {
        const { modifiedCount } = await routeRuns().updateOne({ _id, "job.operation": job!.operation, "job.until": { $lte: Date.now() } }, { $set: { job: null, failure: { code: "interrupted", clueId: job!.clueId }, updatedAt: Date.now() } })
        if (!modifiedCount) continue
        ended++
        runEnded("route.run", {}, "error", "interrupted")
    }
    return ended
}
