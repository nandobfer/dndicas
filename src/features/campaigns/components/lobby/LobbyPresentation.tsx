"use client"

import { useState } from "react"
import { BookOpenText, Megaphone } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { useCampaignPresentation } from "../../hooks/useCampaignPresentation"
import type { Campaign } from "../../types"
import { AdventurePresentation } from "./AdventurePresentation"
import { LobbySection } from "./lobby-ui"
import { PresentationDialog } from "./PresentationDialog"

/** A aventura como o grupo a conhece. O mestre escreve e publica daqui; sem publicação, o jogador não vê o bloco. */
export function LobbyPresentation({ campaign }: { campaign: Campaign }) {
    const state = useCampaignPresentation(campaign)
    const { query, published, master } = state
    const [open, show] = useState(false)
    const owner = campaign.me.role === "owner"
    if (!owner && !published) return null
    const editable = !!master?.canEdit
    const status = !master || !editable ? null : published ? (master.pending ? "Há mudanças que o grupo ainda não vê." : master.outdated ? "O previsto da campanha mudou depois da publicação." : null) : master.pending ? "Você tem um rascunho que ninguém vê ainda." : null
    return (
        <LobbySection
            title="A aventura"
            icon={BookOpenText}
            actions={
                editable && (
                    <Button size="sm" variant={published ? "outline" : "default"} onClick={() => show(true)}>
                        <Megaphone aria-hidden /> {published ? "Editar apresentação" : "Apresentar a aventura"}
                    </Button>
                )
            }
        >
            {published ? (
                <AdventurePresentation presentation={published} />
            ) : query.data ? (
                <p className="text-sm text-white/70">{editable ? "Conte ao grupo do que se trata, sem entregar a história. Aparece no convite e aqui." : "Esta campanha não tem apresentação publicada."}</p>
            ) : query.isError ? (
                <ErrorState size="sm" title="Não foi possível carregar a apresentação" onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
            ) : (
                <div role="status" aria-label="Carregando a apresentação" className="space-y-2">
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-2/3" />
                </div>
            )}
            {status && <p className="text-sm text-amber-200">{status}</p>}
            {open && master && <PresentationDialog state={state} master={master} close={() => show(false)} />}
        </LobbySection>
    )
}
