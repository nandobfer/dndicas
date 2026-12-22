"use client"

import { useMemo, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Button } from "@/components/ui/opex/button"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import { opexChannel } from "@/lib/pusher/channel-names"
import type { ApiResponse } from "@/lib/types/api"
import { useAuth } from "@/core/hooks/useAuth"
import { OpexPanel } from "@/features/opex-agent/components/OpexPanel"
import { OpexScopeValueProvider, type OpexChatCustomization, type OpexUiScope } from "@/features/opex-agent/components/OpexScopeProvider"
import { useOpexRealtime } from "@/features/opex-agent/hooks/useOpexSessions"
import { OpexUploadsProvider } from "@/features/opex-agent/hooks/useOpexUploads"
import { opexTabsStorageKey } from "@/features/opex-agent/scope"
import type { OpexStatusDto } from "@/features/opex-agent/types"
import { JournalMarkdownLinks } from "./journal-ui"

export const JOURNAL_AGENT_CHAT: OpexChatCustomization = {
    title: "Consultar o diário",
    description: "Pergunte sobre a campanha: o agente responde só com o que você pode ver no diário e nas sessões gravadas, citando as entradas.",
    suggestions: ["Quais missões estão ativas?", "Quem é o último NPC que conhecemos?", "Resuma o último capítulo."],
    placeholder: "Pergunte sobre a campanha…",
    files: false,
}

const agentBase = (campaignId: string) => `/campaigns/${campaignId}/journal/agent`

/**
 * Escopo do Agente Opex preso ao usuário e à campanha (DND-102): rotas em `/campaigns/{id}/journal/agent`, cache, abas e
 * conversas próprias. As conversas daqui nunca aparecem no Agente Opex global, e vice-versa.
 */
export function CampaignOpexScopeProvider({ campaignId, children }: { campaignId: string; children: ReactNode }) {
    const { userId, isLoaded } = useAuth()
    const status = useQuery({
        queryKey: ["opex-agent", "campaign-journal", campaignId, userId, "status"],
        queryFn: async () => unwrapApi((await api.get<ApiResponse<OpexStatusDto>>(`${agentBase(campaignId)}/status`)).data),
        enabled: isLoaded && Boolean(userId),
        staleTime: 30_000,
        retry: false,
    })
    const value = useMemo<OpexUiScope>(() => {
        const data = status.data
        const key = data ? `${data.ownerKey}:journal:${campaignId}` : null
        return {
            role: data?.role ?? "user",
            apiBase: agentBase(campaignId),
            http: api,
            channel: data ? opexChannel(data.ownerKey) : null,
            queryPrefix: `opex-agent:campaign-journal:${key ?? "loading"}`,
            // Abas guardadas por usuário e campanha (nunca misturadas às do Agente Opex global).
            tabsKey: `${opexTabsStorageKey(null)}:${key ?? "loading"}`,
            settingsHref: null,
            status: data,
            statusLoading: status.isLoading || !isLoaded,
            chat: JOURNAL_AGENT_CHAT,
        }
    }, [campaignId, isLoaded, status.data, status.isLoading])
    if (status.isError) {
        return (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-white/10 py-8 text-sm text-white/60" role="alert">
                {apiErrorMessage(status.error, "Não foi possível abrir o agente de consulta.")}
                <Button size="sm" variant="outline" onClick={() => void status.refetch()}>
                    Tentar de novo
                </Button>
            </div>
        )
    }
    return <OpexScopeValueProvider value={value}>{children}</OpexScopeValueProvider>
}

/** Fora do botão flutuante, a página monta o que o painel exige: a fila de arquivos e o tempo real das sessões. */
function JournalAgentPanel() {
    useOpexRealtime(true)
    return (
        <OpexUploadsProvider>
            <OpexPanel maximized={false} />
        </OpexUploadsProvider>
    )
}

/** Aba "Consultar": o painel do Agente Opex embutido, com os links das respostas abrindo o diário. */
export function JournalAgentTab({ campaignId }: { campaignId: string }) {
    return (
        <CampaignOpexScopeProvider campaignId={campaignId}>
            <JournalMarkdownLinks campaignId={campaignId}>
                <section className="h-[min(640px,75dvh)] overflow-hidden rounded-xl border border-white/10" aria-label="Consultar o diário com o Agente Opex" data-testid="journal-agent">
                    <JournalAgentPanel />
                </section>
            </JournalMarkdownLinks>
        </CampaignOpexScopeProvider>
    )
}
