"use client"

import { useState } from "react"
import { ChevronDown, FileUser, Plus } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { cn } from "@/core/utils"
import { useWorldUnlinked } from "../../../hooks/useCampaignWorld"
import type { WorldUnlinkedDto } from "../../../world/types"
import { useSheetLinking } from "./useSheetLinking"

/** Fichas da mesa que ainda não têm registro. Fica recolhida: cópias de monstros não precisam entrar no mundo. */
export function WorldUnlinked({ campaignId, enabled, onLinked }: { campaignId: string; enabled: boolean; onLinked: (recordId: string) => void }) {
    const [open, setOpen] = useState(false)
    const query = useWorldUnlinked(campaignId, enabled)
    const linking = useSheetLinking(campaignId, onLinked)
    if (query.isError)
        return (
            <p className="flex flex-wrap items-center gap-2 text-sm text-white/60" role="alert">
                Não foi possível consultar as fichas fora do mundo.
                <Button size="sm" variant="ghost" onClick={() => void query.refetch()}>
                    Tentar de novo
                </Button>
            </p>
        )
    const groups = query.data ?? []
    if (!groups.length) return null
    return (
        <section className="rounded-xl border border-white/10 bg-white/[0.02]" data-testid="world-unlinked">
            <button type="button" className="flex w-full items-center gap-2 rounded-xl p-3 text-left text-sm hover:bg-white/[0.04]" aria-expanded={open} onClick={() => setOpen(!open)}>
                <FileUser className="size-4 shrink-0 text-primary" aria-hidden />
                <span className="min-w-0 flex-1">
                    <span className="font-medium text-white">Fichas fora do mundo</span> <span className="text-white/60">· estão na mesa, mas não têm registro</span>
                </span>
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs font-semibold tabular-nums text-white/70">{groups.length}</span>
                <ChevronDown className={cn("size-4 shrink-0 text-white/50 transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
            </button>
            {open && (
                <ul className="space-y-2 border-t border-white/10 p-3">
                    {groups.map((group) => (
                        <UnlinkedRow key={`${group.kind}:${group.name}`} group={group} pending={linking.pending} onAdd={(id) => linking.start({ kind: group.kind, id, name: group.name })} />
                    ))}
                </ul>
            )}
            {linking.dialog}
        </section>
    )
}

function UnlinkedRow({ group, pending, onAdd }: { group: WorldUnlinkedDto; pending: boolean; onAdd: (sheetId: string) => void }) {
    const [picked, pick] = useState("")
    const sheet = group.sheets.find((option) => option.id === picked) ?? group.sheets[0]
    if (!sheet) return null
    return (
        <li className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] p-2.5">
            <div className="min-w-0 flex-1 basis-40">
                <p className="truncate text-sm font-medium text-white">
                    {group.name} {group.sheets.length > 1 && <span className="text-white/60">×{group.sheets.length}</span>}
                </p>
                <p className="text-xs text-white/60">
                    {group.kind === "npc" ? "NPC" : "Personagem"}
                    {group.matches.length > 0 && ` · parece com “${group.matches[0]?.title}”`}
                </p>
            </div>
            {group.sheets.length > 1 && (
                <Select value={sheet.id} onValueChange={pick}>
                    <SelectTrigger className="h-9 w-32" aria-label={`Qual ${group.name}`}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {group.sheets.map((option, index) => (
                            <SelectItem key={option.id} value={option.id}>
                                Cópia {option.instanceNumber ?? index + 1}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            )}
            <Button size="sm" variant="outline" disabled={pending} onClick={() => onAdd(sheet.id)} aria-label={`Adicionar ${group.name} ao mundo`}>
                <Plus aria-hidden /> Adicionar
            </Button>
        </li>
    )
}
