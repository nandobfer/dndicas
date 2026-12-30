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
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import type { PregenBrief } from "../../pregens/types"
import { hasBrief, PregenBriefForm, PregenBriefView, type BriefBlock } from "./pregens/PregenBrief"
import { useExposure } from "./pregens/useExposure"

type SheetKind = "characters" | "pregens"
const READERS: { value: BriefBlock; label: string; hint: string }[] = [
    { value: "public", label: "Todos veem", hint: "Quem vê o personagem lê isto e a ficha inteira, inclusive a história e as anotações." },
    { value: "holder", label: "Só quem jogar", hint: "Só chega a quem escolher o personagem. Quem já o escolheu não recebe as mudanças." },
    { value: "master", label: "Só você", hint: "Nenhum jogador recebe, nem quem escolher o personagem." },
]
function Editor({
    id,
    editable,
    frame,
    campaign,
    applyPortrait,
    saveBrief,
    keepBrief,
    kind,
    opened,
}: {
    kind: SheetKind
    saveBrief: ReturnType<typeof campaignSheetClient>["saveBrief"]
    keepBrief: ReturnType<typeof campaignSheetClient>["keepBrief"]
    opened?: (error?: unknown) => void
    id: string
    editable: boolean
    frame?: (sheet: ReactNode) => ReactNode
    campaign: Campaign
    applyPortrait: ReturnType<typeof campaignSheetClient>["applyPortrait"]
}) {
    const query = useSheet(id),
        { guard, dialog } = useExposure(),
        [reader, read] = useState<BriefBlock>("public"),
        [typed, setTyped] = useState<Partial<PregenBrief>>({})
    const shown = !!query.data,
        { error } = query
    useEffect(() => {
        if (shown) opened?.()
        else if (error) opened?.(error)
    }, [shown, error, opened])
    const unsaved = Object.values(typed).some(Boolean)
    useEffect(() => keepBrief(unsaved), [keepBrief, unsaved])
    if (!query.data) return <p data-sheet-aside>{query.isError ? "Não foi possível abrir a ficha." : "Carregando ficha…"}</p>
    const sheet = query.data as typeof query.data & { canEdit: boolean; brief?: PregenBrief | null }
    const brief = sheet.brief ?? null,
        writes = editable && sheet.canEdit && campaign.me.role === "owner"
    const save = async (patch: Parameters<typeof saveBrief>[0]) => {
        await saveBrief(patch)
        await query.refetch()
    }
    const briefForm = (block: BriefBlock) => (
        <PregenBriefForm key={block} brief={brief} block={block} typed={typed[block]} onTyped={(update) => setTyped((now) => ({ ...now, [block]: update(now[block]) }))} save={save} />
    )
    const form = (
        <SheetForm
            sheet={sheet}
            layoutMode={frame ? "desktop" : "responsive"}
            editMode={editable && sheet.canEdit ? "editable" : "read-only"}
            navigateOnSlugChange={false}
        />
    )
    const body = (
        <>
            {editable && sheet.canEdit && (
                <div data-sheet-aside>
                    <ImageSourcePicker
                        campaign={campaign}
                        to={{
                            kind,
                            target: id,
                            current: sheet.photo,
                            description: [sheet.name, sheet.race, sheet.class, sheet.appearance, sheet.hair, sheet.eyes, sheet.skin]
                                .filter(Boolean)
                                .join(", "),
                            apply: async (choice) => {
                                await guard((confirmed) => applyPortrait(choice, confirmed))
                                await query.refetch()
                            },
                        }}
                    />
                    {dialog}
                </div>
            )}
            {frame ? frame(form) : form}
        </>
    )
    // No banco, o mestre separa o que cada um lê. Fora dele, o guia vem junto da ficha de quem joga.
    if (kind === "pregens" && writes)
        return (
            <>
                <div data-sheet-aside className="space-y-2">
                    <OptionTabs aria-label="Quem lê" options={READERS} value={reader} onChange={read} />
                    <p className="text-sm text-white/60">{READERS.find(({ value }) => value === reader)!.hint}</p>
                    {briefForm(reader)}
                </div>
                <div hidden={reader !== "public"} className="space-y-4">
                    {body}
                </div>
            </>
        )
    const blocks = (["public", "holder"] as const).filter((block) => hasBrief(brief, block))
    return (
        <>
            {brief && blocks.length > 0 && (
                <details data-sheet-aside open={!frame || undefined} className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                    <summary className="cursor-pointer text-sm font-semibold text-white">{blocks.includes("holder") ? "Guia do personagem" : "Sobre o personagem"}</summary>
                    <div className="mt-3 space-y-4">
                        {writes ? blocks.map(briefForm) : <PregenBriefView brief={brief} blocks={blocks} />}
                    </div>
                </details>
            )}
            {body}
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
    kind = "characters",
    description,
    opened,
}: {
    /** `pregens`: a ficha é um modelo do banco de personagens preparados. */
    kind?: SheetKind
    /** Abaixo do nome, no lugar do vínculo com a campanha. */
    description?: ReactNode
    /** A ficha apareceu, ou não pôde ser aberta. */
    opened?: (error?: unknown) => void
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
        /** O fechamento à espera de a pessoa descartar o rascunho. */
        [discard, setDiscard] = useState<(() => void) | null>(null)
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
            () => void client.invalidateQueries({ queryKey: ["campaigns", campaign.me.userId, campaign.id, kind] }),
            apply ? (c, r) => writer.current!(c, r) : undefined,
            kind,
        ),
    )
    useLayoutEffect(() => editor.pause(paused || !!discard, card.revision), [editor, paused, discard, card.revision])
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
    /** `done` é o fechamento da janela que envolve o editor: é ela que se despede da organização salva. */
    const requestClose = (done: () => void = close) => {
        if (discard) return
        // SheetInput só emite o texto no blur. Mantenha o editor montado até o autosave concluir.
        const active = document.activeElement
        if ((active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && active.dataset.sheetDraft) {
            active.blur()
            return
        }
        if (editor.busy() && !paused) return
        if (error || editor.busy() || editor.hasDraft()) setDiscard(() => done)
        else done()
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
                    <Editor id={card._id} editable={editable} frame={frame} campaign={campaign} applyPortrait={editor.applyPortrait} saveBrief={editor.saveBrief} keepBrief={editor.keepBrief} kind={kind} opened={opened} />
                </CharacterSheetClientProvider>
            </div>
            <ConfirmDialog
                open={!!discard}
                onOpenChange={(open) => !open && setDiscard(null)}
                title="Descartar alterações não salvas?"
                description="Se fechar agora, as alterações que não foram salvas serão perdidas."
                confirmLabel="Descartar e fechar"
                variant="destructive"
                onConfirm={() => {
                    editor.stop()
                    discard?.()
                }}
            />
        </>
    )
    if (apply) return form
    return (
        <GlassModal open onOpenChange={() => requestClose()}>
            <GlassModalContent size="full" className="max-w-[96vw] space-y-4">
                <GlassModalTitle>{card.name}</GlassModalTitle>
                <GlassModalDescription>
                    {description ?? (
                        <>
                            Ficha vinculada a {campaign.name} {editable ? "" : "· Somente leitura"}
                        </>
                    )}
                </GlassModalDescription>
                {form}
            </GlassModalContent>
        </GlassModal>
    )
}
