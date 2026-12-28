import { useEffect, useState, type KeyboardEvent } from "react"
import { StickyNote, Type } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Textarea } from "@/components/ui/opex/textarea"
import { useTableLayout } from "../../hooks/useTableLayout"
import { ToolPanel, WindowFooter } from "../window"

const limit = 2000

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
    const { touch } = useTableLayout()
    const [text, setText] = useState(editor.initial)
    useEffect(() => {
        setText(editor.initial)
    }, [editor])
    const note = editor.kind === "note"
    const submit = () => {
        if (!saving && text.trim()) onSave(text.trim().slice(0, limit))
    }
    const key = (e: KeyboardEvent) => {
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
        <ToolPanel
            title={note ? "Editar anotação" : "Inserir texto no mapa"}
            Icon={note ? StickyNote : Type}
            dock="annotation"
            className="bottom-[calc(var(--table-bottom,0px)_+_1rem)] left-1/2 top-auto z-30 w-[min(22rem,calc(100%-1rem))] -translate-x-1/2"
            onKeyDown={key}
            footer={
                <WindowFooter start={<span className="text-xs tabular-nums text-muted-foreground">{`${text.length} de ${limit}`}</span>}>
                    <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={saving}>
                        Cancelar
                    </Button>
                    <Button type="button" size="sm" onClick={submit} disabled={saving || !text.trim()}>
                        Salvar texto
                    </Button>
                </WindowFooter>
            }
        >
            <label className="block space-y-1 text-xs font-semibold">
                <span>{note ? "Texto da anotação" : "Texto no mapa"}</span>
                <Textarea
                    autoFocus
                    aria-label="Texto"
                    aria-describedby="table-annotation-hint"
                    className="min-h-20 text-sm font-normal"
                    maxLength={limit}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                />
            </label>
            <p id="table-annotation-hint" className="text-xs text-muted-foreground">
                Texto simples, sem formatação.{!touch && " Ctrl+Enter salva e Esc cancela."}
            </p>
        </ToolPanel>
    )
}
