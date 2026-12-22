"use client"

import { useState } from "react"
import { GlassSelector } from "@/components/ui/glass-selector"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Checkbox } from "@/core/ui/checkbox"
import { JOURNAL_VISIBILITY_LABELS, JOURNAL_VISIBILITY_MODES, type JournalVisibilityMode } from "../../journal/constants"
import type { CampaignMember } from "../../types"

export type ItemVisibility = { mode: JournalVisibilityMode; memberIds: string[] }

/** Quem vê os itens depois de publicados. */
export function VisibilityDialog({ members, initial, count, pending, onClose, onSave }: { members: CampaignMember[]; initial: ItemVisibility; count: number; pending: boolean; onClose: () => void; onSave: (visibility: ItemVisibility) => void }) {
    const [mode, setMode] = useState(initial.mode)
    // Quem saiu da campanha não volta como destinatário.
    const [memberIds, setMemberIds] = useState(initial.memberIds.filter((id) => members.some((m) => m.id === id)))
    const [missing, setMissing] = useState(false)
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && onClose()}
            title={count === 1 ? "Quem vê este item?" : `Quem vê estes ${count} itens?`}
            description="Vale a partir da próxima publicação."
            confirmLabel="Salvar"
            pending={pending}
            onConfirm={() => (mode === "members" && !memberIds.length ? setMissing(true) : onSave({ mode, memberIds: mode === "members" ? memberIds : [] }))}
        >
            <div role="group" aria-label="Quem vê">
                <GlassSelector size="sm" layoutId="analysis-visibility" options={JOURNAL_VISIBILITY_MODES.map((value) => ({ value, label: JOURNAL_VISIBILITY_LABELS[value] }))} value={mode} onChange={(value) => setMode(value as JournalVisibilityMode)} />
            </div>
            {mode === "members" && (
                <div className="grid gap-1.5 sm:grid-cols-2" role="group" aria-label="Destinatários">
                    {!members.length && <p className="text-xs text-muted-foreground">Nenhum jogador na campanha ainda.</p>}
                    {members.map((m) => (
                        <label key={m.id} className="flex items-center gap-2 text-sm">
                            <Checkbox checked={memberIds.includes(m.id)} onCheckedChange={(on) => setMemberIds(on ? [...memberIds, m.id] : memberIds.filter((id) => id !== m.id))} aria-label={m.name} />
                            {m.name}
                        </label>
                    ))}
                </div>
            )}
            {missing && mode === "members" && !memberIds.length && (
                <p role="alert" className="text-xs text-amber-300">
                    Escolha ao menos um destinatário.
                </p>
            )}
        </ConfirmDialog>
    )
}
