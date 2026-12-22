"use client"

import { useState } from "react"
import { Link2, Plus } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalTitle } from "@/components/ui/glass-modal"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../../journal/constants"
import { useWorldActions } from "../../../hooks/useCampaignWorld"
import type { WorldMatchDto } from "../../../world/types"

export interface LinkableSheet {
    kind: "character" | "npc"
    id: string
    name: string
}

/**
 * Leva uma ficha da mesa ao mundo. Com registros de nome igual, o mestre decide se é a mesma entidade ("Vincular") ou outra
 * com o mesmo nome: nada é fundido nem duplicado sozinho.
 */
export function useSheetLinking(campaignId: string, onLinked: (recordId: string) => void) {
    const { matches, link } = useWorldActions(campaignId)
    const [asking, ask] = useState<{ sheet: LinkableSheet; found: WorldMatchDto[] }>()
    const pending = matches.isPending || link.isPending

    const save = (sheet: LinkableSheet, match: WorldMatchDto | null) =>
        link.mutate(
            { subject: { kind: sheet.kind, id: sheet.id }, entry: match && { id: match.id, revision: match.revision } },
            {
                onSuccess: ({ id }) => {
                    ask(undefined)
                    onLinked(id)
                },
                // O registro pode ter mudado ou recebido outra ficha: a próxima tentativa consulta de novo.
                onError: () => ask(undefined),
            },
        )
    const start = (sheet: LinkableSheet) =>
        matches.mutate(sheet.name, {
            onSuccess: (found) => {
                if (found.length) ask({ sheet, found })
                else save(sheet, null)
            },
        })

    const dialog = asking && (
        <GlassModal open onOpenChange={(open) => !open && !pending && ask(undefined)}>
            <GlassModalContent data-testid="world-link-dialog">
                <GlassModalTitle>Já existe alguém com este nome</GlassModalTitle>
                <GlassModalDescription>A ficha “{asking.sheet.name}” é a mesma entidade de um destes registros ou é outra com o mesmo nome?</GlassModalDescription>
                <ul className="mt-4 max-h-[45dvh] space-y-2 overflow-auto">
                    {asking.found.map((match) => (
                        <li key={match.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-white/10 bg-white/[0.03] p-3">
                            <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-medium text-white">
                                    {match.title} <span className="text-xs font-normal text-white/50">{JOURNAL_ENTRY_KIND_LABELS[match.kind]}</span>
                                </p>
                                {match.excerpt && <p className="line-clamp-2 text-xs text-white/60">{match.excerpt}</p>}
                                {!match.linkable && <p className="text-xs text-white/50">{match.kind === "character" || match.kind === "npc" ? "Já tem uma ficha." : "Este tipo de registro não recebe ficha."}</p>}
                            </div>
                            {match.linkable && (
                                <Button size="sm" onClick={() => save(asking.sheet, match)} disabled={pending} aria-label={`Vincular a ${match.title}`}>
                                    <Link2 aria-hidden /> Vincular a este
                                </Button>
                            )}
                        </li>
                    ))}
                </ul>
                <GlassModalFooter className="mt-4">
                    <Button variant="ghost" onClick={() => ask(undefined)} disabled={pending}>
                        Cancelar
                    </Button>
                    <Button variant="outline" onClick={() => save(asking.sheet, null)} disabled={pending}>
                        <Plus aria-hidden /> É outra: criar registro
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
    return { start, pending, dialog }
}
