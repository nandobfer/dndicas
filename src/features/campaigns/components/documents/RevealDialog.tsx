"use client"

import { useState } from "react"
import { Eye, Loader2, Pencil } from "lucide-react"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import type { useDocumentActions } from "../../hooks/useCampaignDocuments"
import { useCampaignJournalEntry } from "../../hooks/useJournalMentions"
import type { RevealDto } from "../../journal/reveal"
import type { JournalEntryDto } from "../../journal/types"
import type { Campaign } from "../../types"
import { JournalEntryCard } from "../journal/JournalEntryCard"
import { JournalMasterContext } from "../journal/journal-master"
import { WindowSkeleton, SwitchRow } from "../window"
import { recipientsOf, RecipientsField, type Audience } from "./RecipientsField"

type Actions = ReturnType<typeof useDocumentActions>
export const playersOf = (campaign: Campaign) => campaign.members.filter((member) => member.role === "player")
/** Quem consegue abrir agora, pelo servidor. */
export const readersOf = (campaign: Campaign, { readers }: RevealDto) => playersOf(campaign).filter((player) => readers.includes(player.id))
/** A quem o mestre liberou, mesmo que a pessoa esteja sem acesso ao jogo agora: ela voltaria a ler. */
const allowedOf = (campaign: Campaign, { visibility: { mode, memberIds } }: RevealDto) => playersOf(campaign).filter((player) => mode === "party" || (mode === "members" && memberIds.includes(player.id)))
const people = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** O texto como cada lado o lê, sem as ações do diário. */
function Side({ title, campaign, entry }: { title: string; campaign: Campaign; entry: JournalEntryDto | undefined }) {
    return (
        <section aria-label={title} className="min-w-0 space-y-2">
            <h4 className="text-xs font-semibold text-white/70">{title}</h4>
            <JournalMasterContext.Provider value={null}>{entry ? <JournalEntryCard entry={entry} campaignId={campaign.id} color={campaign.me.primaryColor} highlighted={false} /> : <WindowSkeleton rows={1} className="h-40" />}</JournalMasterContext.Provider>
        </section>
    )
}

/** As mesmas imagens compartilhadas pela Biblioteca têm um acesso próprio, que recolher o documento não encerra. */
export function ShareNotice({ shares }: { shares: RevealDto["shares"] }) {
    if (!shares.length) return null
    return (
        <p className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100">
            Também na Biblioteca: {shares.map((share) => `“${share.name}”`).join(", ")}. Esse acesso é separado: para encerrá-lo, revogue o material na Biblioteca.
        </p>
    )
}

/** Confere lado a lado o que cada um lê e escolhe quem passa a ler. Quem já lê continua lendo. */
export function RevealDialog({ campaign, dto, actions, onEdit, onClose }: { campaign: Campaign; dto: RevealDto; actions: Actions; onEdit: (() => void) | null; onClose: () => void }) {
    const players = playersOf(campaign)
    const readers = new Set(readersOf(campaign, dto).map((player) => player.id))
    const [audience, setAudience] = useState<Audience>({ all: true, ids: [] })
    const [present, setPresent] = useState(true)
    const master = useCampaignJournalEntry(campaign.id, dto.entryId)
    const to = recipientsOf(audience)
    const reveal = async () => {
        if (to && (await actions.reveal(dto.revision, to, present))) onClose()
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && !actions.busy && onClose()}>
            <GlassModalContent size="full" data-testid="document-reveal">
                <GlassModalHeader>
                    <GlassModalTitle>Revelar “{dto.title}”</GlassModalTitle>
                    <GlassModalDescription>Confira o que os jogadores vão ler. Os trechos “Só para o mestre” ficam só com você.</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 max-h-[65dvh] space-y-4 overflow-y-auto pr-1">
                    {dto.blocked ? (
                        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-red-400/40 bg-red-400/10 p-3 text-sm">
                            <span className="mr-auto min-w-0">{dto.blocked}</span>
                            {onEdit && (
                                <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                        onClose()
                                        onEdit()
                                    }}
                                >
                                    <Pencil aria-hidden /> Editar documento
                                </Button>
                            )}
                        </div>
                    ) : (
                        <div className="grid gap-4 md:grid-cols-2">
                            <Side title="O que você vê" campaign={campaign} entry={master.data} />
                            <Side title="O que eles recebem" campaign={campaign} entry={dto.copy ?? undefined} />
                        </div>
                    )}
                    <RecipientsField label="Quem passa a ler" players={players} value={audience} note={(id) => (readers.has(id) ? "Já lê" : null)} onChange={setAudience} />
                    {dto.pending && dto.visibility.mode !== "master" && <p className="text-xs text-amber-200">Há texto salvo que ainda não chegou a quem já lê. Revelar agora também o libera.</p>}
                    <ShareNotice shares={dto.shares} />
                    <SwitchRow label="Abrir na tela agora" hint="Só de quem recebe e está na mesa. Os outros encontram o documento no Diário." value={present} set={setPresent} />
                </div>
                <GlassModalFooter>
                    <Button variant="ghost" disabled={actions.busy} onClick={onClose}>
                        Cancelar
                    </Button>
                    <Button disabled={actions.busy || !to || !players.length || dto.blocked !== null} onClick={() => void reveal()}>
                        {actions.busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Eye aria-hidden />} Revelar
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
}

/** Tira o acesso. O que alguém já leu, copiou ou baixou não volta, e a janela diz isso. */
export function WithdrawDialog({ campaign, dto, actions, onClose }: { campaign: Campaign; dto: RevealDto; actions: Actions; onClose: () => void }) {
    const allowed = allowedOf(campaign, dto)
    const [audience, setAudience] = useState<Audience>({ all: true, ids: [] })
    const from = recipientsOf(audience)
    const lost = dto.readers.filter((id) => from === "all" || from?.includes(id)).length
    const kept = dto.readers.length - lost
    const withdraw = async () => {
        if (from && (await actions.withdraw(dto.revision, from))) onClose()
    }
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && onClose()}
            title={`Recolher “${dto.title}”?`}
            description="O texto e os arquivos deixam de abrir, e a janela aberta se fecha. O que alguém já leu ou baixou não dá para tirar."
            confirmLabel="Recolher"
            variant="destructive"
            pending={actions.busy}
            confirmDisabled={!from}
            onConfirm={() => void withdraw()}
        >
            <div className="space-y-3">
                <RecipientsField label="Quem deixa de ler" allLabel="Todos que leem" players={allowed} value={audience} note={(id) => (dto.readers.includes(id) ? null : "Sem acesso agora")} onChange={setAudience} />
                {from && (
                    <p role="status" className="text-sm text-white/80">
                        {lost ? people(lost, "pessoa perde o acesso.", "pessoas perdem o acesso.") : "Ninguém perde o acesso agora."} {kept ? people(kept, "pessoa continua lendo.", "pessoas continuam lendo.") : "Ninguém continua lendo."}
                    </p>
                )}
                <ShareNotice shares={dto.shares} />
            </div>
        </ConfirmDialog>
    )
}
