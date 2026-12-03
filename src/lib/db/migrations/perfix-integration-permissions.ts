import mongoose from "mongoose"
import { AccessAudit, AccessRole } from "@/features/perfix/server/models"

const MARK_ID = "perfix-integration-permissions"
const ACTIONS = ["view", "edit", "test", "logs", "explore"] as const

/** Chave antiga → chave nova (`integrations.google_auth.<ação>` → `integrations.auth.<ação>`). */
export const PERMISSION_RENAMES: ReadonlyMap<string, string> = new Map(ACTIONS.map((action) => [`integrations.google_auth.${action}`, `integrations.auth.${action}`] as const))

/**
 * DND-79: a "Autenticação Google" (`integrations.google_auth.*`) virou a "Autenticação" da biblioteca
 * `@nandobfer/integracoes` (`integrations.auth.*`); quem tinha a antiga recebe a nova, sem tirar nada (`$addToSet`).
 *
 * Os provedores de IA antigos continuam com as próprias chaves (`integrations.ai_<provedor>.*`, ver
 * `LEGACY_AI_PROVIDER_IDS` no catálogo), então nada de IA é concedido aqui: uma concessão restrita a um provedor não
 * vira acesso aos outros nem aos agentes (`integrations.ai.*`). Termos e privacidade ficam com o administrador (`*`).
 * Roda UMA vez (marca em `migration_marks`), com auditoria.
 */
export async function migratePerfixIntegrationPermissions(): Promise<string[]> {
    const marks = mongoose.connection.collection<{ _id: string; at: Date }>("migration_marks")
    if (await marks.findOne({ _id: MARK_ID })) return []
    const roles = await AccessRole.find({ permissoes: { $in: [...PERMISSION_RENAMES.keys()] } }).select("_id permissoes").lean<{ _id: unknown; permissoes: string[] }[]>()
    const granted: { role: string; permissions: string[] }[] = []
    for (const role of roles) {
        if (role.permissoes.includes("*")) continue
        const next = [...new Set(role.permissoes.flatMap((key) => PERMISSION_RENAMES.get(key) ?? []))].filter((key) => !role.permissoes.includes(key))
        if (!next.length) continue
        const result = await AccessRole.updateOne({ _id: role._id }, { $addToSet: { permissoes: { $each: next } }, $inc: { version: 1 } })
        if (result.modifiedCount > 0) granted.push({ role: String(role._id), permissions: next })
    }
    if (granted.length > 0) await AccessAudit.create({ actorId: "system:migration", userId: "system", action: "migration.perfix-integration-permissions", targetId: "roles", after: { roles: granted } })
    await marks.updateOne({ _id: MARK_ID }, { $setOnInsert: { at: new Date() } }, { upsert: true })
    return granted.map((item) => item.role)
}
