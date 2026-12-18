import { NextResponse, type NextRequest } from "next/server"
import { PusherService } from "@/core/realtime/pusher-service"
import { fail } from "@/lib/api/responses"
import { logApiError } from "@/lib/logger"
import { EXTERNAL_APP_AUTH_CHANNEL_PREFIX, EXTERNAL_APP_AUTH_COMPLETED_EVENT, EXTERNAL_APP_AUTH_READY_EVENT, EXTERNAL_APP_CONNECT_PATH, EXTERNAL_APP_TEXTS, CLIENT_ID_PATTERN } from "@/features/external-apps/constants"
import { findActiveExternalApp, isOriginAllowed } from "@/features/external-apps/server/apps-service"
import { absoluteAppUrl, publicPageOf } from "@/features/external-apps/server/request-origin"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** CORS só para as origens cadastradas no app (DND-82). */
function corsHeaders(origin: string | null, allowed: boolean): Record<string, string> {
    const headers: Record<string, string> = { Vary: "Origin", "Cache-Control": "no-store" }
    if (origin && allowed) {
        headers["Access-Control-Allow-Origin"] = origin
        headers["Access-Control-Allow-Methods"] = "GET, OPTIONS"
        headers["Access-Control-Allow-Headers"] = "Content-Type"
        headers["Access-Control-Max-Age"] = "600"
    }
    return headers
}

async function resolve(request: NextRequest) {
    const clientId = request.nextUrl.searchParams.get("app")?.trim() ?? ""
    const origin = request.headers.get("origin")
    const app = CLIENT_ID_PATTERN.test(clientId) ? await findActiveExternalApp(clientId) : null
    return { app, origin, allowed: app ? isOriginAllowed(app, origin) : false }
}

function withHeaders(response: Response, headers: Record<string, string>) {
    for (const [key, value] of Object.entries(headers)) response.headers.set(key, value)
    return response
}

/**
 * GET /api/external-apps/connect-config?app=<clientId> — configuração pública para o navegador do app externo:
 * Pusher do D&Dicas, prefixo do canal, eventos e a URL da página de conexão. Sem dado de usuário.
 */
export async function GET(request: NextRequest) {
    // Origem já validada: o erro do Pusher também leva o CORS, para o app ler a mensagem acionável.
    let cors = corsHeaders(request.headers.get("origin"), false)
    try {
        const { app, origin, allowed } = await resolve(request)
        if (!app) return withHeaders(fail(404, EXTERNAL_APP_TEXTS.unauthorizedDescription, "APP_NOT_AUTHORIZED"), cors)
        cors = corsHeaders(origin, allowed)
        const pusher = await PusherService.getInstance().getClientConfig(publicPageOf(request))
        const data = {
            app: { clientId: app.clientId, name: app.name },
            pusher,
            channelPrefix: EXTERNAL_APP_AUTH_CHANNEL_PREFIX,
            events: { ready: EXTERNAL_APP_AUTH_READY_EVENT, completed: EXTERNAL_APP_AUTH_COMPLETED_EVENT },
            connectUrl: absoluteAppUrl(request, EXTERNAL_APP_CONNECT_PATH),
        }
        return NextResponse.json({ success: true, data }, { headers: cors })
    } catch (error) {
        logApiError({ route: "/api/external-apps/connect-config", method: "GET", error })
        return withHeaders(fail(503, "Tempo real indisponível no Dungeons & Dicas. Tente de novo em instantes.", "REALTIME_UNAVAILABLE"), cors)
    }
}

/** Preflight: só responde com CORS para uma origem cadastrada num app ativo. */
export async function OPTIONS(request: NextRequest) {
    try {
        const { origin, allowed } = await resolve(request)
        return new NextResponse(null, { status: allowed ? 204 : 403, headers: corsHeaders(origin, allowed) })
    } catch (error) {
        logApiError({ route: "/api/external-apps/connect-config", method: "OPTIONS", error })
        return new NextResponse(null, { status: 403 })
    }
}
