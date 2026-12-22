import { useId, useRef, useState, type FormEvent, type ReactNode } from "react"
import { isAxiosError } from "axios"
import { Pencil, Trash2, Upload } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Input } from "@/core/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { Campaign } from "../../types"
import { categories, kindLabels, kinds, limits, type CampaignTrack, type Kind, type TrackFields } from "../../sound/schema"
import { useSoundTracks, type CampaignSoundState } from "../../hooks/useCampaignSound"
import { onTable, PlayButton, TrackRow } from "./LibraryBrowser"

const MB = 1024 * 1024
const kindOptions = kinds.map((value) => ({ value, label: kindLabels[value] }))
const NONE = "none"

export function UploadTrack({ campaign, initial = "musica", only }: { campaign: Campaign; initial?: Kind; only?: Kind }) {
    const { upload } = useSoundTracks(campaign),
        picker = useRef<HTMLInputElement>(null),
        // Sem resposta, o envio pode ter sido gravado: repetir o mesmo arquivo usa o mesmo UUID e não cria outra faixa.
        unanswered = useRef<{ file: string; operation: string }>(undefined)
    const [kind, setKind] = useState<Kind>(only ?? initial),
        [percent, progress] = useState(0),
        [error, setError] = useState<string>()
    const { bytes, ms } = limits[kind]
    async function send(file: File | undefined) {
        if (!file) return
        if (file.size > bytes) return setError(`${kindLabels[kind]}: o limite é ${bytes / MB} MB.`)
        setError(undefined)
        progress(0)
        const identity = [kind, file.name, file.size, file.lastModified].join(":")
        const operation = unanswered.current?.file === identity ? unanswered.current.operation : randomId()
        unanswered.current = undefined
        const title = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 120) || "Faixa sem nome"
        try {
            await upload.mutateAsync({ file, title, kind, operation, progress })
        } catch (failure) {
            if (isAxiosError(failure) && !failure.response) unanswered.current = { file: identity, operation }
            setError(apiErrorMessage(failure, "Não foi possível enviar. Confira a conexão e tente novamente."))
        }
    }
    return (
        <div className="grid gap-2 rounded-lg border border-dashed p-3">
            {!only && <OptionTabs aria-label="Tipo da nova faixa" size="xs" options={kindOptions} value={kind} onChange={setKind} />}
            <input
                ref={picker}
                type="file"
                hidden
                aria-label="Arquivo de áudio"
                accept=".mp3,.m4a,.wav,audio/mpeg,audio/mp4,audio/wav"
                onChange={(event) => {
                    void send(event.target.files?.[0])
                    event.target.value = ""
                }}
            />
            <Button size="sm" variant="outline" disabled={upload.isPending} onClick={() => picker.current?.click()}>
                <Upload />
                {upload.isPending ? (percent < 100 ? `Enviando… ${percent}%` : "Conferindo o áudio…") : `Enviar ${kindLabels[kind].toLowerCase()}`}
            </Button>
            <p className="text-xs text-muted-foreground">
                MP3, M4A (AAC) ou WAV, até {bytes / MB} MB e {ms < 60_000 ? `${ms / 1000} segundos` : `${ms / 60_000} minutos`}.
            </p>
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}
        </div>
    )
}

function EditTrack({ track, save, cancel, busy }: { track: CampaignTrack; save: (fields: TrackFields) => void; cancel: () => void; busy: boolean }) {
    const id = useId()
    const [form, set] = useState({
        title: track.title,
        kind: track.kind,
        category: track.category ?? NONE,
        scene: track.scene ?? "",
        tags: track.tags.join(", "),
    })
    function submit(event: FormEvent) {
        event.preventDefault()
        const tags = [...new Set(form.tags.split(",").map((tag) => tag.trim()).filter(Boolean))].slice(0, 20)
        const category = categories.find((value) => value === form.category) ?? null
        save({ title: form.title.trim(), kind: form.kind, category, scene: form.scene.trim() || null, tags })
    }
    return (
        <li className="rounded-lg border border-primary/40 p-3">
            <form onSubmit={submit} className="grid gap-2 text-sm">
                <label htmlFor={`${id}-title`}>Nome</label>
                <Input id={`${id}-title`} required maxLength={120} value={form.title} onChange={(e) => set({ ...form, title: e.target.value })} />
                <OptionTabs aria-label="Tipo da faixa" size="xs" options={kindOptions} value={form.kind} onChange={(kind) => set({ ...form, kind })} />
                <Select value={form.category} onValueChange={(category) => set({ ...form, category })}>
                    <SelectTrigger aria-label="Categoria da faixa">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value={NONE}>Sem categoria</SelectItem>
                        {categories.map((category) => (
                            <SelectItem key={category} value={category}>
                                {category}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <label htmlFor={`${id}-scene`}>Cenário</label>
                <Input id={`${id}-scene`} maxLength={80} value={form.scene} onChange={(e) => set({ ...form, scene: e.target.value })} />
                <label htmlFor={`${id}-tags`}>Palavras-chave, separadas por vírgula</label>
                <Input id={`${id}-tags`} value={form.tags} onChange={(e) => set({ ...form, tags: e.target.value })} />
                <div className="flex justify-end gap-2">
                    <Button type="button" size="sm" variant="ghost" onClick={cancel}>
                        Cancelar
                    </Button>
                    <Button type="submit" size="sm" disabled={busy || !form.title.trim()}>
                        Salvar
                    </Button>
                </div>
            </form>
        </li>
    )
}

/** Lista da campanha com edição e exclusão. `action` é o botão principal de cada faixa. */
export function TrackList({
    campaign,
    sound,
    filter,
    empty,
    action,
}: {
    campaign: Campaign
    sound: CampaignSoundState
    filter: (track: CampaignTrack) => boolean
    empty: string
    action: (track: CampaignTrack) => ReactNode
}) {
    const { list, edit, remove } = useSoundTracks(campaign)
    const [editing, setEditing] = useState<string>(),
        [removing, setRemoving] = useState<CampaignTrack>()
    const failure = edit.error ?? remove.error,
        tracks = list.data?.items.filter(filter)
    if (list.isPending) return <p className="text-sm text-muted-foreground">Carregando faixas…</p>
    if (!tracks)
        return (
            <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
                Não foi possível carregar as faixas.
                <Button size="sm" variant="outline" onClick={() => void list.refetch()}>
                    Tentar novamente
                </Button>
            </p>
        )
    return (
        <>
            {failure && (
                <p role="alert" className="text-sm text-destructive">
                    {apiErrorMessage(failure)}
                </p>
            )}
            {!tracks.length && <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">{empty}</p>}
            <ul className="grid gap-1.5">
                {tracks.map((track) =>
                    editing === track.id ? (
                        <EditTrack
                            key={track.id}
                            track={track}
                            busy={edit.isPending}
                            cancel={() => setEditing(undefined)}
                            save={(fields) => {
                                remove.reset()
                                edit.mutate({ id: track.id, revision: track.revision, fields }, { onSuccess: () => setEditing(undefined) })
                            }}
                        />
                    ) : (
                        <TrackRow key={track.id} track={track} playing={onTable(sound, track.id)}>
                            {action(track)}
                            <Button size="icon" variant="ghost" aria-label={`Editar ${track.title}`} onClick={() => setEditing(track.id)}>
                                <Pencil />
                            </Button>
                            <Button size="icon" variant="ghost" aria-label={`Excluir ${track.title}`} onClick={() => setRemoving(track)}>
                                <Trash2 />
                            </Button>
                        </TrackRow>
                    ),
                )}
            </ul>
            {list.data && (
                <p className="text-xs text-muted-foreground">
                    {(list.data.used / MB).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB de {list.data.quota / MB} MB usados pela campanha.
                </p>
            )}
            {removing && (
                <ConfirmDialog
                    open
                    title="Excluir faixa?"
                    description="O arquivo será apagado da biblioteca desta campanha. Esta ação não pode ser desfeita."
                    items={[removing.title]}
                    variant="destructive"
                    confirmLabel="Excluir"
                    cancelLabel="Cancelar"
                    onOpenChange={() => setRemoving(undefined)}
                    onConfirm={() => {
                        edit.reset()
                        remove.mutate(removing)
                        setRemoving(undefined)
                    }}
                />
            )}
        </>
    )
}
export function CampaignTracks({ campaign, sound }: { campaign: Campaign; sound: CampaignSoundState }) {
    return (
        <div className="grid gap-3">
            <UploadTrack campaign={campaign} />
            <TrackList
                campaign={campaign}
                sound={sound}
                filter={(track) => track.kind !== "efeito"}
                empty="Nenhuma música ou ambiente enviado. Só o mestre vê os nomes destas faixas."
                action={(track) => <PlayButton track={track} sound={sound} />}
            />
        </div>
    )
}
