"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { History, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Label } from "@/components/ui/opex/label"
import { Textarea } from "@/components/ui/opex/textarea"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalTitle } from "@/components/ui/glass-modal"
import { toast } from "sonner"
import { apiErrorMessage } from "@/lib/api"
import { focusOrigin } from "@/features/rules/components/entity-popover"
import { JOURNAL_LIMITS, type JournalEntryKind } from "../../journal/constants"
import type { JournalEntryDto, JournalSummaryDto } from "../../journal/types"
import { isJournalConflict, loadJournalEntry, useCampaignJournalActions, useCampaignJournalVersions } from "../../hooks/useCampaignJournal"
import { onTokenPlacing } from "../../tokens/place-token"
import { EntityDetailsContext, StackedDetails, type EntityDetails } from "./entity/entity-context"
import { EntityWindowView, type EntityWindow } from "./entity/EntityWindows"
import { JournalMasterContext, type JournalMasterActions } from "./journal-master"
import { JournalEntryEditor, type JournalEntryEditorStart } from "./JournalEntryEditor"

/** Janelas por cima da tela, da mais antiga para a de cima. O editor de baixo continua montado enquanto há outra sobre ele. */
type Window = { key: number; origin: HTMLElement | null } & (EntityWindow | { type: "editor"; entryId: string | null; entry: JournalEntryDto | null; start: JournalEntryEditorStart })
type NewWindow = Window extends infer W ? (W extends Window ? Omit<W, "key" | "origin"> : never) : never

function useWindows(initial: JournalEntryEditorStart | null | undefined, campaignId: string) {
    const [windows, setWindows] = useState<Window[]>(() => (initial ? [{ key: 0, origin: null, type: "editor", entryId: null, entry: null, start: initial }] : []))
    const next = useRef(1)
    const push = useCallback((window: NewWindow) => {
        const key = next.current++
        const origin = focusOrigin()
        setWindows((current) => [...current, { ...window, key, origin }])
    }, [])
    /** Fecha a janela e devolve o foco a quem a abriu, depois que o diálogo desmontar. */
    const close = useCallback((window: Window) => {
        setWindows((current) => current.filter((item) => item.key !== window.key))
        setTimeout(() => window.origin?.isConnected && window.origin.focus(), 0)
    }, [])
    // A mesa entrou no modo de posicionar um token: as janelas de consulta saem da frente (um editor aberto, não).
    useEffect(() => onTokenPlacing(campaignId, () => setWindows((current) => (current.some((item) => item.type === "editor") ? current : []))), [campaignId])
    return { windows, push, close, drop: useCallback((id: string) => setWindows((current) => current.filter((item) => item.type !== "entry" || item.id !== id)), []) }
}

/**
 * Conflito (409) numa confirmação: o diálogo continua aberto, com o que foi digitado, e o botão principal passa a carregar a
 * versão atual; só depois disso o mestre confirma de novo.
 */
function useConflict(campaignId: string) {
    const [conflict, setConflict] = useState(false)
    const [loading, setLoading] = useState(false)
    const reload = async (entryId: string, apply: (entry: JournalEntryDto | null) => void) => {
        setLoading(true)
        try {
            apply(await loadJournalEntry(campaignId, entryId))
            setConflict(false)
        } catch (error) {
            toast.error(apiErrorMessage(error, "Não foi possível carregar a versão atual da entrada."))
            if ((error as { response?: { status?: number } }).response?.status === 404) {
                setConflict(false)
                apply(null)
            }
        } finally {
            setLoading(false)
        }
    }
    return { conflict, loading, reload, clear: () => setConflict(false), onError: (error: unknown) => setConflict(isJournalConflict(error)) }
}

const RELOAD_LABEL = "Carregar a versão atual"

function ConflictNotice() {
    return (
        <p className="rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-xs text-amber-200" role="alert" data-testid="journal-confirm-conflict">
            Esta entrada mudou em outra aba e nada foi alterado. Carregue a versão atual e confirme de novo.
        </p>
    )
}

/**
 * Ações do mestre sobre o diário (editor, publicar com nota de correção, despublicar, versões e exclusão), com confirmação
 * explícita nas ações que mudam o que os jogadores veem. Jogadores e campanha arquivada não recebem o contexto.
 */
export function JournalMasterProvider({ summary, initial, onSaved, onRemoved, children }: { summary: JournalSummaryDto; initial?: JournalEntryEditorStart | null; onSaved?: (id: string) => void; onRemoved?: (id: string) => void; children: ReactNode }) {
    const campaignId = summary.campaignId
    const actions = useCampaignJournalActions(campaignId)
    const { windows, push, close, drop } = useWindows(initial, campaignId)
    const [publishing, setPublishing] = useState<JournalEntryDto | null>(null)
    const [correction, setCorrection] = useState("")
    const [unpublishing, setUnpublishing] = useState<JournalEntryDto | null>(null)
    const [removing, setRemoving] = useState<JournalEntryDto | null>(null)
    const [versions, setVersions] = useState<JournalEntryDto | null>(null)
    const conflict = useConflict(campaignId)
    const clearConflict = conflict.clear
    const busy = actions.publishEntry.isPending || actions.unpublishEntry.isPending || actions.deleteEntry.isPending || actions.restoreVersion.isPending
    const enabled = summary.canEdit && summary.status === "active"

    const open = (set: (entry: JournalEntryDto | null) => void) => (entry: JournalEntryDto) => {
        clearConflict()
        set(entry)
    }
    const editing = windows.some((window) => window.type === "editor")
    const edited = windows.flatMap((window) => (window.type === "editor" && window.entryId ? [window.entryId] : [])).join()
    const edit = useCallback(
        (id: string, entry: JournalEntryDto | null = null) => {
            if (edited.split(",").includes(id)) toast.info("Esta entrada já está aberta para edição.")
            else push({ type: "editor", entryId: id, entry, start: { kind: entry?.kind ?? "reference" } })
        },
        [edited, push],
    )
    const details = useMemo<EntityDetails>(
        () => ({
            openEntry: (id, kind) => push({ type: "entry", id, kind }),
            openCatalog: (entity) => push({ type: "catalog", entity }),
            openSheet: (sheet) => push({ type: "sheet", sheet }),
            edit: enabled ? (id) => edit(id) : null,
            editing,
        }),
        [edit, editing, enabled, push],
    )
    const value = useMemo<JournalMasterActions | null>(
        () =>
            enabled
                ? {
                      create: (kind: JournalEntryKind) => push({ type: "editor", entryId: null, entry: null, start: { kind } }),
                      edit: (entry) => edit(entry.id, entry),
                      publish: (entry) => {
                          setCorrection("")
                          open(setPublishing)(entry)
                      },
                      unpublish: open(setUnpublishing),
                      versions: setVersions,
                      remove: open(setRemoving),
                      busy,
                  }
                : null,
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `open` só usa setters estáveis
        [enabled, busy, edit, push],
    )

    return (
        <EntityDetailsContext.Provider value={details}>
            <JournalMasterContext.Provider value={value}>
                {children}
                {windows.map((window, index) =>
                    window.type !== "editor" ? (
                        <EntityWindowView key={window.key} campaignId={campaignId} window={window} color={summary.color} onClose={() => close(window)} />
                    ) : enabled ? (
                        <StackedDetails key={window.key}>
                            {/* Só a janela de baixo leva a tela ao registro salvo; a de cima devolve o mestre ao texto que ele escrevia. */}
                            <JournalEntryEditor campaignId={campaignId} entryId={window.entryId} entry={window.entry} start={window.start} members={summary.members ?? []} onSaved={index ? undefined : onSaved} onClose={() => close(window)} />
                        </StackedDetails>
                    ) : null,
                )}
                <ConfirmDialog
                    open={Boolean(publishing)}
                    onOpenChange={(open) => !open && setPublishing(null)}
                    title={publishing?.master?.published ? "Publicar correção?" : "Publicar entrada?"}
                    description={publishing ? `“${publishing.title}” ficará visível para ${publishing.master?.visibility.mode === "master" ? "ninguém além de você (visibilidade: só mestre)" : publishing.master?.visibility.mode === "members" ? "os destinatários escolhidos" : "todo o grupo"}.` : undefined}
                    confirmLabel={conflict.conflict ? RELOAD_LABEL : "Publicar"}
                    pending={actions.publishEntry.isPending || conflict.loading}
                    onConfirm={() => {
                        if (!publishing) return
                        if (conflict.conflict) void conflict.reload(publishing.id, setPublishing)
                        else actions.publishEntry.mutate({ id: publishing.id, revision: publishing.master?.revision ?? 0, correction }, { onSuccess: () => setPublishing(null), onError: conflict.onError })
                    }}
                >
                    {conflict.conflict && <ConflictNotice />}
                    {publishing?.master && publishing.master.visibility.mode !== "master" && publishing.master.unseen.length > 0 && (
                        <div className="space-y-1 rounded-lg border border-amber-400/25 bg-amber-500/10 p-3 text-xs text-amber-100" data-testid="journal-publish-unseen">
                            <p>Quem lê esta entrada ainda não vê o registro destes nomes. Eles aparecem como texto, sem link:</p>
                            <p className="font-semibold">{publishing.master.unseen.join(", ")}</p>
                        </div>
                    )}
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
                    description={unpublishing ? `Os jogadores deixam de ver “${unpublishing.title}”, inclusive na busca e no Agente Opex. O rascunho continua com você.` : undefined}
                    confirmLabel={conflict.conflict ? RELOAD_LABEL : "Despublicar"}
                    variant="destructive"
                    pending={actions.unpublishEntry.isPending || conflict.loading}
                    onConfirm={() => {
                        if (!unpublishing) return
                        if (conflict.conflict) void conflict.reload(unpublishing.id, setUnpublishing)
                        else actions.unpublishEntry.mutate({ id: unpublishing.id, revision: unpublishing.master?.revision ?? 0 }, { onSuccess: () => setUnpublishing(null), onError: conflict.onError })
                    }}
                >
                    {conflict.conflict && <ConflictNotice />}
                </ConfirmDialog>
                <ConfirmDialog
                    open={Boolean(removing)}
                    onOpenChange={(open) => !open && setRemoving(null)}
                    title="Excluir entrada?"
                    description={removing ? `“${removing.title}” sai do diário de todos. As versões publicadas ficam guardadas só para auditoria.` : undefined}
                    confirmLabel={conflict.conflict ? RELOAD_LABEL : "Excluir"}
                    variant="destructive"
                    pending={actions.deleteEntry.isPending || conflict.loading}
                    onConfirm={() => {
                        if (!removing) return
                        if (conflict.conflict) void conflict.reload(removing.id, setRemoving)
                        else actions.deleteEntry.mutate({ id: removing.id, revision: removing.master?.revision ?? 0 }, {
                            onSuccess: () => {
                                setRemoving(null)
                                drop(removing.id)
                                if (!windows.length) onRemoved?.(removing.id)
                            },
                            onError: conflict.onError,
                        })
                    }}
                >
                    {conflict.conflict && <ConflictNotice />}
                </ConfirmDialog>
                {versions && <VersionsDialog campaignId={campaignId} entry={versions} onReload={setVersions} onClose={() => setVersions(null)} />}
            </JournalMasterContext.Provider>
        </EntityDetailsContext.Provider>
    )
}

function VersionsDialog({ campaignId, entry, onReload, onClose }: { campaignId: string; entry: JournalEntryDto; onReload: (entry: JournalEntryDto | null) => void; onClose: () => void }) {
    const versions = useCampaignJournalVersions(campaignId, entry.id)
    const actions = useCampaignJournalActions(campaignId)
    const [restoring, setRestoring] = useState<number | null>(null)
    const conflict = useConflict(campaignId)
    return (
        <GlassModal open onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="lg" data-testid="journal-versions">
                <GlassModalTitle>Versões publicadas</GlassModalTitle>
                <GlassModalDescription>{entry.title}</GlassModalDescription>
                <div className="mt-4 max-h-[50dvh] space-y-2 overflow-auto">
                    {versions.isLoading && <Loader2 className="mx-auto h-5 w-5 animate-spin motion-reduce:animate-none" aria-label="Carregando versões" />}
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
                            <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                    conflict.clear()
                                    setRestoring(version.version)
                                }}
                            >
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
                confirmLabel={conflict.conflict ? RELOAD_LABEL : "Restaurar"}
                pending={actions.restoreVersion.isPending || conflict.loading}
                onConfirm={() => {
                    if (restoring === null) return
                    if (conflict.conflict) void conflict.reload(entry.id, onReload)
                    else actions.restoreVersion.mutate({ id: entry.id, version: restoring, revision: entry.master?.revision ?? 0 }, { onSuccess: onClose, onError: conflict.onError })
                }}
            >
                {conflict.conflict && <ConflictNotice />}
            </ConfirmDialog>
        </GlassModal>
    )
}
