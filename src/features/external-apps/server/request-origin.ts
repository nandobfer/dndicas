import type { NextRequest } from "next/server"
import { withBasePath } from "@/lib/base-path"

/** Host e protocolo públicos da requisição (atrás do proxy), como em `/api/realtime/pusher-config`. */
export function publicPageOf(request: NextRequest): { hostname: string; protocol: string; origin: string } {
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim()
    const rawHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ?? request.headers.get("host") ?? request.nextUrl.host
    const protocol = forwardedProto ? `${forwardedProto}:` : request.nextUrl.protocol
    return { hostname: rawHost.split(":")[0] ?? "", protocol, origin: `${protocol}//${rawHost}` }
}

/** URL absoluta de uma página do D&Dicas (com o base path). */
export function absoluteAppUrl(request: NextRequest, path: string): string {
    return `${publicPageOf(request).origin}${withBasePath(path)}`
}
