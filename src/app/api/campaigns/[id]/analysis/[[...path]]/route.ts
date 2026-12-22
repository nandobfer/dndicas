import type { NextRequest } from "next/server"
import { DomainError, parseBody, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { authorizeCall } from "@/features/campaigns/server/call/authorization"
import { missing } from "@/features/campaigns/server/access"
import { analysisCommand, reprocessAnalysis, retryAnalysis, retryCommand, startAnalysis } from "@/features/campaigns/server/analysis/commands"
import { analysisImage, commandImage, imageCommand, readReferences } from "@/features/campaigns/server/analysis/image-commands"
import { readAnalysis } from "@/features/campaigns/server/analysis/queries"

const noStore = { headers: { "Cache-Control": "private, no-store" } }

/** Análise das sessões (DND-103): `[rid]` lê; `[rid]/start`, `[rid]/retry` e `[rid]/reprocess` são do mestre.
 * Ilustrações: `[rid]/image` comanda, `[rid]/references` lista as referências e `[rid]/images/[item]/[asset]` entrega o arquivo. */
async function handle(req: NextRequest, id: string, user: string, path: string[]) {
    const [rid, action, item, asset] = path
    if (rid && action === "images" && item && asset && path.length === 4 && req.method === "GET")
        return analysisImage(id, async () => (await authorizeCall(req)).user, rid, item, asset, req.nextUrl.searchParams.has("thumbnail"))
    if (!rid || path.length > 2) throw missing()
    if (req.method === "GET" && !action) return ok(await readAnalysis(id, user, rid, req.nextUrl.searchParams.get("view") === "published"), noStore)
    if (req.method === "GET" && action === "references") return ok(await readReferences(id, user, rid), noStore)
    if (req.method !== "POST") throw missing()
    if (action === "image") {
        const body = await parseBody(req, imageCommand)
        return body.ok ? ok(await commandImage(id, user, rid, body.data), noStore) : body.response
    }
    if (action === "retry") {
        const body = await parseBody(req, retryCommand)
        return body.ok ? ok(await retryAnalysis(id, user, rid, body.data), noStore) : body.response
    }
    if (action !== "start" && action !== "reprocess") throw missing()
    const body = await parseBody(req, analysisCommand)
    if (!body.ok) return body.response
    return ok(await (action === "start" ? startAnalysis : reprocessAnalysis)(id, user, rid, body.data), noStore)
}

async function route(req: NextRequest, ctx: { params: Promise<{ id: string; path?: string[] }> }) {
    const { id, path = [] } = await ctx.params
    return withRoute(async () => {
        try {
            const { user } = await authorizeCall(req)
            return await handle(req, id, user, path)
        } catch (e) {
            if (e instanceof DomainError) throw e
            if (e instanceof Error && "code" in e && e.code === 11000) throw new DomainError(409, "A análise mudou. Atualize a página e tente novamente.")
            throw new DomainError(503, "Análise indisponível. Tente novamente.")
        }
    })(req, { params: Promise.resolve({}) })
}
export { route as GET, route as POST }
