"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { ArrowLeft, FileUser, FlaskConical, Globe2, Library, Link2, Link2Off, MapPinned, PenLine, TriangleAlert, Waypoints, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_VISIBILITY_LABELS } from "../../../journal/constants"
import { lostAccess, useWorldActions, useWorldRecord } from "../../../hooks/useCampaignWorld"
import type { WorldRecordDetailDto } from "../../../world/types"
import { JournalEntryCard, useJournalMaster } from "../../journal/JournalEntryCard"
import { CampaignJournalTargetLink } from "../../journal/journal-navigation"
import { usePreparationNavigation } from "../preparation-navigation"
import { WorldRecordSkeleton } from "./WorldSkeletons"

function Layer({ icon: Icon, label, value, note, children }: { icon: LucideIcon; label: string; value: string; note?: string; children?: ReactNode }) {
    return (
        <div className="min-w-0 space-y-1 rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-white/50">
                <Icon className="size-3.5 text-primary" aria-hidden /> {label}
            </dt>
            <dd className="space-y-1">
                <p className="break-words text-sm font-medium text-white">{value}</p>
                {note && <p className="text-xs text-white/60">{note}</p>}
                {children}
            </dd>
        </div>
    )
}

/** De onde veio, quem é na campanha e com que ficha joga: as três coisas que costumam ser confundidas. */
function Layers({ campaignId, record }: { campaignId: string; record: WorldRecordDetailDto }) {
    const { entry, catalog, sheet } = record
    const navigation = usePreparationNavigation()
    const editable = useJournalMaster() !== null
    const { renameSheet } = useWorldActions(campaignId)
    const [renaming, setRenaming] = useState(false)
    const playable = entry.kind === "character" || entry.kind === "npc"
    const master = entry.master
    return (
        <dl className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]" aria-label="Camadas do registro">
            {(playable || entry.kind === "item") && (
                <Layer icon={Library} label="Catálogo" value={catalog ? (catalog.name ?? "Origem removida") : "Sem origem"} note={catalog?.name ? "O modelo usado como base." : catalog ? "O modelo saiu do catálogo; o registro continua igual." : "Criado só para esta campanha."} />
            )}
            <Layer
                icon={Globe2}
                label="Na campanha"
                value={entry.title}
                note={master ? (master.visibility.mode === "master" ? "Só você vê." : `Quem vê: ${JOURNAL_VISIBILITY_LABELS[master.visibility.mode].toLowerCase()}`) : undefined}
            />
            {playable && (
                <Layer
                    icon={FileUser}
                    label="Ficha jogável"
                    value={sheet ? sheet.name : record.sheetRemoved ? "Ficha removida" : "Sem ficha"}
                    note={sheet ? (sheet.instanceNumber ? `Cópia ${sheet.instanceNumber} na mesa` : undefined) : record.sheetRemoved ? "Ela saiu da mesa. Edite o registro para escolher outra." : "Escolha uma ficha da mesa ao editar o registro."}
                >
                    {sheet && (
                        <div className="flex flex-wrap gap-1">
                            <Button size="sm" variant="outline" onClick={() => navigation?.go({ area: sheet.kind === "npc" ? "npcs" : "personagens" })}>
                                Ver fichas
                            </Button>
                            {editable && sheet.name !== entry.title && (
                                <Button size="sm" variant="ghost" onClick={() => setRenaming(true)} disabled={renameSheet.isPending}>
                                    <PenLine aria-hidden /> Usar este nome na ficha
                                </Button>
                            )}
                        </div>
                    )}
                </Layer>
            )}
            {sheet && (
                <ConfirmDialog
                    open={renaming}
                    onOpenChange={setRenaming}
                    title="Mudar o nome da ficha?"
                    description={`“${sheet.name}” passa a se chamar “${entry.title}” na ficha, nos tokens e para quem a controla.`}
                    confirmLabel="Mudar nome"
                    pending={renameSheet.isPending}
                    onConfirm={() => renameSheet.mutate({ sheet, name: entry.title }, { onSettled: () => setRenaming(false) })}
                />
            )}
        </dl>
    )
}

function Warnings({ campaignId, record }: { campaignId: string; record: WorldRecordDetailDto }) {
    if (!record.duplicates.length && !record.removedRelations.length) return null
    return (
        <div className="space-y-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100" data-testid="world-record-warnings">
            {record.duplicates.length > 0 && (
                <p className="flex flex-wrap items-center gap-1.5">
                    <TriangleAlert className="size-4 shrink-0" aria-hidden /> A mesma ficha também está em:
                    {record.duplicates.map((other) => (
                        <CampaignJournalTargetLink key={other.id} campaignId={campaignId} target={{ entryId: other.id, kind: record.entry.kind }} className="underline underline-offset-2 hover:text-white">
                            {other.title}
                        </CampaignJournalTargetLink>
                    ))}
                </p>
            )}
            {record.removedRelations.map((relation, i) => (
                <p key={`${relation.entryId}-${i}`} className="flex items-center gap-1.5">
                    <Link2Off className="size-4 shrink-0" aria-hidden /> {relation.label ? `${relation.label}: ` : ""}Registro removido
                </p>
            ))}
        </div>
    )
}

export function WorldRecordPanel({ campaignId, id, color, onBack }: { campaignId: string; id: string; color: string; onBack: () => void }) {
    const record = useWorldRecord(campaignId, id)
    const navigation = usePreparationNavigation()
    const back = useRef<HTMLButtonElement>(null)
    // Quem abriu o registro pelo teclado continua dentro dele.
    useEffect(() => back.current?.focus({ preventScroll: true }), [id])
    const data = record.isError && lostAccess(record.error) ? undefined : record.data
    return (
        <section className="space-y-4" aria-label={data?.entry.title ?? "Registro"} data-testid="world-record">
            <Button ref={back} size="sm" variant="ghost" onClick={onBack}>
                <ArrowLeft aria-hidden /> Voltar ao mundo
            </Button>
            {record.isLoading ? (
                <WorldRecordSkeleton />
            ) : !data ? (
                lostAccess(record.error) ? (
                    <EmptyState icon={Globe2} title="Registro não encontrado" description="Ele pode ter sido excluído do mundo da campanha." />
                ) : (
                    <ErrorState title="Não foi possível abrir o registro" onRetry={() => void record.refetch()} />
                )
            ) : (
                <>
                    <Layers campaignId={campaignId} record={data} />
                    {navigation && (
                        <div className="flex flex-wrap gap-2">
                            {data.entry.kind === "location" && (
                                <Button size="sm" variant="outline" onClick={() => navigation.go({ area: "atlas", atlas: null, spot: id })}>
                                    <MapPinned aria-hidden /> Ver no atlas
                                </Button>
                            )}
                            <Button size="sm" variant="outline" onClick={() => navigation.go({ area: "rede", network: { ...navigation.location.network, focus: id, pair: null, to: null, at: null } })}>
                                <Waypoints aria-hidden /> Ver na rede
                            </Button>
                            {["npc", "character", "item"].includes(data.entry.kind) && (
                                <Button size="sm" variant="outline" onClick={() => navigation.go({ simulate: id })}>
                                    <FlaskConical aria-hidden /> E se…
                                </Button>
                            )}
                        </div>
                    )}
                    <Warnings campaignId={campaignId} record={data} />
                    <JournalEntryCard entry={data.entry} campaignId={campaignId} color={color} highlighted={false} showKind />
                    {data.incoming.length > 0 && (
                        <section className="space-y-2" aria-label="Citado por">
                            <h4 className="text-xs font-semibold uppercase tracking-wide text-white/50">Citado por</h4>
                            <ul className="flex flex-wrap gap-1.5 text-xs">
                                {data.incoming.map((relation) => (
                                    <li key={relation.entryId}>
                                        <CampaignJournalTargetLink campaignId={campaignId} target={{ entryId: relation.entryId, kind: relation.kind }} className="inline-flex items-center gap-1 rounded-full border border-white/10 px-2 py-0.5 text-white/80 hover:border-primary/50 hover:text-white">
                                            <Link2 className="size-3" aria-hidden />
                                            {relation.title}
                                            {relation.label && <span className="text-white/60">· {relation.label}</span>}
                                            <span className="text-white/40">({JOURNAL_ENTRY_KIND_LABELS[relation.kind]})</span>
                                        </CampaignJournalTargetLink>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    )}
                </>
            )}
        </section>
    )
}
