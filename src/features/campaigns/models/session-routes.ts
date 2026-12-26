import mongoose from "mongoose"
import type { EditableRoute, RouteFailure } from "../session-routes/constants"
import type { RouteClue, RouteState } from "../session-routes/types"

/** Caminhos de duração de uma sessão (DND-175). O roteiro continua em `campaign_session_blocks`: aqui ficam só as diferenças. */
export type SessionRoutesDoc = RouteState & {
    /** A própria sessão do plano. */
    _id: string
    campaignId: string
    /** Toda mudança dos caminhos avança a revisão. */
    revision: number
    updatedAt: number
}

/** Pedido à IA sobre um caminho. Fica à parte para não disputar gravação com o que o mestre ajusta no outro. */
export type RouteRunDoc = {
    /** `sessão:caminho`. */
    _id: string
    campaignId: string
    sessionId: string
    route: EditableRoute
    createdBy: string
    job: {
        operation: string
        /** A pista para a qual se pedem saídas; nula, o caminho inteiro. */
        clueId: string | null
        /** Marcado antes de enviar. A chamada nunca é repetida sozinha. */
        sent?: boolean
        until: number
    } | null
    /** Pedidos já aceitos: repetir qualquer um deles não paga outra chamada. */
    operations: string[]
    failure: { code: RouteFailure; clueId: string | null } | null
    /** Últimas saídas que a IA deu para uma pista. */
    options: { clueId: string; rows: RouteClue[] } | null
    /** O roteiro não coube inteiro no último pedido: a IA leu os textos abreviados. */
    shortened: boolean
    updatedAt: number
}

export const sessionRoutes = () => mongoose.connection.collection<SessionRoutesDoc>("campaign_session_routes")
export const routeRuns = () => mongoose.connection.collection<RouteRunDoc>("campaign_session_route_runs")

export async function sessionRouteIndexes() {
    await Promise.all([sessionRoutes().createIndex({ campaignId: 1 }), routeRuns().createIndex({ campaignId: 1, sessionId: 1 }), routeRuns().createIndex({ "job.until": 1 }, { sparse: true })])
}
