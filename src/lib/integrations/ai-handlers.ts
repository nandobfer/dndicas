import { integrations } from "./runtime"
import { authorizeIntegrationRequest, isKeyRingPath, keyRingOwnerOf, setKeyRingOwner } from "./authorize"
import { LEGACY_ENV_KEY_ID, legacyEnvKeyRow, legacyEnvKeyStatus } from "./legacy-ai-keys"

/**
 * Rotas do ponto de montagem `ai` da central (`/api/ai/...`, DND-79). Antes de despachar, as operações do chaveiro
 * (`providers/<provedor>/keys...`) registram o provedor como dono da autorização, a partir dos mesmos segmentos que o
 * roteador da biblioteca usa; segmento que não é um provedor de IA responde 404 sem chegar ao handler.
 *
 * Chave do `.env` legado em uso (Gemini sem chaveiro salvo, `legacy-ai-keys.ts`): a lista do chaveiro a mostra como
 * principal e somente leitura; ações sobre ela são recusadas com 409 (depois da autorização).
 */
type Context = { params: Promise<{ path?: string[] }> }
type Handler = (request: Request, context: Context) => Promise<Response>

const base = integrations.nextHandlers("ai")
const notFound = () => Response.json({ success: false, error: "Provedor de IA não encontrado", code: "AI_PROVIDER_NOT_FOUND" }, { status: 404 })
const readOnlyKey = (envName: string | null) =>
    Response.json(
        { success: false, error: `A chave do .env (${envName ?? "variável de ambiente"}) é somente leitura: ela só muda no servidor. Cadastre uma chave para substituí-la.`, code: "AI_ENV_KEY_READ_ONLY" },
        { status: 409 },
    )

function withKeyRingOwner(handler: Handler, method: string): Handler {
    return async (request, context) => {
        const { path: raw = [] } = await context.params
        const path = raw.filter(Boolean)
        const forward = () => handler(request, { params: Promise.resolve({ path: raw }) })
        if (!isKeyRingPath(path)) return forward()
        const owner = await keyRingOwnerOf(path)
        if (!owner) return notFound()
        setKeyRingOwner(request, owner)
        const status = await legacyEnvKeyStatus(owner.id)
        if (!status.inUse) return forward()
        if (path.length > 3 && path[3] === LEGACY_ENV_KEY_ID) {
            const actor = await authorizeIntegrationRequest(request, method === "GET" ? "view" : "edit", owner)
            if (actor instanceof Response) return actor
            return readOnlyKey(status.envName)
        }
        const response = await forward()
        if (method !== "GET" || path.length !== 3 || !response.ok) return response
        const body = (await response.json()) as { data?: unknown[] }
        return Response.json({ ...body, data: [legacyEnvKeyRow(status.envName!), ...(body.data ?? [])] }, { status: response.status })
    }
}

export const aiHandlers = {
    GET: withKeyRingOwner(base.GET, "GET"),
    POST: withKeyRingOwner(base.POST, "POST"),
    PUT: withKeyRingOwner(base.PUT, "PUT"),
    PATCH: withKeyRingOwner(base.PATCH, "PATCH"),
    DELETE: withKeyRingOwner(base.DELETE, "DELETE"),
}
