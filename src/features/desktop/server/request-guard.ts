import type { NextRequest } from "next/server"
import { crossOriginRefusal } from "@/features/external-apps/server/request-origin"
import { clientIpOf } from "@/features/opex-agent/server/rate-limit"
import { DomainError } from "@/lib/api/route"

const WINDOW_MS = 10 * 60_000
/** Inícios por IP na janela. A consulta tem espaço para várias pessoas na mesma rede. */
const LIMITS = { start: 20, status: 1_500, cancel: 60, approve: 60 } as const
const MAX_KEYS = 10_000

type Action = keyof typeof LIMITS
const store = globalThis as typeof globalThis & { __desktopLoginHits?: Map<string, { since: number; count: number }> }

/** Em memória, como o limite do Agente Opex: o app roda em processo único. */
function limit(action: Action, ip: string | null) {
    const hits = (store.__desktopLoginHits ??= new Map())
    const now = Date.now()
    const key = `${action}:${ip ?? "desconhecido"}`
    const current = hits.get(key)
    if (!current || now - current.since >= WINDOW_MS) {
        if (hits.size >= MAX_KEYS) for (const [old, hit] of hits) if (now - hit.since >= WINDOW_MS) hits.delete(old)
        hits.set(key, { since: now, count: 1 })
    } else if (++current.count > LIMITS[action]) {
        throw new DomainError(429, "Muitas tentativas de login. Aguarde alguns minutos e tente de novo.", "RATE_LIMITED")
    }
}

/** Só a página do próprio site chama estas rotas: origem exata e JSON, sem CORS. */
export function guardLogin(request: NextRequest, action: Action) {
    const refusal = crossOriginRefusal(request, { requireJson: true })
    if (refusal) throw new DomainError(refusal.status, "Abra o login pelo Dndicas Desktop.", refusal.code)
    limit(action, clientIpOf(request.headers))
}

export const NO_STORE = { headers: { "Cache-Control": "no-store" } }
