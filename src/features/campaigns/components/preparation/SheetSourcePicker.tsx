"use client"
import { useState } from "react"
import { GlassButton } from "@/components/ui/glass-button"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalTitle } from "@/components/ui/glass-modal"
import { CharacterSheetClientProvider } from "@/features/character-sheets/api/character-sheet-client-config"
import { useInfiniteSheets } from "@/features/character-sheets/api/character-sheets-queries"
import { SheetsList } from "@/features/character-sheets/components/sheets-list"
import { SheetsSearch } from "@/features/character-sheets/components/sheets-search"
import type { CharacterSheet } from "@/features/character-sheets/types/character-sheet.types"
import type { Campaign } from "../../types"

interface Props {
    campaign: Campaign
    title: string
    description: string
    confirmLabel: string
    pending: boolean
    choose: (sheet: CharacterSheet) => void
    close: () => void
}
function Picker({ title, description, confirmLabel, pending, choose }: Props) {
    const [search, setSearch] = useState(""),
        query = useInfiniteSheets(search)
    const [choice, select] = useState<CharacterSheet>()
    return (
        <GlassModalContent size="full" className="space-y-4">
            <GlassModalTitle>{title}</GlassModalTitle>
            <GlassModalDescription>{description}</GlassModalDescription>
            {choice ? (
                <div className="flex flex-wrap items-center gap-2">
                    <strong>{choice.name}</strong>
                    <GlassButton disabled={pending} onClick={() => select(undefined)}>
                        Voltar
                    </GlassButton>
                    <GlassButton disabled={pending} onClick={() => choose(choice)}>
                        {confirmLabel}
                    </GlassButton>
                </div>
            ) : (
                <>
                    <SheetsSearch value={search} onChange={setSearch} />
                    {query.isError ? (
                        <p role="alert">Não foi possível consultar suas fichas.</p>
                    ) : (
                        <SheetsList
                            {...query}
                            sheets={query.data?.pages.flatMap((p) => p.sheets) ?? []}
                            onSheetOpen={select}
                            showDelete={false}
                        />
                    )}
                </>
            )}
        </GlassModalContent>
    )
}

/** Escolhe uma ficha pessoal de quem está na tela para copiar para a campanha. */
export function SheetSourcePicker(props: Props) {
    const { campaign, pending, close } = props
    return (
        <GlassModal open onOpenChange={() => !pending && close()}>
            <CharacterSheetClientProvider config={{ apiBase: "/api/character-sheets", scope: ["personal", campaign.me.userId, campaign.id] }}>
                <Picker {...props} />
            </CharacterSheetClientProvider>
        </GlassModal>
    )
}
