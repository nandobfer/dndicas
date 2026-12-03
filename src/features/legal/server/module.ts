import mongoose from "mongoose"
import type { TermosServerOptions } from "@nandobfer/integracoes/termos/server"
import { mongooseLegalAiStore, termosAiCoreSettings } from "@nandobfer/integracoes/termos/server"
import { dbConnect } from "@/lib/db"
import { User } from "@/features/users/models/user"
import { legalStore } from "./legal-store"

/**
 * Injeções do dndicas no módulo `@nandobfer/integracoes/termos` (DND-79): as versões em `legal_versions`, o aceite no
 * usuário, os nomes de quem publicou e o Redator de termos (IA), com a configuração do agente em
 * `ai_feature_settings` (core de agentes da biblioteca) e as sessões em `legal_ai_sessions`. Auditoria:
 * `TermosPlataforma` (publicação) e `Usuario` (aceite).
 */

async function publisherNames(ids: string[]): Promise<Map<string, string>> {
    const valid = [...new Set(ids)].filter((id) => mongoose.isObjectIdOrHexString(id))
    if (!valid.length) return new Map()
    await dbConnect()
    const users = await User.find({ _id: { $in: valid } }).select({ name: 1, username: 1 }).lean()
    return new Map(users.map((user) => [String(user._id), user.name || user.username]))
}

const LEGAL_AI_CONTEXT = [
    "O app se chama DnDicas: um compêndio de regras de Dungeons & Dragons 5e em português, com fichas de personagem, campanhas narradas por IA (Agente Maddox) e um assistente (Agente Opex).",
    `Endereço público: ${(process.env.NEXT_PUBLIC_APP_URL ?? "").trim() || "(não configurado)"}.`,
].join("\n")

export const TERMOS_MODULE_OPTIONS: TermosServerOptions = {
    store: legalStore,
    publisherNames,
    auditEntity: "TermosPlataforma",
    acceptAuditEntity: "Usuario",
    ai: { store: mongooseLegalAiStore(), ...termosAiCoreSettings(), contexto: LEGAL_AI_CONTEXT },
}
