import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { sessionRoutes, type SessionRoutesDoc } from "../../models/session-routes"
import type { RouteBrief } from "../../session-routes/dto"
import type { PlanContent } from "../../plan/types"
import { isPlain, routeScenes, targetOf } from "../../session-routes/effective"
import { chosenRoute, emptyRoute, type Route, type RouteScript } from "../../session-routes/types"
import { livedEntries } from "../plan/facts"
import { isPlayed } from "../session-prep/access"

/** Onde os caminhos ficam guardados (DND-175). Uma sessão sem nada gravado está no Planejado. */

export const routeConflict = () => new DomainError(409, "Os caminhos mudaram em outra janela. Confira como estão agora e tente de novo.", "REVISION_CONFLICT")
export const routeRunning = () => new DomainError(409, "A IA está trabalhando neste caminho. Espere terminar ou pare antes de mudar.", "ROUTE_RUNNING")

export const loadRoutes = (campaignId: string, sessionId: string, session?: ClientSession) => sessionRoutes().findOne({ _id: sessionId, campaignId }, { session })
/** O caminho que vale para a sessão. */
export const routeOf = async (campaignId: string, sessionId: string, session?: ClientSession): Promise<Route> => chosenRoute(await loadRoutes(campaignId, sessionId, session))
export const routesIn = async (campaignId: string, session?: ClientSession): Promise<Map<string, Route>> => new Map((await sessionRoutes().find({ campaignId }, { session }).toArray()).map((doc) => [doc._id, chosenRoute(doc)]))

export const freshRoutes = (campaignId: string, sessionId: string): SessionRoutesDoc => ({ _id: sessionId, campaignId, revision: 0, routes: { essential: emptyRoute(), extended: emptyRoute() }, added: [], applied: null, updatedAt: 0 })

/** Grava se ninguém mudou os caminhos desde a leitura. */
export async function storeRoutes(doc: SessionRoutesDoc, changes: Partial<Pick<SessionRoutesDoc, "routes" | "added" | "applied">>, session: ClientSession) {
    const { _id, campaignId, revision, ...state } = doc
    const next = { ...state, ...changes, updatedAt: Date.now() }
    if (!revision) {
        await sessionRoutes().insertOne({ _id, campaignId, ...next, revision: 1 }, { session })
        return
    }
    const saved = await sessionRoutes().updateOne({ _id, campaignId, revision }, { $set: next, $inc: { revision: 1 } }, { session })
    if (!saved.matchedCount) throw routeConflict()
}

/** `minutes`: a duração da noite no roteiro. Nulo: a sessão nunca saiu do roteiro como ele é. */
export const briefOf = (route: Route, script: RouteScript, minutes: number | null): RouteBrief | null =>
    isPlain(route) ? null : { key: route.key, target: targetOf(route, minutes), scenes: routeScenes(script, route).map(({ id, mode, out, minutes: planned }) => ({ id, mode, out, minutes: planned })) }

/** O caminho com que uma partida começaria agora, sem o que ele mudava em cenas já jogadas. A cópia guardada não sabe mais quais eram. */
export async function playRoute(campaignId: string, sessionId: string, content: PlanContent, session?: ClientSession): Promise<Route | undefined> {
    const route = await routeOf(campaignId, sessionId, session)
    if (isPlain(route)) return undefined
    const lived = await livedEntries(campaignId, content, session)
    const open = (id: string) => !isPlayed(content, id, lived)
    return { ...route, plan: route.plan && { ...route.plan, scenes: route.plan.scenes.filter((row) => open(row.id)) }, added: route.added.filter(open) }
}
