import type { NextRequest } from "next/server"
import { DomainError, parseBody, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { authorizeCall } from "@/features/campaigns/server/call/authorization"
import { missing } from "@/features/campaigns/server/access"
import { applyBatch, batchCommand } from "@/features/campaigns/server/analysis/apply-batch"
import { analysisCommand, reprocessAnalysis, retryAnalysis, retryCommand, startAnalysis } from "@/features/campaigns/server/analysis/commands"
import { analysisImage, commandImage, imageCommand, readReferences } from "@/features/campaigns/server/analysis/image-commands"
import { publishAnalysis, unpublishAnalysis } from "@/features/campaigns/server/analysis/publish"
import { readAnalysis, readSessions, readVersion } from "@/features/campaigns/server/analysis/queries"
import { requireOwnView } from "@/features/campaigns/server/journal/view-as"
import { addFact, factCommand, reviewCommand, reviewItems } from "@/features/campaigns/server/analysis/review"

const noStore = { headers: { "Cache-Control": "private, no-store" } }

/** Análise das sessões (DND-103): a raiz lista as publicadas; `[rid]` lê (`?version=` abre uma versão do histórico, só para o mestre); `[rid]/start`, `[rid]/retry`, `[rid]/reprocess`,
 * `[rid]/review`, `[rid]/batch` (aprova em conjunto), `[rid]/fact` (fato escrito à mão), `[rid]/publish` e `[rid]/unpublish` são do mestre.
 * Ilustrações: `[rid]/image` comanda, `[rid]/references` lista as referências e `[rid]/images/[item]/[asset]` entrega o arquivo. */
async function handle(req: NextRequest, id: string, user: string, path: string[]) {
    const [rid, action, item, asset] = path
    if (rid && action === "images" && item && asset && path.length === 4 && req.method === "GET")
        return analysisImage(id, async () => (await authorizeCall(req)).user, rid, item, asset, req.nextUrl.searchParams.has("thumbnail"))
    const as = req.nextUrl.searchParams.get("as")
    requireOwnView(req.method, as)
    if (!rid && req.method === "GET") return ok(await readSessions(id, user, as), noStore)
    if (!rid || path.length > 2) throw missing()
    const version = req.nextUrl.searchParams.get("version")
    if (req.method === "GET" && !action && version !== null) {
        if (!/^[1-9]\d{0,5}$/.test(version)) throw missing()
        return ok(await readVersion(id, user, rid, Number(version)), noStore)
    }
    if (req.method === "GET" && !action) return ok(await readAnalysis(id, user, rid, req.nextUrl.searchParams.get("view") === "published"), noStore)
    if (req.method === "GET" && action === "references") return ok(await readReferences(id, user, rid), noStore)
    if (req.method !== "POST") throw missing()
    if (action === "image") {
        const body = await parseBody(req, imageCommand)
        return body.ok ? ok(await commandImage(id, user, rid, body.data), noStore) : body.response
    }
    if (action === "review") {
        const body = await parseBody(req, reviewCommand)
        return body.ok ? ok(await reviewItems(id, user, rid, body.data), noStore) : body.response
    }
    if (action === "batch") {
        const body = await parseBody(req, batchCommand)
        return body.ok ? ok(await applyBatch(id, user, rid, body.data), noStore) : body.response
    }
    if (action === "fact") {
        const body = await parseBody(req, factCommand)
        return body.ok ? ok(await addFact(id, user, rid, body.data), noStore) : body.response
    }
    if (action === "retry") {
        const body = await parseBody(req, retryCommand)
        return body.ok ? ok(await retryAnalysis(id, user, rid, body.data), noStore) : body.response
    }
    const run = { start: startAnalysis, reprocess: reprocessAnalysis, publish: publishAnalysis, unpublish: unpublishAnalysis }[action ?? ""]
    if (!run) throw missing()
    const body = await parseBody(req, analysisCommand)
    if (!body.ok) return body.response
    return ok(await run(id, user, rid, body.data), noStore)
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
