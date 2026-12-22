import type { Actor } from "@/features/auth/server/actor"
import { can } from "@/features/perfix/catalog"
import { DomainError } from "@/lib/api/route"
import { userOpexScope, type OpexServerScope } from "@/features/opex-agent/server/scope"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { CAMPAIGNS_JOURNAL_AGENT_PERMISSION } from "../../journal/constants"
import { loadViewer } from "./visibility"

/**
 * Escopo do agente de consulta do diário (DND-102). Revalida, a cada uso, as permissões `campaigns.play` e
 * `campaigns.journal.agent` e o vínculo ativo do usuário com a campanha. Perdeu o vínculo = 404 (não revela a sessão);
 * perdeu a permissão = 403.
 */
export async function campaignJournalScope(campaignId: string, actor: Actor): Promise<OpexServerScope> {
    const permissions = new Set(actor.permissions ?? [])
    if (!can(permissions, CAMPAIGNS_PLAY_PERMISSION) || !can(permissions, CAMPAIGNS_JOURNAL_AGENT_PERMISSION)) throw new DomainError(403, "Você não tem permissão para consultar o diário com o Agente Opex.", "FORBIDDEN")
    const viewer = await loadViewer(campaignId, actor.id).catch(() => {
        throw new DomainError(404, "Sessão não encontrada", "OPEX_SESSION_NOT_FOUND")
    })
    return userOpexScope(actor, { id: viewer.campaignId, memberId: viewer.memberId, owner: viewer.owner })
}

/** O vínculo do escopo continua o mesmo (o membro pode ter saído e voltado por convite: outro membro, sem as concessões antigas). */
export function sameCampaignScope(a: OpexServerScope, b: OpexServerScope): boolean {
    if (a.kind !== "user" || b.kind !== "user" || !a.campaign || !b.campaign) return false
    return a.campaign.id === b.campaign.id && a.campaign.memberId === b.campaign.memberId && a.campaign.owner === b.campaign.owner
}
