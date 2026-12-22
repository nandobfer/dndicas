"use client"

import { useState } from "react"
import { ChevronDown, FileUser, Plus } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { cn } from "@/core/utils"
import { useWorldUnlinked } from "../../../hooks/useCampaignWorld"
import type { Campaign } from "../../../types"
import type { WorldUnlinkedDto } from "../../../world/types"
import { PreparationThumbnail } from "../PreparationThumbnail"
import { useSheetLinking } from "./useSheetLinking"

const ORIGIN_LABELS = { monster: "do catálogo de monstros", userNpc: "dos seus NPCs", custom: "criado na campanha" } as const
const createdLabel = (at: string | null) => (at ? new Date(at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "")

/** O que distingue a ficha de outra com o mesmo nome. */
function describe(group: WorldUnlinkedDto, members: Campaign["members"]) {
    const player = group.memberId && members.find((member) => member.id === group.memberId)?.name
    const origin = group.kind === "npc" ? `NPC${group.origin ? ` ${ORIGIN_LABELS[group.origin]}` : ""}` : `Personagem${player ? ` de ${player}` : ""}`
    return [origin, group.detail].filter(Boolean).join(" · ")
}

/** Fichas da mesa que ainda não têm registro. Fica recolhida: cópias de monstros não precisam entrar no mundo. */
export function WorldUnlinked({ campaign, enabled, onLinked }: { campaign: Campaign; enabled: boolean; onLinked: (recordId: string) => void }) {
    const [open, setOpen] = useState(false)
    const query = useWorldUnlinked(campaign.id, enabled)
    const linking = useSheetLinking(campaign.id, onLinked)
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
                        <UnlinkedRow
                            key={`${group.kind}:${group.sheets[0]?.id}`}
                            group={group}
                            description={describe(group, campaign.members)}
                            namesake={groups.some((other) => other !== group && other.name === group.name)}
                            pending={linking.pending}
                            onAdd={(id) => linking.start({ kind: group.kind, id, name: group.name })}
                        />
                    ))}
                </ul>
            )}
            {linking.dialog}
        </section>
    )
}

function UnlinkedRow({ group, description, namesake, pending, onAdd }: { group: WorldUnlinkedDto; description: string; namesake: boolean; pending: boolean; onAdd: (sheetId: string) => void }) {
    const [picked, pick] = useState("")
    const sheet = group.sheets.find((option) => option.id === picked) ?? group.sheets[0]
    if (!sheet) return null
    // O número é o mesmo que o cartão do NPC mostra na mesa.
    const details = [description, ...(namesake ? [sheet.instanceNumber !== null && `nº ${sheet.instanceNumber}`, sheet.createdAt && `criada em ${createdLabel(sheet.createdAt)}`] : [])].filter(Boolean).join(" · ")
    return (
        <li className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] p-2.5">
            {sheet.portraitUrl && <PreparationThumbnail src={sheet.portraitUrl} alt="" aspect="square" fit="cover" className="size-10 shrink-0 rounded-lg" />}
            <div className="min-w-0 flex-1 basis-40">
                <p className="truncate text-sm font-medium text-white">
                    {group.name} {group.sheets.length > 1 && <span className="text-white/60">×{group.sheets.length}</span>}
                </p>
                <p className="text-xs text-white/60">
                    {details}
                    {group.matches.length > 0 && ` · parece com “${group.matches[0]?.title}”`}
                </p>
            </div>
            {group.sheets.length > 1 && (
                <Select value={sheet.id} onValueChange={pick}>
                    <SelectTrigger className="h-9 w-52" aria-label={`Qual ${group.name}`}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {group.sheets.map((option, index) => (
                            <SelectItem key={option.id} value={option.id}>
                                {[`Cópia ${option.instanceNumber ?? index + 1}`, createdLabel(option.createdAt)].filter(Boolean).join(" · ")}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            )}
            <Button size="sm" variant="outline" disabled={pending} onClick={() => onAdd(sheet.id)} aria-label={`Adicionar ${group.name}${namesake ? ` (${details})` : ""} ao mundo`}>
                <Plus aria-hidden /> Adicionar
            </Button>
        </li>
    )
}
