"use client"

import { useCallback, useMemo, useState } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { createJournalNavigation, type JournalNavigationCore } from "@/features/campaign-shared/journal/navigation"
import { CAMPAIGN_JOURNAL_DEFAULT_TAB, JOURNAL_NOTE_KINDS, type CampaignJournalTab, type JournalEntryStatus, type JournalNoteKind } from "../../journal/constants"
import { isNetworkStep, NETWORK_START, parseNetwork, writeNetwork, type NetworkSpot } from "../../network/links"
import { journalHref, journalLocation, parseJournalTab, parseNoteKind, type CampaignJournalTarget } from "../../journal/links"

export type JournalStatusFilter = JournalEntryStatus | "todas"

export interface CampaignJournalNavigationState {
    tab: CampaignJournalTab
    noteKind: JournalNoteKind
    status: JournalStatusFilter
    /** Onde a pessoa está na aba "Rede" (DND-139). */
    network: NetworkSpot
}

/** Navegação do diário das campanhas (DND-102): URL na página, estado local na janela da mesa e do lobby. */
export interface CampaignJournalNavigation extends CampaignJournalNavigationState, JournalNavigationCore<CampaignJournalTarget> {
    selectTab: (tab: CampaignJournalTab) => void
    selectNoteKind: (kind: JournalNoteKind) => void
    selectStatus: (status: JournalStatusFilter) => void
    goNetwork: (next: Partial<NetworkSpot>) => void
}

const kit = createJournalNavigation<CampaignJournalNavigation, CampaignJournalTarget>(journalHref)

export const CampaignJournalNavigationProvider = kit.Provider
export const useCampaignJournalNavigation = kit.useNavigation
export const useCampaignJournalAnchor = kit.useAnchor
/** Link para um item do diário: na janela troca a aba sem sair da mesa; na página é um link comum. */
export const CampaignJournalTargetLink = kit.TargetLink

const DEFAULT_NOTE_KIND: JournalNoteKind = JOURNAL_NOTE_KINDS[0]
export const INITIAL_CAMPAIGN_JOURNAL_STATE: CampaignJournalNavigationState = { tab: CAMPAIGN_JOURNAL_DEFAULT_TAB, noteKind: DEFAULT_NOTE_KIND, status: "todas", network: NETWORK_START }

type LocalJournalState = CampaignJournalNavigationState & { anchor: string }

function atTarget(state: LocalJournalState, target: CampaignJournalTarget): LocalJournalState {
    const location = journalLocation(target)
    return { ...state, tab: location.tab, noteKind: location.noteKind ?? state.noteKind, status: "todas", anchor: location.anchor ?? "" }
}

/** Janela do diário: a cada abertura começa na aba padrão (ou no item pedido) e não mexe na URL. */
export function useLocalCampaignJournalNavigation(initial: CampaignJournalTarget | null = null): CampaignJournalNavigation {
    const [state, setState] = useState<LocalJournalState>(() => {
        const start = { ...INITIAL_CAMPAIGN_JOURNAL_STATE, anchor: "" }
        return initial ? atTarget(start, initial) : start
    })
    const go = useCallback((target: CampaignJournalTarget) => setState((current) => atTarget(current, target)), [])
    return useMemo(
        () => ({
            ...state,
            local: true,
            selectTab: (tab) => setState((current) => ({ ...current, tab, noteKind: DEFAULT_NOTE_KIND, status: "todas", anchor: "" })),
            selectNoteKind: (noteKind) => setState((current) => ({ ...current, noteKind })),
            selectStatus: (status) => setState((current) => ({ ...current, status })),
            goNetwork: (next) => setState((current) => ({ ...current, network: { ...current.network, ...next } })),
            go,
        }),
        [state, go],
    )
}

/** Página do diário: aba e filtros na URL (`?aba=`, `?tipo=`, `?situacao=` e a posição da rede), âncora no `#`. */
export function useUrlCampaignJournalNavigation(campaignId: string): CampaignJournalNavigation {
    const router = useRouter()
    const pathname = usePathname()
    const params = useSearchParams()
    return useMemo(() => {
        const navigate = (next: Record<string, string | null>) => {
            const query = new URLSearchParams(params.toString())
            for (const [key, value] of Object.entries(next)) {
                if (value === null) query.delete(key)
                else query.set(key, value)
            }
            const text = query.toString()
            router.replace(text ? `${pathname}?${text}` : pathname, { scroll: false })
        }
        return {
            local: false,
            anchor: "",
            tab: parseJournalTab(params.get("aba")),
            noteKind: parseNoteKind(params.get("tipo")) ?? DEFAULT_NOTE_KIND,
            status: (params.get("situacao") as JournalStatusFilter | null) ?? "todas",
            network: parseNetwork(new URLSearchParams(params.toString())),
            selectTab: (tab) => navigate({ aba: tab === CAMPAIGN_JOURNAL_DEFAULT_TAB ? null : tab, tipo: null, situacao: null }),
            selectNoteKind: (kind) => navigate({ tipo: kind }),
            selectStatus: (status) => navigate({ situacao: status === "todas" ? null : status }),
            // Sem ida ao servidor: o Next acompanha a History API, e a posição de agora é a da barra de endereço.
            goNetwork: (next) => {
                const query = new URLSearchParams(window.location.search)
                const before = parseNetwork(query)
                const spot = { ...before, ...next }
                const url = `${pathname}?${writeNetwork(query, spot)}`
                if (isNetworkStep(before, spot)) window.history.pushState(null, "", url)
                else window.history.replaceState(null, "", url)
            },
            go: (target) => router.push(journalHref(campaignId, target), { scroll: false }),
        }
    }, [campaignId, params, pathname, router])
}
