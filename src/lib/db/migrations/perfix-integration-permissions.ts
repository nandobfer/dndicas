import mongoose from "mongoose"
import { AccessAudit, AccessRole } from "@/features/perfix/server/models"

const MARK_ID = "perfix-integration-permissions"
const ACTIONS = ["view", "edit", "test", "logs", "explore"] as const
/** Provedores de IA que tinham chaves próprias antes da DND-79 (agora valem as `integrations.ai.*`). */
const LEGACY_AI_IDS = ["ai_opencode", "ai_opencode_go", "ai_gemini", "ai_anthropic", "ai_openai", "ai_deepseek", "ai_jev"] as const

/** Chave antiga → chave nova (`integrations.<id antigo>.<ação>` → `integrations.<id novo>.<ação>`). */
export const PERMISSION_RENAMES: ReadonlyMap<string, string> = new Map([
    ...ACTIONS.map((action) => [`integrations.google_auth.${action}`, `integrations.auth.${action}`] as const),
    ...LEGACY_AI_IDS.flatMap((id) => ACTIONS.map((action) => [`integrations.${id}.${action}`, `integrations.ai.${action}`] as const)),
])

/**
 * DND-79: as permissões das integrações que mudaram de id na biblioteca `@nandobfer/integracoes` passam para as chaves
 * novas, sem tirar acesso de ninguém: a "Autenticação Google" (`integrations.google_auth.*`) vira a "Autenticação"
 * (`integrations.auth.*`) e cada provedor de IA (`integrations.ai_<provedor>.*`) passa a usar as chaves da IA
 * (`integrations.ai.*`). Só ACRESCENTA (`$addToSet`). Termos e privacidade não são concedidos: ficam com o
 * administrador (`*`). Roda UMA vez (marca em `migration_marks`), com auditoria.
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
