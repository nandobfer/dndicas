import { DomainError } from "@/lib/api/route"
import { requireActiveCampaign } from "../access"

/**
 * Entrada única do que é jogo: mesa, partida, combate, chamada, gravação, convite e personagem de jogador. Uma aventura (DND-146) é só
 * preparação e recusa tudo isso; a campanha arquivada, também.
 */
export function requirePlayable(campaign: { status: string; kind?: string | null }) {
    requireActiveCampaign(campaign.status)
    if (campaign.kind === "adventure") throw new DomainError(409, "Uma aventura guarda só a preparação. Crie uma campanha a partir dela para jogar.", "ADVENTURE_ONLY")
}
