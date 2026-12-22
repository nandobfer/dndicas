"use client"

import { useId, useRef, useState, type FormEvent } from "react"
import { FolderOpen, Loader2, Upload } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Label } from "@/core/ui/label"
import { Textarea } from "@/core/ui/textarea"
import { cn } from "@/core/utils"
import { formatAttachmentSize } from "@/lib/attachments"
import { randomId } from "@/lib/random-id"
import type { MaterialActions } from "../../../hooks/useCampaignMaterials"
import { droppedFiles, pickedFiles, type PickedFile } from "../../../hooks/useMaterialUploads"
import { MATERIAL_LIMITS } from "../../../materials/constants"
import { ACCEPTED_FILES } from "../../../materials/formats"

const MODES = [
    { value: "files", label: "Arquivos" },
    { value: "text", label: "Colar texto" },
    { value: "link", label: "Link" },
] as const
type Mode = (typeof MODES)[number]["value"]

/** `replace`: o que for enviado vira a nova versão deste material. */
export function AddMaterialsDialog({ actions, replace, onFiles, onClose }: { actions: MaterialActions; replace?: { id: string; title: string }; onFiles: (files: PickedFile[], replace?: string) => void; onClose: () => void }) {
    const [mode, setMode] = useState<Mode>("files")
    const pending = actions.text.isPending || actions.link.isPending
    return (
        <GlassModal open onOpenChange={(open) => !open && !pending && onClose()}>
            <GlassModalContent size="lg">
                <GlassModalHeader>
                    <GlassModalTitle>{replace ? `Nova versão de “${replace.title}”` : "Adicionar materiais"}</GlassModalTitle>
                    <GlassModalDescription>
                        {replace ? "A versão de agora continua valendo até a nova ser lida, e as referências antigas seguem abrindo nela." : "Livros, mapas, notas, planilhas, áudios e links. Só você vê; nada é mostrado aos jogadores."}
                    </GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 space-y-4">
                    <OptionTabs aria-label="Como adicionar" options={MODES} value={mode} onChange={setMode} disabled={pending} />
                    {mode === "files" ? (
                        <FilesForm
                            single={Boolean(replace)}
                            onFiles={(files) => {
                                onFiles(replace ? files.slice(0, 1) : files, replace?.id)
                                onClose()
                            }}
                        />
                    ) : mode === "text" ? (
                        <TextForm title={replace?.title} pending={pending} onSubmit={(input) => actions.text.mutate({ batch: randomId(), folder: "", ...input, ...(replace ? { replace: replace.id } : {}) }, { onSuccess: onClose })} />
                    ) : (
                        <LinkForm pending={pending} onSubmit={(url) => actions.link.mutate({ batch: randomId(), folder: "", url, ...(replace ? { replace: replace.id } : {}) }, { onSuccess: onClose })} />
                    )}
                </div>
            </GlassModalContent>
        </GlassModal>
    )
}

function FilesForm({ single, onFiles }: { single: boolean; onFiles: (files: PickedFile[]) => void }) {
    const files = useRef<HTMLInputElement>(null)
    const folder = useRef<HTMLInputElement>(null)
    const [over, setOver] = useState(false)
    const take = (list: FileList | null) => {
        if (list?.length) onFiles(pickedFiles(list))
    }
    return (
        <div
            onDragOver={(event) => {
                event.preventDefault()
                setOver(true)
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(event) => {
                event.preventDefault()
                event.stopPropagation()
                setOver(false)
                void droppedFiles(event.dataTransfer).then((found) => found.length && onFiles(found))
            }}
            className={cn("space-y-4 rounded-xl border border-dashed p-6 text-center transition-colors", over ? "border-primary bg-primary/10" : "border-white/20 bg-white/[0.02]")}
        >
            <Upload className="mx-auto size-8 text-primary" aria-hidden />
            <p className="text-sm text-white/80">{single ? "Solte o arquivo aqui ou escolha no seu computador." : "Solte arquivos e pastas aqui ou escolha no seu computador."}</p>
            <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => files.current?.click()}>
                    <Upload aria-hidden /> {single ? "Escolher arquivo" : "Escolher arquivos"}
                </Button>
                {!single && (
                    <Button variant="outline" onClick={() => folder.current?.click()}>
                        <FolderOpen aria-hidden /> Escolher pasta
                    </Button>
                )}
            </div>
            <input ref={files} type="file" hidden multiple={!single} accept={ACCEPTED_FILES} data-testid="material-files" onChange={(event) => take(event.target.files)} />
            {!single && <input ref={folder} type="file" hidden multiple data-testid="material-folder" {...{ webkitdirectory: "" }} onChange={(event) => take(event.target.files)} />}
            <p className="text-xs text-white/50">
                PDF, DOCX, TXT, Markdown, CSV, XLSX, imagens, áudios, HTML e ZIP, até {formatAttachmentSize(MATERIAL_LIMITS.fileBytes)} cada.
            </p>
        </div>
    )
}

const submit = (run: () => void) => (event: FormEvent) => {
    event.preventDefault()
    // A central pode estar dentro de outro formulário na mesa.
    event.stopPropagation()
    run()
}

function TextForm({ title: initial = "", pending, onSubmit }: { title?: string; pending: boolean; onSubmit: (input: { title: string; text: string }) => void }) {
    const id = useId()
    const [title, setTitle] = useState(initial)
    const [text, setText] = useState("")
    return (
        <form className="space-y-3" onSubmit={submit(() => onSubmit({ title: title.trim(), text }))}>
            <div className="space-y-1">
                <Label htmlFor={`${id}-title`}>Nome</Label>
                <Input id={`${id}-title`} value={title} maxLength={MATERIAL_LIMITS.title} placeholder="Notas da sessão zero" onChange={(event) => setTitle(event.target.value)} />
            </div>
            <div className="space-y-1">
                <Label htmlFor={`${id}-text`}>Texto</Label>
                <Textarea id={`${id}-text`} rows={10} value={text} maxLength={MATERIAL_LIMITS.textChars} placeholder="Cole aqui. Títulos em Markdown (#) viram seções." onChange={(event) => setText(event.target.value)} />
            </div>
            <Button type="submit" disabled={pending || !title.trim() || !text.trim()}>
                {pending && <Loader2 className="animate-spin" aria-hidden />} Guardar texto
            </Button>
        </form>
    )
}

function LinkForm({ pending, onSubmit }: { pending: boolean; onSubmit: (url: string) => void }) {
    const id = useId()
    const [url, setUrl] = useState("")
    return (
        <form className="space-y-3" onSubmit={submit(() => onSubmit(url.trim()))}>
            <div className="space-y-1">
                <Label htmlFor={id}>Endereço</Label>
                <Input id={id} type="url" inputMode="url" value={url} maxLength={MATERIAL_LIMITS.url} placeholder="https://" onChange={(event) => setUrl(event.target.value)} />
                <p className="text-xs text-white/50">Guardamos uma cópia do conteúdo de agora. O link precisa ser público.</p>
            </div>
            <Button type="submit" disabled={pending || !/^https?:\/\/\S+$/i.test(url.trim())}>
                {pending && <Loader2 className="animate-spin" aria-hidden />} Guardar link
            </Button>
        </form>
    )
}
