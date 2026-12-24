"use client"

import { createContext, useContext, useMemo, type ReactNode } from "react"
import { storyDate } from "../../../arcs/calendar"
import type { ArcDto, ArcsDto } from "../../../arcs/dto"
import { useArcActions, type ArcActions } from "../../../hooks/useCampaignArcs"
import type { PlanRun } from "../../../hooks/useCampaignPlan"
import type { JournalMentionDto } from "../../../journal/types"
import type { Campaign } from "../../../types"
import type { PreparationNavigation } from "../preparation-navigation"

/** O que as partes da área "Arcos e tempo" leem e fazem (DND-141). */
export interface ArcsContextValue {
    campaign: Campaign
    navigation: PreparationNavigation
    data: ArcsDto
    actions: ArcActions
    editable: boolean
    /** Edita o plano, onde os arcos moram. Nulo enquanto ele carrega. */
    plan: PlanRun | null
    entries: ReadonlyMap<string, JournalMentionDto>
    arcs: ReadonlyMap<string, ArcDto>
    /** Uma hora da história, por extenso. */
    date: (hours: number) => string
}
const Context = createContext<ArcsContextValue | null>(null)

export function ArcsProvider({ campaign, navigation, data, plan, children }: Pick<ArcsContextValue, "campaign" | "navigation" | "data" | "plan"> & { children: ReactNode }) {
    const actions = useArcActions(campaign.id)
    const value = useMemo<ArcsContextValue>(
        () => ({
            campaign,
            navigation,
            data,
            plan,
            actions,
            editable: data.canEdit && campaign.status === "active",
            entries: new Map(data.entries.map((entry) => [entry.id, entry])),
            arcs: new Map(data.arcs.map((arc) => [arc.id, arc])),
            date: (hours) => storyDate(data.calendar.value, hours),
        }),
        [campaign, navigation, data, plan, actions],
    )
    return <Context.Provider value={value}>{children}</Context.Provider>
}

export function useArcs(): ArcsContextValue {
    const value = useContext(Context)
    if (!value) throw new Error("Arcos e tempo fora do contexto.")
    return value
}
