import { integrations } from "./runtime"
import { isKeyRingPath, keyRingOwnerOf, setKeyRingOwner } from "./authorize"

/**
 * Rotas do ponto de montagem `ai` da central (`/api/ai/...`, DND-79). Antes de despachar, as operações do chaveiro
 * (`providers/<provedor>/keys...`) registram o provedor como dono da autorização, a partir dos mesmos segmentos que o
 * roteador da biblioteca usa; segmento que não é um provedor de IA responde 404 sem chegar ao handler.
 */
type Context = { params: Promise<{ path?: string[] }> }
type Handler = (request: Request, context: Context) => Promise<Response>

const base = integrations.nextHandlers("ai")
const notFound = () => Response.json({ success: false, error: "Provedor de IA não encontrado", code: "AI_PROVIDER_NOT_FOUND" }, { status: 404 })

function withKeyRingOwner(handler: Handler): Handler {
    return async (request, context) => {
        const { path = [] } = await context.params
        if (isKeyRingPath(path)) {
            const owner = await keyRingOwnerOf(path)
            if (!owner) return notFound()
            setKeyRingOwner(request, owner)
        }
        return handler(request, { params: Promise.resolve({ path }) })
    }
}

export const aiHandlers = {
    GET: withKeyRingOwner(base.GET),
    POST: withKeyRingOwner(base.POST),
    PUT: withKeyRingOwner(base.PUT),
    PATCH: withKeyRingOwner(base.PATCH),
    DELETE: withKeyRingOwner(base.DELETE),
}
