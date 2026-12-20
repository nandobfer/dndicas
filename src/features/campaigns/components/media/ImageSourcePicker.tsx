import { lazy, Suspense, useState } from "react"
import { GlassModal, GlassModalTitle, GlassModalContent, GlassModalDescription } from "@/components/ui/glass-modal"
import { GlassButton } from "@/components/ui/glass-button"
import { PreparationWindow } from "../table/PreparationWindow"
import type { Campaign } from "../../types"
import type { ImageRequest, Selection } from "../../media/schema"
export const Library = lazy(() => import("@/features/campaigns/components/media/CampaignMediaLibrary"))
export type Destination = {
    kind: ImageRequest["kind"]
    target?: string
    draftId?: string
    current?: string | null
    description: string
    apply?: (choice: Selection) => Promise<unknown>
    token?: (id: string, name: string, image: string, framing?: Selection["framing"]) => void
    replacement?: import("../../tokens/schema").View
}
export function ImageSourcePicker({ campaign, to, label = "Alterar retrato" }: { campaign: Campaign; to: Destination; label?: string }) {
    const [initial, open] = useState<Destination>()
    if (to.kind === "token")
        return (
            <>
                <GlassButton type="button" variant="ghost" onClick={() => open(to)}>
                    {label}
                </GlassButton>
                {initial && (
                    <PreparationWindow editor title={label} close={() => open(undefined)}>
                        <Suspense fallback="Carregando biblioteca…">
                            <Library campaign={campaign} destination={initial} close={() => open(undefined)} />
                        </Suspense>
                    </PreparationWindow>
                )}
            </>
        )
    return (
        <>
            <GlassButton type="button" variant="ghost" onClick={() => open(to)}>
                {label}
            </GlassButton>
            {initial && (
                <GlassModal
                    open
                    onOpenChange={(v) => {
                        if (!v) open(undefined)
                    }}
                >
                    <GlassModalContent className="max-h-[88dvh] overflow-auto" size="lg">
                        <GlassModalTitle>{label}</GlassModalTitle>
                        <GlassModalDescription>
                            {initial.kind === "token"
                                ? "A imagem só será usada após sua confirmação."
                                : "O retrato será atualizado na ficha e em todos os tokens vinculados."}
                        </GlassModalDescription>
                        <Suspense fallback="Carregando biblioteca…">
                            <Library campaign={campaign} destination={initial} close={() => open(undefined)} />
                        </Suspense>
                    </GlassModalContent>
                </GlassModal>
            )}
        </>
    )
}
