import { useEffect, useState, type KeyboardEvent } from "react"
import { Button } from "@/components/ui/opex/button"
import { Textarea } from "@/components/ui/opex/textarea"

export function AnnotationEditor({
    editor,
    saving,
    onSave,
    onCancel,
}: {
    editor: { kind: "text" | "note"; initial: string }
    saving?: boolean
    onSave: (text: string) => void
    onCancel: () => void
}) {
    const [text, setText] = useState(editor.initial)
    useEffect(() => {
        setText(editor.initial)
    }, [editor])
    const submit = () => {
        if (!saving && text.trim()) onSave(text.trim().slice(0, 2000))
    }
    const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === "Escape") {
            e.preventDefault()
            e.stopPropagation()
            onCancel()
        } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault()
            submit()
        }
    }
    return (
        <section
            role="dialog"
            data-table-annotation
            aria-label={editor.kind === "note" ? "Editar anotação" : "Inserir texto no mapa"}
            className="pointer-events-auto absolute bottom-4 left-1/2 z-30 w-[min(360px,calc(100%-1rem))] -translate-x-1/2 space-y-2 rounded-xl border border-white/15 bg-slate-950/95 p-3 text-white shadow-xl backdrop-blur-lg"
        >
            <label className="block text-xs text-muted-foreground">
                {editor.kind === "note" ? "Texto da anotação (texto simples)" : "Texto no mapa (texto simples)"}
                <Textarea
                    autoFocus
                    aria-label="Texto"
                    className="mt-1 min-h-20 text-sm"
                    maxLength={2000}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={key}
                />
            </label>
            <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={onCancel} disabled={saving}>
                    Cancelar
                </Button>
                <Button size="sm" onClick={submit} disabled={saving || !text.trim()}>
                    Salvar texto
                </Button>
            </div>
        </section>
    )
}
