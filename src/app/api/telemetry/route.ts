import { NextResponse } from "next/server"
import { auth } from "@/core/auth/server"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { withRoute } from "@/lib/api/route"
import { APP_VERSION } from "@/lib/config/version"

/**
 * Lotes de medição do navegador (DND-108). Origem, frequência, tamanho e esquema são barreiras do SDK; a pessoa serve só ao limite
 * por minuto e não é gravada. A resposta é a do protocolo do SDK, e não `ApiResponse`: o cliente lê nela se a coleta segue ligada.
 */
export const POST = withRoute(async ({ req }) => {
    const { userId } = await auth()
    const result = await telemetry.ingest(req, { session: userId, releaseAge: ({ version }) => (version === APP_VERSION ? 0 : null) })
    return NextResponse.json("reply" in result ? result.reply : { rejection: result.rejection }, { status: result.status, headers: { "Cache-Control": "no-store" } })
})
