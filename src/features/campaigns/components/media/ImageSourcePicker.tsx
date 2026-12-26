import { lazy, Suspense, useState } from "react"
import { ImageIcon } from "lucide-react"
import { GlassModal, GlassModalTitle, GlassModalContent, GlassModalDescription } from "@/components/ui/glass-modal"
import { GlassButton } from "@/components/ui/glass-button"
import { PreparationWindow } from "../table/PreparationWindow"
import { LibrarySkeleton } from "../preparation/PreparationSkeletons"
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

/** Janela de escolha de imagem (biblioteca, envio ou geração) para um destino; pode ser aberta por botão ou item de menu. */
export function ImageSourceDialog({
    campaign,
    destination,
    label = "Alterar retrato",
    close,
}: {
    campaign: Campaign
    destination: Destination
    label?: string
    close: () => void
}) {
    const library = (
        <Suspense fallback={<LibrarySkeleton withToolbar />}>
            <Library campaign={campaign} destination={destination} close={close} />
        </Suspense>
    )
    if (destination.kind === "token")
        return (
            <PreparationWindow editor title={label} close={close}>
                {library}
            </PreparationWindow>
        )
    return (
        <GlassModal
            open
            onOpenChange={(v) => {
                if (!v) close()
            }}
        >
            <GlassModalContent className="max-h-[88dvh] overflow-auto" size="lg">
                <GlassModalTitle>{label}</GlassModalTitle>
                <GlassModalDescription>
                    {destination.kind === "pregens"
                        ? "O retrato vale para as próximas escolhas. A cópia de quem já escolheu este personagem não muda."
                        : "O retrato será atualizado na ficha e em todos os tokens vinculados."}
                </GlassModalDescription>
                {library}
            </GlassModalContent>
        </GlassModal>
    )
}

export function ImageSourcePicker({
    campaign,
    to,
    label = "Alterar retrato",
    className,
}: {
    campaign: Campaign
    to: Destination
    label?: string
    className?: string
}) {
    const [initial, open] = useState<Destination>()
    return (
        <>
            <GlassButton type="button" variant="ghost" size="sm" className={className} onClick={() => open(to)}>
                {to.kind !== "token" && <ImageIcon className="size-4" aria-hidden />}
                {label}
            </GlassButton>
            {initial && <ImageSourceDialog campaign={campaign} destination={initial} label={label} close={() => open(undefined)} />}
        </>
    )
}
