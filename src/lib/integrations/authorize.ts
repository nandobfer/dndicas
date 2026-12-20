import type { IntegrationDefinition, IntegrationPermissions } from "@nandobfer/integracoes"
import type { IntegrationAction, IntegrationPermissionCheck } from "@nandobfer/integracoes/server"
import { can } from "@/features/perfix/catalog"
import type { AccessContext } from "@/features/perfix/server/access"
import { getIntegrationDef, integrationPermissionKeys } from "./catalog"

/**
 * Autorização da central de integrações (DND-79), pelo Perfix. A lista e as rotas sem dona exigem
 * `integrations.access`; cada ação numa integração exige a chave dela (`integrations.<id>.<ação>`, ou
 * `integrations.ai.*` na área de IA): revelar um campo privado exige editar; rodar uma rotina agora exige
 * `admin.access`, como antes. Sem ver a integração, o detalhe responde 404 (ela "não existe" para a pessoa).
 */

export const CENTRAL_ACCESS_PERMISSION = "integrations.access"
export const CRON_RUN_PERMISSION = "admin.access"

/**
 * Chaves da integração. As filhas criadas em tempo de execução (provedores de IA customizados, `ai_custom_<slug>`) não
 * declaram chaves: valem as da mãe ("Provedores de IA").
 */
export function permissionsOf(def: Pick<IntegrationDefinition, "id" | "permissions" | "parent">): IntegrationPermissions {
    if (def.permissions) return def.permissions
    const parent = def.parent ? getIntegrationDef(def.parent) : undefined
    return parent?.permissions ?? integrationPermissionKeys(def.id)
}

/** Chave do Perfix exigida pela ação na integração (`null`: ninguém pode). */
export function permissionFor(action: IntegrationAction, def: Pick<IntegrationDefinition, "id" | "permissions" | "parent">): string | null {
    if (action === "run") return CRON_RUN_PERMISSION
    if (def.id === 'livekit' && action === 'reveal') return null
    const permissions = permissionsOf(def)
    switch (action) {
        case "view":
            return permissions.view ?? null
        case "edit":
        case "reveal":
            return permissions.edit ?? null
        case "test":
            return permissions.test ?? permissions.view ?? null
        case "logs":
            return permissions.logs ?? permissions.view ?? null
        case "explore":
            return permissions.explore ?? null
    }
}

/** A pessoa pode fazer a ação na integração? */
export function canOnIntegration(effective: ReadonlySet<string>, action: IntegrationAction, def: Pick<IntegrationDefinition, "id" | "permissions" | "parent">): boolean {
    const key = permissionFor(action, def)
    return key !== null && can(effective, key)
}

const failure = (status: 401 | 403 | 404, error: string, code: string) => Response.json({ success: false, error, code }, { status })
const unauthorized = () => failure(401, "Faça login para continuar.", "UNAUTHORIZED")
const forbidden = () => failure(403, "Você não tem permissão para esta operação.", "FORBIDDEN")
const notFound = () => failure(404, "Integração não encontrada", "NOT_FOUND")

async function accessContext(): Promise<AccessContext | Response> {
    try {
        const { requestAccess } = await import("@/features/perfix/server/access")
        return (await requestAccess()) ?? unauthorized()
    } catch (error) {
        const status = (error as { status?: unknown } | null)?.status
        if (status === 401) return unauthorized()
        if (status === 403) return forbidden()
        throw error
    }
}

/**
 * Dono das rotas do chaveiro (`providers/<provedor>/keys...` no ponto de montagem `ai`). Elas pertencem ao hub
 * "Provedores de IA" na biblioteca, mas mexem nas chaves de UM provedor: o catch-all `/api/ai` resolve o provedor a
 * partir dos MESMOS segmentos (já decodificados) que o roteador usa para escolher o handler e registra o dono aqui,
 * pela própria `Request`; a autorização usa a definição do provedor (os antigos têm chaves próprias,
 * `integrations.ai_<provedor>.*`). Nunca há recaída para a permissão do hub.
 *
 * O mapa fica em `globalThis`, como o runtime da biblioteca: o bundler duplica este módulo entre as rotas e o
 * `instrumentation`, e o `authorize` que a biblioteca chama é o da última cópia que configurou o runtime, não
 * necessariamente a do catch-all `/api/ai` que registrou o dono. Com um mapa por cópia, o dono registrado não era
 * encontrado e todo o chaveiro respondia 403, inclusive para o administrador (`*`).
 */
const KEY_RING_OWNERS_KEY = Symbol.for("dndicas/integrations/key-ring-owners")
const keyRingStore = globalThis as typeof globalThis & { [KEY_RING_OWNERS_KEY]?: WeakMap<Request, IntegrationDefinition> }
const keyRingOwners = (keyRingStore[KEY_RING_OWNERS_KEY] ??= new WeakMap<Request, IntegrationDefinition>())

/** É uma operação do chaveiro? (`providers/<provedor>/keys` e abaixo, como o roteador compara os segmentos.) */
export function isKeyRingPath(segments: readonly string[]): boolean {
    const path = segments.filter(Boolean)
    return path.length >= 3 && path[0] === "providers" && path[2] === "keys"
}

/** Definição do provedor do chaveiro, ou `null` quando o segmento não é um provedor de IA. */
export async function keyRingOwnerOf(segments: readonly string[]): Promise<IntegrationDefinition | null> {
    const provider = segments.filter(Boolean)[1]
    const { isAiProviderId, getAiProvider } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/providers")
    if (!provider || !isAiProviderId(provider)) return null
    const integrationId = getAiProvider(provider).integrationId
    return (getIntegrationDef(integrationId) as IntegrationDefinition | undefined) ?? ({ id: integrationId, parent: "ai_providers" } as IntegrationDefinition)
}

/** Segmentos decodificados do caminho da requisição depois de `/api/ai` (como o Next entrega ao catch-all). */
function decodedSegments(request: Request): string[] {
    const segments = new URL(request.url).pathname.split("/").map((segment) => {
        try {
            return decodeURIComponent(segment)
        } catch {
            return segment
        }
    })
    const mount = segments.findIndex((segment, index) => segment === "ai" && segments[index - 1] === "api")
    return mount >= 0 ? segments.slice(mount + 1) : []
}

export function setKeyRingOwner(request: Request, owner: IntegrationDefinition): void {
    keyRingOwners.set(request, owner)
}

/** Quem age na requisição (as permissões são relidas a cada requisição), ou a recusa 401/403/404. */
export async function authorizeIntegrationRequest(request: Request, action: IntegrationAction, owner: IntegrationDefinition | null) {
    const context = await accessContext()
    if (context instanceof Response) return context
    let def = owner
    if (owner?.id === "ai_providers") {
        const keyRingOwner = keyRingOwners.get(request)
        // Operação do chaveiro sem dono resolvido (não passou pelo catch-all `/api/ai`): recusa, nunca a permissão do hub.
        if (!keyRingOwner && isKeyRingPath(decodedSegments(request))) return forbidden()
        def = keyRingOwner ?? owner
    }
    if (!def) return can(context.effective, CENTRAL_ACCESS_PERMISSION) ? { id: context.userId } : forbidden()
    if (['livekit','hocuspocus'].includes(def.id) && action === 'reveal') return notFound()
    if (canOnIntegration(context.effective, action, def)) return { id: context.userId }
    return canOnIntegration(context.effective, "view", def) ? forbidden() : notFound()
}

/** O que a pessoa pode fazer em cada integração (lista filtrada e `capabilities` do detalhe). */
export async function integrationPermissions(): Promise<IntegrationPermissionCheck> {
    const context = await accessContext()
    if (context instanceof Response) return () => false
    return (action, def) => canOnIntegration(context.effective, action, def)
}
