"use client"

import { useState } from "react"
import { Link2, NotebookPen, Pencil, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalTitle } from "@/components/ui/glass-modal"
import { Checkbox } from "@/core/ui/checkbox"
import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { JournalItemCard, JournalListState, LoadMore, SeekNotice } from "@/features/campaign-shared/journal/JournalLists"
import { useScrollToAnchor, useSeekAnchor } from "@/features/campaign-shared/journal/use-journal-hash-target"
import { apiErrorMessage } from "@/lib/api"
import { rarityColors } from "@/lib/config/colors"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_LIMITS } from "../../journal/constants"
import { journalAnchor } from "../../journal/links"
import type { JournalNoteDto } from "../../journal/types"
import { isJournalConflict, toastJournalConflict, useCampaignJournalActions, useCampaignJournalNotes } from "../../hooks/useCampaignJournal"
import { useViewAs } from "../../hooks/useViewAs"
import { CampaignJournalTargetLink, useCampaignJournalAnchor } from "./journal-navigation"
import { JournalMarkdownEditor } from "./editor/JournalMarkdownEditor"
import { StackedDetails } from "./entity/entity-context"
import { EntryPicker, type PickedEntry } from "./EntryPicker"
import { JournalBody } from "./JournalBody"
import { useCloseGuard } from "@/features/desktop/windows/close-guard"
import { useUpdateHold } from "@/features/desktop/update-activity"

/** Minhas notas: pessoais, com a opção de compartilhar com o mestre; o mestre também lê as compartilhadas (só leitura). */
export function JournalNotes({ campaignId, color, owner }: { campaignId: string; color: string; owner: boolean }) {
    const viewing = useViewAs() !== null
    const notes = useCampaignJournalNotes(campaignId)
    const actions = useCampaignJournalActions(campaignId)
    const [editing, setEditing] = useState<JournalNoteDto | "new" | null>(null)
    const [removing, setRemoving] = useState<JournalNoteDto | null>(null)
    const items = notes.data?.pages.flatMap((page) => page.items) ?? []
    const target = useCampaignJournalAnchor("notas")
    const found = items.some((note) => journalAnchor.note(note.id) === target)
    useScrollToAnchor(target, found)
    const seek = useSeekAnchor({ wanted: target.startsWith("nota-"), found, hasNextPage: Boolean(notes.hasNextPage), isFetchingNextPage: notes.isFetchingNextPage, fetchNextPage: notes.fetchNextPage, pages: notes.data?.pages.length ?? 0, failed: notes.isError })

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-white/60">{viewing ? "Só as notas que esta pessoa compartilhou com você." : owner ? "Suas notas e as que os jogadores compartilharam com você." : "Só você lê suas notas, a menos que escolha compartilhar com o mestre."}</p>
                {!viewing && (
                    <Button size="sm" onClick={() => setEditing("new")} data-testid="journal-new-note">
                        <Plus aria-hidden /> Nova nota
                    </Button>
                )}
            </div>
            {notes.isLoading || notes.isError || items.length === 0 ? (
                <JournalListState
                    loading={notes.isLoading}
                    error={notes.isError}
                    errorText={notes.isError ? apiErrorMessage(notes.error, "Não foi possível carregar suas notas.") : undefined}
                    empty={items.length === 0}
                    emptyText={viewing ? "Nenhuma nota compartilhada com você." : "Nenhuma nota ainda: anote pistas, suspeitas e lembretes da campanha."}
                    icon={NotebookPen}
                    onRetry={() => void notes.refetch()}
                />
            ) : (
                <>
                    <SeekNotice {...seek} />
                    <div className="grid gap-3 md:grid-cols-2" aria-label="Notas">
                        {items.map((note) => (
                            <JournalNoteCard key={note.id} note={note} campaignId={campaignId} color={color} highlighted={target === journalAnchor.note(note.id)} onEdit={viewing ? undefined : setEditing} onRemove={setRemoving} />
                        ))}
                    </div>
                    <LoadMore hasMore={Boolean(notes.hasNextPage)} loading={notes.isFetchingNextPage} onLoad={() => void notes.fetchNextPage()} />
                </>
            )}
            {editing && (
                <StackedDetails editing>
                    <NoteEditor key={editing === "new" ? "new" : editing.id} campaignId={campaignId} note={editing === "new" ? null : editing} owner={owner} onClose={() => setEditing(null)} />
                </StackedDetails>
            )}
            <ConfirmDialog
                open={Boolean(removing)}
                onOpenChange={(open) => !open && setRemoving(null)}
                title="Excluir nota?"
                description={removing ? `“${removing.title}” será excluída e não poderá ser recuperada.` : undefined}
                confirmLabel="Excluir"
                variant="destructive"
                pending={actions.deleteNote.isPending}
                onConfirm={() => removing && actions.deleteNote.mutate({ id: removing.id, revision: removing.revision }, { onSettled: () => setRemoving(null), onError: toastJournalConflict })}
            />
        </div>
    )
}

function NoteEditor({ campaignId, note, owner, onClose }: { campaignId: string; note: JournalNoteDto | null; owner: boolean; onClose: () => void }) {
    const actions = useCampaignJournalActions(campaignId)
    const [title, setTitle] = useState(note?.title ?? "")
    const [body, setBody] = useState(note?.body ?? "")
    const [entry, setEntry] = useState<PickedEntry | null>(note?.entry ? { id: note.entry.id, kind: note.entry.kind, title: note.entry.title } : null)
    const [shared, setShared] = useState(note?.sharedWithMaster ?? false)
    const [conflict, setConflict] = useState(false)
    const [discard, setDiscard] = useState(false)
    const changed = title !== (note?.title ?? "") || body !== (note?.body ?? "") || (entry?.id ?? null) !== (note?.entry?.id ?? null) || shared !== (note?.sharedWithMaster ?? false)
    useUpdateHold("journal", changed)
    const [leaving, setLeaving] = useCloseGuard(changed)
    const pending = actions.createNote.isPending || actions.updateNote.isPending
    const close = () => (changed ? setDiscard(true) : onClose())
    const save = () => {
        const input = { title: title.trim(), body, entryId: entry?.id ?? null, sharedWithMaster: owner ? false : shared }
        const done = { onSuccess: onClose, onError: (error: unknown) => setConflict(isJournalConflict(error)) }
        if (note) actions.updateNote.mutate({ id: note.id, revision: note.revision, input }, done)
        else actions.createNote.mutate(input, done)
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && close()}>
            <GlassModalContent size="lg" className="max-h-[90dvh] overflow-auto" data-testid="journal-note-editor">
                <GlassModalTitle>{note ? "Editar nota" : "Nova nota"}</GlassModalTitle>
                <GlassModalDescription>Notas pessoais sobre a campanha.</GlassModalDescription>
                <div className="mt-4 space-y-3">
                    <div className="space-y-1">
                        <Label htmlFor="journal-note-title">Título</Label>
                        <Input id="journal-note-title" value={title} maxLength={JOURNAL_LIMITS.noteTitle} onChange={(event) => setTitle(event.target.value)} />
                    </div>
                    <JournalMarkdownEditor campaignId={campaignId} id="journal-note-body" label="Texto" value={body} maxLength={JOURNAL_LIMITS.noteBody} mentions={note?.mentions} catalogImages={note?.catalogImages} onChange={setBody} />
                    <div className="space-y-1">
                        <Label>Entrada ligada (opcional)</Label>
                        <EntryPicker campaignId={campaignId} value={entry} onChange={setEntry} />
                    </div>
                    {!owner && (
                        <label className="flex items-center gap-2 text-sm">
                            <Checkbox checked={shared} onCheckedChange={setShared} aria-label="Compartilhar com o mestre" />
                            Compartilhar com o mestre (ele poderá ler, não editar)
                        </label>
                    )}
                    {conflict && (
                        <p className="text-xs text-amber-300" role="alert">
                            A nota mudou em outra aba. Feche e abra de novo para ver a versão atual (seu texto continua aqui para copiar).
                        </p>
                    )}
                </div>
                <GlassModalFooter className="mt-4">
                    <Button variant="ghost" onClick={close} disabled={pending}>
                        Cancelar
                    </Button>
                    <Button onClick={save} disabled={pending || !title.trim() || body.length > JOURNAL_LIMITS.noteBody}>
                        Salvar nota
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
            <ConfirmDialog open={discard || !!leaving} onOpenChange={(open) => !open && (setDiscard(false), setLeaving(null))} title="Descartar alterações?" description="O que você escreveu nesta nota será perdido." confirmLabel="Descartar" variant="destructive" onConfirm={() => (onClose(), leaving?.())} />
        </GlassModal>
    )
}

export function JournalNoteCard({ note, campaignId, color, highlighted = false, onEdit, onRemove }: {
    note: JournalNoteDto
    campaignId: string
    color: string
    highlighted?: boolean
    onEdit?: (note: JournalNoteDto) => void
    onRemove?: (note: JournalNoteDto) => void
}) {
    return (
        <JournalItemCard anchor={journalAnchor.note(note.id)} highlighted={highlighted} color={color} testId={`journal-note-${note.id}`}>
            <header className="flex flex-wrap items-center gap-2">
                <h3 className="min-w-0 break-words text-sm font-semibold text-white">{note.title}</h3>
                {note.shared && note.author && <RarityChip color={rarityColors.rare}>De {note.author}</RarityChip>}
                {!note.shared && note.sharedWithMaster && <RarityChip color={rarityColors.uncommon}>Compartilhada com o mestre</RarityChip>}
            </header>
            <JournalBody campaignId={campaignId} mentions={note.mentions} catalogImages={note.catalogImages}>
                {note.body}
            </JournalBody>
            {note.entry && (
                <CampaignJournalTargetLink campaignId={campaignId} target={{ entryId: note.entry.id, kind: note.entry.kind }} className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                    <Link2 className="h-3 w-3" aria-hidden /> {note.entry.title} ({JOURNAL_ENTRY_KIND_LABELS[note.entry.kind]})
                </CampaignJournalTargetLink>
            )}
            {!note.shared && onEdit && onRemove && (
                <footer className="flex gap-1 border-t border-white/10 pt-2">
                    <Button size="sm" variant="ghost" onClick={() => onEdit(note)}>
                        <Pencil aria-hidden /> Editar
                    </Button>
                    <Button size="sm" variant="ghost" className="text-destructive" onClick={() => onRemove(note)}>
                        <Trash2 aria-hidden /> Excluir
                    </Button>
                </footer>
            )}
        </JournalItemCard>
    )
}
