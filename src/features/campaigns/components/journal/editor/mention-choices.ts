import { useMemo } from "react"
import type { UnifiedEntity } from "@/core/utils/search-core"
import { MENTION_HREF_PREFIX } from "@/features/opex-agent/mentions"
import { mentionHints } from "../../../journal/entity-visuals"
import { entryLink } from "../../../journal/links"
import type { JournalMentionDto, JournalMentionOption } from "../../../journal/types"
import { useMentionSearch } from "../../../hooks/useJournalMentions"

/** Uma opção da busca de menções: o que entra no texto e o que ajuda a distinguir homônimos. */
export interface MentionChoice {
    href: string
    label: string
    hint: string
    /** Entrada da campanha; ausente nas do catálogo. */
    mention?: JournalMentionDto
    /** Tipo no catálogo. */
    type?: string
    /** Miniatura no catálogo. */
    image?: string
}

export const fromCampaign = (options: readonly JournalMentionOption[]): MentionChoice[] => {
    const hints = mentionHints(options)
    return options.map(({ alias, ...mention }, index) => ({ href: entryLink(mention.kind, mention.id), label: mention.title, hint: [alias && `“${alias}”`, hints[index]].filter(Boolean).join(" · "), mention }))
}

const fromCatalog = (entity: UnifiedEntity): MentionChoice => ({
    href: `${MENTION_HREF_PREFIX}${encodeURIComponent(entity.type)}:${encodeURIComponent(entity.id || entity._id || "")}`,
    label: entity.label || entity.name,
    hint: entity.source ?? "",
    type: entity.type,
    ...(entity.image ? { image: entity.image } : {}),
})

export function useMentionChoices(campaignId: string, term: string) {
    const { query, campaign, catalog, stale } = useMentionSearch(campaignId, term)
    const own = useMemo(() => fromCampaign(campaign.data ?? []), [campaign.data])
    const others = useMemo(() => (query ? (catalog.data ?? []).map(fromCatalog) : []), [catalog.data, query])
    return { query, campaign: { choices: own, stale: stale.campaign, loading: campaign.isLoading, error: campaign.isError, retry: () => void campaign.refetch() }, catalog: { choices: others, stale: stale.catalog, loading: catalog.isLoading, error: catalog.isError, retry: () => void catalog.refetch() } }
}
