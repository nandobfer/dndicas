"use client"

import { useContext } from "react"
import { Copy, FileUser, Link2, MapPinned, Pencil, SquareArrowOutUpRight } from "lucide-react"
import { toast } from "sonner"
import { GlassDropdownMenuItem, GlassDropdownMenuSeparator } from "@/components/ui/glass-dropdown-menu"
import type { CarriedMention } from "../../../journal/entity-visuals"
import { mentionMarkdown } from "../../../journal/entity-visuals"
import type { JournalMentionDto } from "../../../journal/types"
import { requestPlaceToken } from "../../../tokens/place-token"
import type { Origin } from "../../../tokens/schema"
import { useJournalPreview } from "../../../hooks/useJournalMentions"
import { MentionTargetsContext, useEntityDetails, type EntitySheet } from "./entity-context"

/** Token da ficha ligada à entrada; `null` = não há o que pôr na mesa. */
export const tokenOrigin = (sheet: EntitySheet | null | undefined): Origin | null =>
    !sheet ? null : sheet.kind === "character" ? { kind: "character", characterId: sheet.id, name: sheet.name } : { kind: "npc", npcId: sheet.id, name: sheet.name }

export async function copyMention(carried: Pick<CarriedMention, "href" | "label">) {
    try {
        await navigator.clipboard.writeText(mentionMarkdown(carried))
        toast.success("Menção copiada. Cole em qualquer texto da campanha.")
    } catch {
        toast.error("Não foi possível copiar a menção.")
    }
}

/** Ações da entidade. Só monta com o menu aberto; a ficha vem da mesma consulta do tooltip. */
export function MentionMenu({ campaignId, mention, carried, onOpen }: { campaignId: string; mention: JournalMentionDto; carried: CarriedMention; onOpen: () => void }) {
    const details = useEntityDetails()
    const targets = useContext(MentionTargetsContext)
    const { data } = useJournalPreview(campaignId, mention.id)
    const sheet = data?.sheet ?? null
    const origin = tokenOrigin(sheet)
    const placeable = Boolean(details?.edit && !details.editing && origin)
    return (
        <>
            <GlassDropdownMenuItem onSelect={onOpen}>
                <SquareArrowOutUpRight className="mr-2 size-4" aria-hidden /> Abrir
            </GlassDropdownMenuItem>
            {details?.edit && (
                <GlassDropdownMenuItem onSelect={() => details.edit?.(mention.id)}>
                    <Pencil className="mr-2 size-4" aria-hidden /> Editar
                </GlassDropdownMenuItem>
            )}
            {details && sheet && (
                <GlassDropdownMenuItem onSelect={() => details.openSheet(sheet)}>
                    <FileUser className="mr-2 size-4" aria-hidden /> Ver ficha
                </GlassDropdownMenuItem>
            )}
            <GlassDropdownMenuSeparator />
            {placeable && origin && (
                <GlassDropdownMenuItem
                    onSelect={() => {
                        if (!requestPlaceToken({ campaignId, origin, image: data?.imageUrl ?? undefined })) toast.info("Abra a mesa com uma cena publicada para colocar o token.")
                    }}
                >
                    <MapPinned className="mr-2 size-4" aria-hidden /> Colocar na mesa
                </GlassDropdownMenuItem>
            )}
            {targets && carried.entry && (
                <GlassDropdownMenuItem onSelect={() => targets.addRelation(carried.entry!)}>
                    <Link2 className="mr-2 size-4" aria-hidden /> Adicionar às relações
                </GlassDropdownMenuItem>
            )}
            <GlassDropdownMenuItem onSelect={() => void copyMention(carried)}>
                <Copy className="mr-2 size-4" aria-hidden /> Copiar menção
            </GlassDropdownMenuItem>
        </>
    )
}
