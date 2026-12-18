import { useState, useEffect, useLayoutEffect } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { GlassModal, GlassModalContent, GlassModalTitle, GlassModalDescription } from "@/components/ui/glass-modal"
import { CharacterSheetClientProvider } from "@/features/character-sheets/api/character-sheet-client-config"
import { useSheet } from "@/features/character-sheets/api/character-sheets-queries"
import { SheetForm } from "@/features/character-sheets/components/sheet-form"
import { campaignSheetClient } from "../../api/campaign-sheet-client"
import type { Campaign } from "../../types"
import type { Card } from "./CampaignCharacters"

function Editor({ id, editable }: { id: string; editable: boolean }) {
    const query = useSheet(id)
    if (!query.data) return <p>{query.isError ? "Não foi possível abrir a ficha." : "Carregando ficha…"}</p>
    const sheet = query.data as typeof query.data & { canEdit: boolean }
    return <SheetForm sheet={sheet} editMode={editable && sheet.canEdit ? "editable" : "read-only"} navigateOnSlugChange={false} />
}
export function CampaignSheetEditor({
    campaign,
    card,
    close,
    paused = false,
}: {
    campaign: Campaign
    card: Card
    close: () => void
    paused?: boolean
}) {
    const client = useQueryClient(),
        [error, report] = useState(""),
        [discard, setDiscard] = useState(false)
    const [editor] = useState(() =>
        campaignSheetClient(
            campaign,
            card._id,
            card.revision,
            report,
            () => void client.invalidateQueries({ queryKey: ["campaigns", campaign.me.userId, campaign.id, "characters"] }),
        ),
    )
    useLayoutEffect(() => editor.pause(paused || discard, card.revision), [editor, paused, discard, card.revision])
    useEffect(() => {
        editor.start()
        return () => {
            editor.stop()
            client.removeQueries({ queryKey: editor.scope })
        }
    }, [client, editor])
    useEffect(() => {
        if (!editor.busy()) void client.invalidateQueries({ queryKey: editor.scope })
    }, [client, editor, card.revision])
    const editable = campaign.status === "active"
    return (
        <GlassModal
            open
            onOpenChange={() => {
                if (discard) return
                // SheetInput só emite o texto no blur. Mantenha o editor montado até o autosave concluir.
                const active = document.activeElement
                if (active instanceof HTMLInputElement && active.dataset.sheetDraft) {
                    active.blur()
                    return
                }
                if (editor.busy() && !paused) return
                if (error || editor.busy() || editor.hasDraft()) setDiscard(true)
                else close()
            }}
        >
            <GlassModalContent size="full" className="max-w-[96vw] space-y-4">
                <GlassModalTitle>{card.name}</GlassModalTitle>
                <GlassModalDescription>
                    Ficha vinculada a {campaign.name} {editable ? "" : "· Somente leitura"}
                </GlassModalDescription>
                {paused && <p role="alert">Falha ao atualizar a campanha. Salvamento pausado. Seu rascunho foi mantido.</p>}
                {error && (
                    <p role="alert" className="sticky top-0 z-10 rounded bg-red-950 p-3 text-white">
                        {error}
                    </p>
                )}
                <div inert={paused}>
                    <CharacterSheetClientProvider config={editor.config}>
                        <Editor id={card._id} editable={editable} />
                    </CharacterSheetClientProvider>
                </div>
                <ConfirmDialog
                    open={discard}
                    onOpenChange={setDiscard}
                    title="Descartar alterações não salvas?"
                    description="Se fechar agora, as alterações que não foram salvas serão perdidas."
                    confirmLabel="Descartar e fechar"
                    variant="destructive"
                    onConfirm={() => {
                        editor.stop()
                        close()
                    }}
                />
            </GlassModalContent>
        </GlassModal>
    )
}
