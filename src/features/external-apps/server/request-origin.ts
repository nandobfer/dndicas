import type { NextRequest } from "next/server"
import { withBasePath } from "@/lib/base-path"

/** Host e protocolo públicos da requisição (atrás do proxy), como em `/api/realtime/pusher-config`. */
export function publicPageOf(request: NextRequest): { hostname: string; protocol: string; origin: string } {
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim()
    const rawHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ?? request.headers.get("host") ?? request.nextUrl.host
    const protocol = forwardedProto ? `${forwardedProto}:` : request.nextUrl.protocol
    return { hostname: rawHost.split(":")[0] ?? "", protocol, origin: `${protocol}//${rawHost}` }
}

function originOf(url: string | undefined): string | null {
    if (!url) return null
    try {
        return new URL(url).origin
    } catch {
        return null
    }
}

/** Origens do próprio D&Dicas: a pública da requisição e as URLs configuradas do app. */
export function appOrigins(request: NextRequest): Set<string> {
    const configured = [process.env.NEXT_PUBLIC_APP_URL, process.env.AUTH_URL, process.env.NEXTAUTH_URL].map(originOf).filter((value): value is string => Boolean(value))
    return new Set([publicPageOf(request).origin, ...configured])
}

/**
 * Proteção CSRF das rotas que só a página `/conectar` chama (DND-82): exige `Origin` exata do D&Dicas (outra
 * origem do mesmo site, como um subdomínio, é recusada), `Sec-Fetch-Site: same-origin` quando o navegador o envia e,
 * nos POST, corpo JSON (que força o preflight CORS, que estas rotas nunca liberam). Devolve o motivo da recusa ou `null`.
 */
export function crossOriginRefusal(request: NextRequest, { requireJson }: { requireJson: boolean }): { status: number; code: string; message: string } | null {
    const fetchSite = request.headers.get("sec-fetch-site")
    const origin = request.headers.get("origin")
    if ((fetchSite && fetchSite !== "same-origin") || !origin || !appOrigins(request).has(origin)) {
        return { status: 403, code: "CROSS_ORIGIN_FORBIDDEN", message: "Abra a conexão pela página do Dungeons & Dicas." }
    }
    if (requireJson && !(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
        return { status: 415, code: "UNSUPPORTED_MEDIA_TYPE", message: "Envie os dados em JSON." }
    }
    return null
}

/** URL absoluta de uma página do D&Dicas (com o base path). */
export function absoluteAppUrl(request: NextRequest, path: string): string {
    return `${publicPageOf(request).origin}${withBasePath(path)}`
}
