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

/** Chaveiro de um provedor (`/api/ai/providers/<provedor>/keys...`), rota que a biblioteca pendura no hub. */
const KEY_RING_PATH = /\/ai\/providers\/([^/]+)\/keys(?:\/|$)/

/**
 * As rotas do chaveiro pertencem ao hub "Provedores de IA" na biblioteca, mas mexem nas chaves de UM provedor: a
 * autorização usa a definição do provedor da URL (os antigos têm chaves próprias, `integrations.ai_<provedor>.*`).
 * Provedor desconhecido: fica a definição do hub (o handler responde 404).
 */
async function keyRingOwner(request: Request, def: IntegrationDefinition): Promise<IntegrationDefinition> {
    if (def.id !== "ai_providers") return def
    const match = KEY_RING_PATH.exec(new URL(request.url).pathname)
    if (!match) return def
    const { isAiProviderId, getAiProvider } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/providers")
    const provider = decodeURIComponent(match[1]!)
    if (!isAiProviderId(provider)) return def
    const integrationId = getAiProvider(provider).integrationId
    return (getIntegrationDef(integrationId) as IntegrationDefinition | undefined) ?? ({ id: integrationId, parent: "ai_providers" } as IntegrationDefinition)
}

/** Quem age na requisição (as permissões são relidas a cada requisição), ou a recusa 401/403/404. */
export async function authorizeIntegrationRequest(request: Request, action: IntegrationAction, owner: IntegrationDefinition | null) {
    const context = await accessContext()
    if (context instanceof Response) return context
    const def = owner ? await keyRingOwner(request, owner) : null
    if (!def) return can(context.effective, CENTRAL_ACCESS_PERMISSION) ? { id: context.userId } : forbidden()
    if (canOnIntegration(context.effective, action, def)) return { id: context.userId }
    return canOnIntegration(context.effective, "view", def) ? forbidden() : notFound()
}

/** O que a pessoa pode fazer em cada integração (lista filtrada e `capabilities` do detalhe). */
export async function integrationPermissions(): Promise<IntegrationPermissionCheck> {
    const context = await accessContext()
    if (context instanceof Response) return () => false
    return (action, def) => canOnIntegration(context.effective, action, def)
}
