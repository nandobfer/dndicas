import { useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from "react"
import { isAxiosError } from "axios"
import { Loader2, Music2, Pencil, Trash2, Upload } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Progress } from "@/components/ui/opex/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { Campaign } from "../../types"
import { categories, kindLabels, kinds, limits, type CampaignTrack, type Kind, type TrackFields } from "../../sound/schema"
import { useSoundTracks, type CampaignSoundState } from "../../hooks/useCampaignSound"
import { AnimatedList, TextField, WindowError, WindowSection, WindowState } from "../window"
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
        <WindowSection title={only ? "Enviar efeito" : "Enviar faixa"} Icon={Upload}>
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
            {upload.isPending && <Progress value={percent} className="h-1.5" aria-hidden />}
            <Button type="button" size="sm" variant="outline" className="w-full" disabled={upload.isPending} onClick={() => picker.current?.click()}>
                {upload.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />}
                {upload.isPending ? (percent < 100 ? `Enviando… ${percent}%` : "Conferindo o áudio…") : `Enviar ${kindLabels[kind].toLowerCase()}`}
            </Button>
            <p className="text-xs text-muted-foreground">
                MP3, M4A (AAC) ou WAV, até {bytes / MB} MB e {ms < 60_000 ? `${ms / 1000} segundos` : `${ms / 60_000} minutos`}.
            </p>
            <WindowError>{error}</WindowError>
        </WindowSection>
    )
}

function EditTrack({ track, save, cancel, busy }: { track: CampaignTrack; save: (fields: TrackFields) => void; cancel: () => void; busy: boolean }) {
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
        <div className="rounded-xl border border-primary/50 bg-white/5 p-3">
            <form onSubmit={submit} aria-label={`Editar ${track.title}`} className="grid gap-3 text-sm">
                <TextField
                    label="Nome"
                    autoFocus
                    error={form.title.trim() ? undefined : "Dê um nome à faixa."}
                    required maxLength={120} value={form.title} onChange={(e) => set({ ...form, title: e.target.value })} />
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
                <TextField label="Cenário" maxLength={80} value={form.scene} onChange={(e) => set({ ...form, scene: e.target.value })} />
                <TextField label="Palavras-chave" hint="Separadas por vírgula." value={form.tags} onChange={(e) => set({ ...form, tags: e.target.value })} />
                <div className="flex justify-end gap-2">
                    <Button type="button" size="sm" variant="ghost" onClick={cancel}>
                        Cancelar
                    </Button>
                    <Button type="submit" size="sm" disabled={busy || !form.title.trim()}>
                        Salvar
                    </Button>
                </div>
            </form>
        </div>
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
    empty: ComponentProps<typeof WindowState>["empty"]
    action: (track: CampaignTrack) => ReactNode
}) {
    const { list, edit, remove } = useSoundTracks(campaign)
    const [editing, setEditing] = useState<string>(),
        [removing, setRemoving] = useState<CampaignTrack>()
    const failure = edit.error ?? remove.error,
        tracks = list.data?.items.filter(filter)
    return (
        <>
            <WindowError>{failure ? apiErrorMessage(failure) : undefined}</WindowError>
            <WindowState
                loading={list.isPending}
                error={!list.isPending && !tracks && "Não foi possível carregar as faixas."}
                retry={() => void list.refetch()}
                empty={!tracks?.length && empty}
            >
                <AnimatedList items={tracks ?? []} keyOf={(track) => track.id}>
                    {(track) =>
                        editing === track.id ? (
                            <EditTrack
                                track={track}
                                busy={edit.isPending}
                                cancel={() => setEditing(undefined)}
                                save={(fields) => {
                                    remove.reset()
                                    edit.mutate({ id: track.id, revision: track.revision, fields }, { onSuccess: () => setEditing(undefined) })
                                }}
                            />
                        ) : (
                            <TrackRow track={track} playing={onTable(sound, track.id)}>
                                {action(track)}
                                <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={`Editar ${track.title}`} onClick={() => setEditing(track.id)}>
                                    <Pencil aria-hidden />
                                </Button>
                                <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="size-8 text-red-300 hover:text-red-200"
                                    aria-label={`Excluir ${track.title}`}
                                    onClick={() => setRemoving(track)}
                                >
                                    <Trash2 aria-hidden />
                                </Button>
                            </TrackRow>
                        )
                    }
                </AnimatedList>
            </WindowState>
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
        <>
            <UploadTrack campaign={campaign} />
            <TrackList
                campaign={campaign}
                sound={sound}
                filter={(track) => track.kind !== "efeito"}
                empty={{ icon: Music2, title: "Nenhuma música ou ambiente enviado", description: "Só o mestre vê os nomes destas faixas." }}
                action={(track) => <PlayButton track={track} sound={sound} />}
            />
        </>
    )
}
