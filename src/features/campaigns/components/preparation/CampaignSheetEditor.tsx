import { useState, useEffect, useLayoutEffect, useContext, useRef, type ReactNode } from "react"
import { PreparationCloseGuard } from "../table/PreparationWindow"
import type { StateWriter } from "../../api/campaign-sheet-client"
import { useQueryClient } from "@tanstack/react-query"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { GlassModal, GlassModalContent, GlassModalTitle, GlassModalDescription } from "@/components/ui/glass-modal"
import { CharacterSheetClientProvider } from "@/features/character-sheets/api/character-sheet-client-config"
import { useSheet } from "@/features/character-sheets/api/character-sheets-queries"
import { SheetForm } from "@/features/character-sheets/components/sheet-form"
import { campaignSheetClient } from "../../api/campaign-sheet-client"
import type { Campaign } from "../../types"
import type { Card } from "./CampaignCharacters"

import { ImageSourcePicker } from "../media/ImageSourcePicker"
function Editor({
    id,
    editable,
    frame,
    campaign,
    applyPortrait,
}: {
    id: string
    editable: boolean
    frame?: (sheet: ReactNode) => ReactNode
    campaign: Campaign
    applyPortrait: ReturnType<typeof campaignSheetClient>["applyPortrait"]
}) {
    const query = useSheet(id)
    if (!query.data) return <p data-sheet-aside>{query.isError ? "Não foi possível abrir a ficha." : "Carregando ficha…"}</p>
    const sheet = query.data as typeof query.data & { canEdit: boolean }
    const form = (
        <SheetForm
            sheet={sheet}
            layoutMode={frame ? "desktop" : "responsive"}
            editMode={editable && sheet.canEdit ? "editable" : "read-only"}
            navigateOnSlugChange={false}
        />
    )
    return (
        <>
            {editable && sheet.canEdit && (
                <div data-sheet-aside>
                    <ImageSourcePicker
                        campaign={campaign}
                        to={{
                            kind: "characters",
                            target: id,
                            current: sheet.photo,
                            description: [sheet.name, sheet.race, sheet.class, sheet.appearance, sheet.hair, sheet.eyes, sheet.skin]
                                .filter(Boolean)
                                .join(", "),
                            apply: async (choice) => {
                                await applyPortrait(choice)
                                await query.refetch()
                            },
                        }}
                    />
                </div>
            )}
            {frame ? frame(form) : form}
        </>
    )
}
export function CampaignSheetEditor({
    campaign,
    card,
    close,
    paused = false,
    readOnly = false,
    apply,
    toolbar,
    hpBusy,
    frame,
}: {
    campaign: Campaign
    card: Pick<Card, "name" | "_id" | "revision">
    apply?: StateWriter
    toolbar?: ReactNode
    hpBusy?: boolean
    /** Área que recebe a ficha no desenho desktop, em qualquer largura. Sem ela, a ficha acompanha a tela. */
    frame?: (sheet: ReactNode) => ReactNode
    close: () => void
    paused?: boolean
    /** Só consulta, mesmo com a campanha ativa. */
    readOnly?: boolean
}) {
    const client = useQueryClient(),
        [error, report] = useState(""),
        [discard, setDiscard] = useState(false)
    const guard = useContext(PreparationCloseGuard),
        writer = useRef(apply)
    useLayoutEffect(() => {
        writer.current = apply
    })
    const [editor] = useState(() =>
        campaignSheetClient(
            campaign,
            card._id,
            card.revision,
            report,
            () => void client.invalidateQueries({ queryKey: ["campaigns", campaign.me.userId, campaign.id, "characters"] }),
            apply ? (c, r) => writer.current!(c, r) : undefined,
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
        void client.invalidateQueries({ queryKey: editor.scope })
    }, [client, editor, card.revision])
    const editable = campaign.status === "active" && !readOnly
    const requestClose = () => {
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
    }
    useLayoutEffect(() => {
        if (guard && apply) {
            guard.current = requestClose
            return () => {
                guard.current = null
            }
        }
    })
    const form = (
        <>
            {toolbar && <div data-sheet-aside>{toolbar}</div>}
            {paused && <p role="alert" data-sheet-aside>Falha ao atualizar a campanha. Salvamento pausado. Seu rascunho foi mantido.</p>}
            {error && (
                <p role="alert" data-sheet-aside className="sticky top-0 z-10 rounded bg-red-950 p-3 text-white">
                    {error}
                </p>
            )}
            <div inert={paused}>
                <CharacterSheetClientProvider config={hpBusy ? { ...editor.config, hpBusy } : editor.config}>
                    <Editor id={card._id} editable={editable} frame={frame} campaign={campaign} applyPortrait={editor.applyPortrait} />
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
        </>
    )
    if (apply) return form
    return (
        <GlassModal open onOpenChange={requestClose}>
            <GlassModalContent size="full" className="max-w-[96vw] space-y-4">
                <GlassModalTitle>{card.name}</GlassModalTitle>
                <GlassModalDescription>
                    Ficha vinculada a {campaign.name} {editable ? "" : "· Somente leitura"}
                </GlassModalDescription>
                {form}
            </GlassModalContent>
        </GlassModal>
    )
}
