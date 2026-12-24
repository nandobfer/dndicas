/** Do resultado das ferramentas do Agente Opex para o cartão do chat (DND-144, módulo puro). */

const CARD_TOOLS: ReadonlySet<string> = new Set(["prepare_campaign_improvisation", "update_campaign_improvisation"])
const ID = /\\?"improvisacaoId\\?"\s*:\s*\\?"([a-f0-9-]{36})\\?"/i
const CAMPAIGN = /\\?"campanhaId\\?"\s*:\s*\\?"([a-f0-9]{24})\\?"/i

export interface ImprovisationRef {
    id: string
    campaignId: string
}
interface ToolCall {
    name: string
    state: string
    output?: string | null
}

export const preparesImprovisation = ({ name, state }: ToolCall) => CARD_TOOLS.has(name) && state === "running"

/** Só as identidades: a saída chega cortada no chat, e o cartão lê o conteúdo de novo no servidor. */
export function improvisationIn({ name, state, output }: ToolCall): ImprovisationRef | null {
    if (!CARD_TOOLS.has(name) || state === "running" || state === "error" || !output) return null
    const id = ID.exec(output)?.[1]
    const campaignId = CAMPAIGN.exec(output)?.[1]
    return id && campaignId ? { id: id.toLowerCase(), campaignId: campaignId.toLowerCase() } : null
}
