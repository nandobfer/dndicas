import type { IaServerHooks } from "@nandobfer/integracoes/ia/server"
import { AI_SYSTEM_END_USER } from "@/lib/ai/end-user"

/**
 * Ganchos do `/ia` da biblioteca registrados pelo `runtime.ts` (a chamada a `configureIaServer` substitui todos de uma
 * vez, por isso ficam juntos aqui):
 *
 * - `customProviderUsages`: onde cada provedor customizado é usado (confirmação da exclusão), os agentes que o escolheram;
 * - `endUserId` (DND-80): usuário final das gerações SEM `endUser` — rotinas, migrações, o teste de agentes da biblioteca
 *   e o Entender com IA sem login — usam o id fixo de sistema. As gerações em nome de um usuário passam `endUser`
 *   (`src/lib/ai/end-user.ts`), que vence o gancho.
 */
export const appIaServerHooks: IaServerHooks = {
    customProviderUsages: async (providerId) => (await import("@/features/ai/server/custom-provider-usages")).customProviderUsages(providerId),
    endUserId: () => AI_SYSTEM_END_USER,
}
