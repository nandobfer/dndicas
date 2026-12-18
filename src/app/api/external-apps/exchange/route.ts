import { NextResponse, type NextRequest } from "next/server"
import { fail, ok } from "@/lib/api/responses"
import { DomainError } from "@/lib/api/route"
import { logApiError } from "@/lib/logger"
import { exchangeRequestSchema } from "@/features/external-apps/schemas"
import { exchangeExternalAppHandoff } from "@/features/external-apps/server/handoff-service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const NO_STORE = { "Cache-Control": "no-store" }

/**
 * POST /api/external-apps/exchange — troca servidor a servidor (DND-82): `Authorization: Bearer dndicas_app_…` e
 * `{ handoffToken }` → `{ userId, name, email, image }`. Sem CORS. O corpo, o token e a credencial nunca vão para
 * o log: o erro inesperado é registrado sem a requisição.
 */
export async function POST(req: NextRequest) {
    let raw: unknown
    try {
        raw = await req.json()
    } catch {
        return fail(400, "Corpo da requisição inválido", "INVALID_JSON")
    }
    const parsed = exchangeRequestSchema.safeParse(raw)
    if (!parsed.success) return fail(400, "Informe o handoffToken.", "VALIDATION_ERROR")

    try {
        const identity = await exchangeExternalAppHandoff({ authorization: req.headers.get("authorization"), handoffToken: parsed.data.handoffToken })
        return ok(identity, { headers: NO_STORE })
    } catch (error) {
        if (error instanceof DomainError) return fail(error.status, error.message, error.code)
        logApiError({ route: "/api/external-apps/exchange", method: "POST", error })
        return fail(500, "Erro interno. Tente novamente.")
    }
}

/** A troca é só servidor a servidor: preflight de navegador é recusado, sem cabeçalhos CORS. */
export function OPTIONS() {
    return new NextResponse(null, { status: 405, headers: { Allow: "POST" } })
}
