"use client"

import { Globe2 } from "lucide-react"
import { GlassButton } from "@/components/ui/glass-button"
import type { Campaign } from "../../../types"
import { useCampaignJournalSubjects } from "../../../hooks/useCampaignJournal"
import { usePreparationNavigation, type PreparationNavigation } from "../preparation-navigation"
import { useSheetLinking, type LinkableSheet } from "./useSheetLinking"

interface Props {
    campaign: Campaign
    sheet: LinkableSheet
}

/** Liga uma ficha das listas ao mundo: só na central do mestre (fora dela não há consulta nem botão). */
export function SheetWorldButton(props: Props) {
    const navigation = usePreparationNavigation()
    if (!navigation || props.campaign.me.role !== "owner") return null
    return <WorldButton {...props} navigation={navigation} />
}

function WorldButton({ campaign, sheet, navigation }: Props & { navigation: PreparationNavigation }) {
    const subjects = useCampaignJournalSubjects(campaign.id, true)
    const open = (record: string) => navigation.go({ area: "mundo", record })
    const linking = useSheetLinking(campaign.id, open)
    const option = subjects.data?.find((subject) => subject.kind === sheet.kind && subject.id === sheet.id)
    if (!option) return null
    const { entry } = option
    if (entry)
        return (
            <GlassButton size="sm" variant="ghost" onClick={() => open(entry.id)} aria-label={`Ver ${sheet.name} no mundo`}>
                <Globe2 className="size-4" aria-hidden />
                Ver no mundo
            </GlassButton>
        )
    if (campaign.status !== "active") return null
    return (
        <>
            <GlassButton size="sm" variant="ghost" disabled={linking.pending} onClick={() => linking.start(sheet)} aria-label={`Adicionar ${sheet.name} ao mundo`}>
                <Globe2 className="size-4" aria-hidden />
                Adicionar ao mundo
            </GlassButton>
            {linking.dialog}
        </>
    )
}
