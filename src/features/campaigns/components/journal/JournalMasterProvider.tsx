"use client"

import { useMemo, useState, type ReactNode } from "react"
import { History, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Label } from "@/components/ui/opex/label"
import { Textarea } from "@/components/ui/opex/textarea"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalTitle } from "@/components/ui/glass-modal"
import { apiErrorMessage } from "@/lib/api"
import { JOURNAL_LIMITS, type JournalEntryKind } from "../../journal/constants"
import type { JournalEntryDto, JournalSummaryDto } from "../../journal/types"
import { useCampaignJournalActions, useCampaignJournalVersions } from "../../hooks/useCampaignJournal"
import { JournalMasterContext, type JournalMasterActions } from "./JournalEntryCard"
import { JournalEntryEditor, type JournalEntryEditorStart } from "./JournalEntryEditor"

type Editing = { entry: JournalEntryDto | null; start: JournalEntryEditorStart }

/**
 * Ações do mestre sobre o diário (editor, publicar com nota de correção, despublicar, versões e exclusão), com confirmação
 * explícita nas ações que mudam o que os jogadores veem. Jogadores e campanha arquivada não recebem o contexto.
 */
export function JournalMasterProvider({ summary, initial, children }: { summary: JournalSummaryDto; initial?: JournalEntryEditorStart | null; children: ReactNode }) {
    const campaignId = summary.campaignId
    const actions = useCampaignJournalActions(campaignId)
    const [editing, setEditing] = useState<Editing | null>(() => (initial ? { entry: null, start: initial } : null))
    const [publishing, setPublishing] = useState<JournalEntryDto | null>(null)
    const [correction, setCorrection] = useState("")
    const [unpublishing, setUnpublishing] = useState<JournalEntryDto | null>(null)
    const [removing, setRemoving] = useState<JournalEntryDto | null>(null)
    const [versions, setVersions] = useState<JournalEntryDto | null>(null)
    const busy = actions.publishEntry.isPending || actions.unpublishEntry.isPending || actions.deleteEntry.isPending || actions.restoreVersion.isPending
    const enabled = summary.canEdit && summary.status === "active"

    const value = useMemo<JournalMasterActions | null>(
        () =>
            enabled
                ? {
                      create: (kind: JournalEntryKind) => setEditing({ entry: null, start: { kind } }),
                      edit: (entry) => setEditing({ entry, start: { kind: entry.kind } }),
                      publish: (entry) => {
                          setCorrection("")
                          setPublishing(entry)
                      },
                      unpublish: setUnpublishing,
                      versions: setVersions,
                      remove: setRemoving,
                      busy,
                  }
                : null,
        [enabled, busy],
    )

    return (
        <JournalMasterContext.Provider value={value}>
            {children}
            {enabled && editing && <JournalEntryEditor campaignId={campaignId} entry={editing.entry} start={editing.start} members={summary.members ?? []} onClose={() => setEditing(null)} />}
            <ConfirmDialog
                open={Boolean(publishing)}
                onOpenChange={(open) => !open && setPublishing(null)}
                title={publishing?.master?.published ? "Publicar correção?" : "Publicar entrada?"}
                description={publishing ? `“${publishing.title}” ficará visível para ${publishing.master?.visibility.mode === "master" ? "ninguém além de você (visibilidade: só mestre)" : publishing.master?.visibility.mode === "members" ? "os destinatários escolhidos" : "todo o grupo"}.` : undefined}
                confirmLabel="Publicar"
                pending={actions.publishEntry.isPending}
                onConfirm={() => publishing && actions.publishEntry.mutate({ id: publishing.id, revision: publishing.revision, correction }, { onSettled: () => setPublishing(null) })}
            >
                {publishing?.master?.published && (
                    <div className="space-y-1">
                        <Label htmlFor="journal-correction">Nota da correção (opcional)</Label>
                        <Textarea id="journal-correction" rows={2} maxLength={JOURNAL_LIMITS.correction} value={correction} onChange={(event) => setCorrection(event.target.value)} />
                    </div>
                )}
            </ConfirmDialog>
            <ConfirmDialog
                open={Boolean(unpublishing)}
                onOpenChange={(open) => !open && setUnpublishing(null)}
                title="Despublicar entrada?"
                description={unpublishing ? `Os jogadores deixam de ver “${unpublishing.title}”, inclusive na busca e no agente de consulta. O rascunho continua com você.` : undefined}
                confirmLabel="Despublicar"
                variant="destructive"
                pending={actions.unpublishEntry.isPending}
                onConfirm={() => unpublishing && actions.unpublishEntry.mutate({ id: unpublishing.id, revision: unpublishing.revision }, { onSettled: () => setUnpublishing(null) })}
            />
            <ConfirmDialog
                open={Boolean(removing)}
                onOpenChange={(open) => !open && setRemoving(null)}
                title="Excluir entrada?"
                description={removing ? `“${removing.title}” sai do diário de todos. As versões publicadas ficam guardadas só para auditoria.` : undefined}
                confirmLabel="Excluir"
                variant="destructive"
                pending={actions.deleteEntry.isPending}
                onConfirm={() => removing && actions.deleteEntry.mutate({ id: removing.id, revision: removing.revision }, { onSettled: () => setRemoving(null) })}
            />
            {versions && <VersionsDialog campaignId={campaignId} entry={versions} onClose={() => setVersions(null)} />}
        </JournalMasterContext.Provider>
    )
}

function VersionsDialog({ campaignId, entry, onClose }: { campaignId: string; entry: JournalEntryDto; onClose: () => void }) {
    const versions = useCampaignJournalVersions(campaignId, entry.id)
    const actions = useCampaignJournalActions(campaignId)
    const [restoring, setRestoring] = useState<number | null>(null)
    return (
        <GlassModal open onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="lg" data-testid="journal-versions">
                <GlassModalTitle>Versões publicadas</GlassModalTitle>
                <GlassModalDescription>{entry.title}</GlassModalDescription>
                <div className="mt-4 max-h-[50dvh] space-y-2 overflow-auto">
                    {versions.isLoading && <Loader2 className="mx-auto h-5 w-5 animate-spin" aria-label="Carregando versões" />}
                    {versions.isError && (
                        <p className="text-sm text-destructive" role="alert">
                            {apiErrorMessage(versions.error, "Não foi possível carregar as versões.")}
                        </p>
                    )}
                    {versions.data?.length === 0 && <p className="text-sm text-white/60">Esta entrada ainda não foi publicada.</p>}
                    {versions.data?.map((version) => (
                        <div key={version.version} className="flex items-start gap-3 rounded-lg border border-white/10 p-3 text-sm">
                            <History className="mt-0.5 h-4 w-4 shrink-0 text-white/50" aria-hidden />
                            <div className="min-w-0 flex-1">
                                <p className="font-medium">
                                    v{version.version} · {new Date(version.publishedAt).toLocaleString("pt-BR")}
                                </p>
                                <p className="truncate text-xs text-white/60">{version.title}</p>
                                {version.correction && <p className="text-xs text-white/70">Correção: {version.correction}</p>}
                            </div>
                            <Button size="sm" variant="outline" onClick={() => setRestoring(version.version)}>
                                Restaurar no rascunho
                            </Button>
                        </div>
                    ))}
                </div>
                <GlassModalFooter className="mt-4">
                    <Button variant="ghost" onClick={onClose}>
                        Fechar
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
            <ConfirmDialog
                open={restoring !== null}
                onOpenChange={(open) => !open && setRestoring(null)}
                title={`Restaurar a v${restoring ?? ""} no rascunho?`}
                description="O rascunho atual é substituído por esta versão. Os jogadores só veem depois de publicar de novo."
                confirmLabel="Restaurar"
                pending={actions.restoreVersion.isPending}
                onConfirm={() =>
                    restoring !== null &&
                    actions.restoreVersion.mutate(
                        { id: entry.id, version: restoring, revision: entry.revision },
                        {
                            onSettled: () => setRestoring(null),
                            onSuccess: onClose,
                        },
                    )
                }
            />
        </GlassModal>
    )
}
