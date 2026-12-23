"use client"

import { useId, useState } from "react"
import { Disc, FileClock, Link2, NotebookPen, Pencil, Trash2, Unlink } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { NOTE_KIND_LABELS, PLAY_LIMITS } from "../../play/constants"
import type { PlayRecordingDto } from "../../play/dto"
import type { PlayNote } from "../../play/types"
import type { PlayActions } from "../../hooks/useCampaignPlay"
import { JournalMarkdownEditor } from "../journal/editor/JournalMarkdownEditor"
import { JournalBody } from "../journal/JournalBody"
import { shortDate } from "../preparation/materials/materials-ui"
import { WindowSection } from "../window"
import { NOTE_OPTIONS } from "./QuickNote"
import { useShield } from "./shield-context"

const dateOf = (at: number) => shortDate(new Date(at).toISOString())

export function ShieldLog({ actions }: { actions: PlayActions }) {
    const { play, state, send } = useShield()
    const [removing, remove] = useState<PlayNote | null>(null)
    if (!play) return <p className="text-sm text-white/60">Comece a partida para registrar fatos e anotações.</p>
    const notes = [...state.notes].sort((a, b) => b.at - a.at)
    return (
        <>
            <WindowSection title="Fatos e anotações" Icon={NotebookPen} aside={notes.length > 0 && <span className="text-xs tabular-nums text-white/60">{notes.length}</span>}>
                {notes.length ? (
                    <ul className="space-y-2">
                        {notes.map((note) => (
                            <Note key={note.id} note={note} onRemove={() => remove(note)} />
                        ))}
                    </ul>
                ) : (
                    <p className="text-sm text-white/60">Nada registrado ainda. Ficam aqui só para você até a revisão da sessão.</p>
                )}
            </WindowSection>
            <Recordings actions={actions} />
            <Versions actions={actions} />
            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => !open && remove(null)}
                title="Excluir este registro?"
                description="Ele sai desta partida e não aparece na próxima retomada."
                confirmLabel="Excluir"
                variant="destructive"
                onConfirm={() => {
                    const now = state.notes.find((note) => note.id === removing?.id)
                    if (now) send({ type: "note-remove", id: now.id, revision: now.revision })
                    remove(null)
                }}
            />
        </>
    )
}

function Note({ note, onRemove }: { note: PlayNote; onRemove: () => void }) {
    const { campaign, script, writable, send } = useShield()
    /** A revisão que o mestre leu ao começar: se outra janela mudar o registro, o texto dele não passa por cima. */
    const [draft, edit] = useState<PlayNote | null>(null)
    const id = useId()
    const scene = script.scenes.find((row) => row.id === note.sceneId)
    if (draft) {
        const text = draft.text.trim()
        return (
            <li className="space-y-2 rounded-lg border border-primary/40 p-2">
                <OptionTabs className="self-start [&>button]:flex-auto" aria-label="Tipo do registro" options={NOTE_OPTIONS} value={draft.kind} onChange={(kind) => edit({ ...draft, kind })} />
                <JournalMarkdownEditor compact campaignId={campaign.id} id={id} label="Texto do registro" value={draft.text} onChange={(next) => edit({ ...draft, text: next })} maxLength={PLAY_LIMITS.note} mentions={script.entries} identify={false} />
                <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => edit(null)}>
                        Cancelar
                    </Button>
                    <Button
                        size="sm"
                        disabled={!text || text.length > PLAY_LIMITS.note}
                        onClick={() => {
                            if (text !== note.text || draft.kind !== note.kind) send({ type: "note-edit", id: note.id, kind: draft.kind, text, revision: draft.revision })
                            edit(null)
                        }}
                    >
                        Salvar
                    </Button>
                </div>
            </li>
        )
    }
    return (
        <li data-testid="shield-note" className="flex items-start gap-1 border-b border-white/10 pb-2 last:border-0 last:pb-0">
            <div className="min-w-0 flex-1 space-y-1 text-sm">
                <p className="flex flex-wrap gap-x-2 text-xs text-white/50">
                    <span className="font-semibold text-white/80">{NOTE_KIND_LABELS[note.kind]}</span>
                    <time dateTime={new Date(note.at).toISOString()}>{dateOf(note.at)}</time>
                    {scene && <span className="min-w-0 break-words">{scene.title}</span>}
                </p>
                <JournalBody campaignId={campaign.id} mentions={script.entries} images={script.images} catalogImages={script.catalogImages}>
                    {note.text}
                </JournalBody>
            </div>
            {writable && (
                <>
                    <Button size="icon" variant="ghost" className="size-8 shrink-0 pointer-coarse:size-11" aria-label={`Editar registro: ${note.text.slice(0, 60)}`} onClick={() => edit(note)}>
                        <Pencil aria-hidden />
                    </Button>
                    <Button size="icon" variant="ghost" className="size-8 shrink-0 pointer-coarse:size-11" aria-label={`Excluir registro: ${note.text.slice(0, 60)}`} onClick={onRemove}>
                        <Trash2 aria-hidden />
                    </Button>
                </>
            )}
        </li>
    )
}

function Recordings({ actions }: { actions: PlayActions }) {
    const { play, writable, paused } = useShield()
    if (!play) return null
    const { recordings, linkable } = play
    const { id } = play.play
    const row = (recording: PlayRecordingDto, linked: boolean) => (
        <li key={recording.id} className="flex items-center gap-2 text-sm">
            <span className="mr-auto min-w-0">
                {dateOf(recording.startedAt)}
                {!recording.endedAt && <span className="text-red-300"> · em andamento</span>}
            </span>
            {writable && (
                <Button size="sm" variant="ghost" disabled={actions.busy || paused} aria-label={`${linked ? "Desvincular" : "Vincular"} gravação de ${dateOf(recording.startedAt)}`} onClick={() => void actions.run({ type: linked ? "unlink" : "link", id, recordingId: recording.id })}>
                    {linked ? <Unlink aria-hidden /> : <Link2 aria-hidden />} {linked ? "Desvincular" : "Vincular"}
                </Button>
            )}
        </li>
    )
    return (
        <WindowSection title="Gravações desta partida" Icon={Disc}>
            {recordings.length ? <ul className="space-y-1">{recordings.map((recording) => row(recording, true))}</ul> : <p className="text-sm text-white/60">Nenhuma. A partida não precisa ser gravada.</p>}
            {writable && linkable.length > 0 && (
                <details className="text-sm">
                    <summary className="min-h-9 cursor-pointer rounded-md py-1.5 text-white/70 outline-none focus-visible:ring-2 focus-visible:ring-ring">Outras gravações recentes</summary>
                    <ul className="space-y-1 pt-1">{linkable.map((recording) => row(recording, false))}</ul>
                </details>
            )}
            <p className="text-xs text-white/50">Iniciar, encerrar e compartilhar uma gravação continuam no controle de gravação da mesa.</p>
        </WindowSection>
    )
}

function Versions({ actions }: { actions: PlayActions }) {
    const { play, running, paused } = useShield()
    const [asking, ask] = useState(false)
    if (!play) return null
    return (
        <WindowSection title="Roteiro usado" Icon={FileClock}>
            <ul className="space-y-1 text-sm text-white/80">
                {play.versions.map(({ version, at }) => (
                    <li key={at}>
                        {version === null ? "Sem roteiro" : `Versão ${version}`} · desde {dateOf(at)}
                    </li>
                ))}
            </ul>
            {running && play.changed && (
                <>
                    <Button size="sm" variant="outline" disabled={actions.busy || paused} onClick={() => ask(true)}>
                        Usar o roteiro atual
                    </Button>
                    <ConfirmDialog
                        open={asking}
                        onOpenChange={ask}
                        title="Usar o roteiro atual?"
                        description="O escudo passa a mostrar o roteiro como está agora. As marcas, as pistas e os registros continuam, e a versão usada até aqui fica guardada."
                        confirmLabel="Usar o roteiro atual"
                        pending={actions.busy}
                        onConfirm={() => void actions.run({ type: "script", id: play.play.id }).then(() => ask(false))}
                    />
                </>
            )}
        </WindowSection>
    )
}
