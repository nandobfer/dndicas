import type { Actor } from "@/features/auth/server/actor"
import { can } from "@/features/perfix/catalog"
import { DomainError } from "@/lib/api/route"
import { userOpexScope, type OpexServerScope } from "@/features/opex-agent/server/scope"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { CAMPAIGNS_JOURNAL_AGENT_PERMISSION } from "../../journal/constants"
import { missing } from "../access"
import { loadViewer, type JournalViewer } from "./visibility"

/**
 * Leitor do diário para o Agente Opex (DND-102). Revalida, a cada uso, as permissões `campaigns.play` e
 * `campaigns.journal.agent` e o vínculo ativo com a campanha: sem permissão = 403; sem vínculo = 404 (não revela a
 * campanha). Simulação de outro usuário nunca lê o diário de alguém.
 */
export async function journalAgentViewer(campaignId: string, actor: Actor): Promise<JournalViewer> {
    if (actor.realUserId && actor.realUserId !== actor.id) throw missing()
    const permissions = new Set(actor.permissions ?? [])
    if (!can(permissions, CAMPAIGNS_PLAY_PERMISSION) || !can(permissions, CAMPAIGNS_JOURNAL_AGENT_PERMISSION)) throw new DomainError(403, "Você não tem permissão para consultar o diário com o Agente Opex.", "FORBIDDEN")
    return loadViewer(campaignId, actor.id)
}

/** Escopo do turno com a campanha em que a pessoa está: libera as ferramentas do diário. */
export async function campaignJournalScope(campaignId: string, actor: Actor): Promise<OpexServerScope> {
    const viewer = await journalAgentViewer(campaignId, actor)
    return userOpexScope(actor, { id: viewer.campaignId, memberId: viewer.memberId, owner: viewer.owner })
}

/** O vínculo do escopo continua o mesmo (o membro pode ter saído e voltado por convite: outro membro, sem as concessões antigas). */
export function sameCampaignScope(a: OpexServerScope, b: OpexServerScope): boolean {
    if (a.kind !== "user" || b.kind !== "user" || !a.campaign || !b.campaign) return false
    return a.campaign.id === b.campaign.id && a.campaign.memberId === b.campaign.memberId && a.campaign.owner === b.campaign.owner
}
