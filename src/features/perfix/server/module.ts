import type { PerfixRoleDto, PerfixScopeDto } from "@nandobfer/integracoes/perfix"
import type { PerfixServerOptions } from "@nandobfer/integracoes/perfix/server"
import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { catalog } from "../catalog"

/**
 * Injeções do dndicas no módulo `@nandobfer/integracoes/perfix` (DND-79): o catálogo de chaves, os perfis globais na
 * ordem da hierarquia e o perfil padrão dos novos usuários (`perfix_settings`, com as regras de antes: perfil ativo,
 * não administrador e que quem troca poderia conceder). O dndicas não tem escopos nem perfis por grupo.
 */

export const PERFIX_USER_AGENT = "dndicas"

const NO_DEFAULT_ROLE_REASON = "Escolha um perfil padrão válido para abrir os novos cadastros (tela de cadastro e primeiro login com Google)."

const toRoleDto = (role: Awaited<ReturnType<typeof import("./access").roleRows>>[number]): PerfixRoleDto => ({
    id: role.id,
    nome: role.nome,
    slug: role.slug,
    cor: role.cor || null,
    ativo: role.ativo,
    posicao: role.posicao,
    acessoTotal: role.permissoes.includes("*"),
    permissoes: role.permissoes.includes("*") ? catalog.keys.length : role.permissoes.length,
    escopos: [],
})

async function requestContext() {
    const { requireAccess } = await import("./access")
    return requireAccess("integrations.perfix.edit")
}

export const PERFIX_MODULE_OPTIONS: PerfixServerOptions = {
    permissionCount: () => catalog.keys.length,
    scopes: (): PerfixScopeDto[] => [],
    async roles() {
        await dbConnect()
        const { roleRows } = await import("./access")
        return (await roleRows()).map(toRoleDto)
    },
    groups: async () => [],
    async groupRoles() {
        throw new DomainError(404, "Não encontrado", "NOT_FOUND")
    },
    signupSettings: {
        async read() {
            await dbConnect()
            const { getSettings } = await import("./settings")
            const settings = await getSettings()
            const valid = settings.roleOptions.filter((role) => role.ativo && role.slug !== "admin" && !role.permissoes.includes("*"))
            const current = valid.find((role) => role.id === settings.defaultRoleId)
            return {
                defaultRoleId: settings.defaultRoleId,
                version: settings.version,
                roleOptions: valid.map((role) => ({ id: role.id, nome: role.nome })),
                closedReason: current ? null : NO_DEFAULT_ROLE_REASON,
            }
        },
        async update(input) {
            const { updateSettings } = await import("./settings")
            return updateSettings(await requestContext(), input)
        },
    },
    isAdministrator: (role) => role.slug === "admin" && role.ativo && role.acessoTotal,
    userAgent: PERFIX_USER_AGENT,
}
