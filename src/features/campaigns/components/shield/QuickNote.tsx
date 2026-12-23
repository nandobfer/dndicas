"use client"

import { useId, useState, type KeyboardEvent } from "react"
import { NotebookPen, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { randomId } from "@/lib/random-id"
import { NOTE_KIND_LABELS, NOTE_KINDS, PLAY_LIMITS } from "../../play/constants"
import { JournalMarkdownEditor } from "../journal/editor/JournalMarkdownEditor"
import { useShield } from "./shield-context"

export const NOTE_OPTIONS = NOTE_KINDS.map((value) => ({ value, label: NOTE_KIND_LABELS[value] }))

/** Registro rápido, à mão em qualquer aba. O rascunho sobrevive a fechar a janela e a recarregar a página. */
export function QuickNote() {
    const { campaign, script, state, view, set, send } = useShield()
    const { kind, text } = view.draft
    const [open, show] = useState(text !== "")
    /** Recolhido por ele mesmo, o foco volta para o botão; ao abrir pelo botão, vai para o texto. */
    const [used, setUsed] = useState(false)
    const toggle = (next: boolean) => {
        setUsed(true)
        show(next)
    }
    const id = useId()
    const scene = script.scenes.find((row) => row.id === state.current.sceneId)
    const over = text.length > PLAY_LIMITS.note
    const ready = text.trim() !== "" && !over
    const save = () => {
        if (!ready) return
        send({ type: "note-add", id: randomId(), kind, text: text.trim(), sceneId: scene?.id ?? null })
        set({ draft: { kind, text: "" } })
        toggle(false)
    }
    const keys = (event: KeyboardEvent) => {
        if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return
        event.preventDefault()
        event.stopPropagation()
        save()
    }
    if (!open)
        return (
            <Button variant="outline" className="w-full" autoFocus={used} onClick={() => toggle(true)}>
                <NotebookPen aria-hidden /> Registrar fato ou anotação
            </Button>
        )
    return (
        <div className="w-full space-y-2" onKeyDownCapture={keys}>
            <div className="flex items-center gap-2">
                <OptionTabs className="shrink-0 [&>button]:flex-auto" aria-label="Tipo do registro" options={NOTE_OPTIONS} value={kind} onChange={(next) => set({ draft: { kind: next, text } })} />
                <span className="mr-auto min-w-0 truncate text-xs text-white/60">{scene ? `Em “${scene.title}”` : "Sem cena em jogo"}</span>
                <Button size="icon" variant="ghost" className="size-9 pointer-coarse:size-11" aria-label="Recolher o registro rápido" onClick={() => toggle(false)}>
                    <X aria-hidden />
                </Button>
            </div>
            <div className="max-h-[min(18rem,40dvh)] overflow-y-auto glass-scrollbar">
                <JournalMarkdownEditor compact campaignId={campaign.id} id={id} label="Texto do registro" value={text} onChange={(next) => set({ draft: { kind, text: next } })} maxLength={PLAY_LIMITS.note} identify={false} autoFocus={used} />
            </div>
            <div className="flex items-center justify-end gap-2">
                <p className="mr-auto text-xs text-white/50">{over ? <span className="text-red-300">O texto passou do limite.</span> : "Só você vê. Nada vai para o diário agora."}</p>
                <Button size="sm" disabled={!ready} onClick={save}>
                    Registrar
                </Button>
            </div>
        </div>
    )
}
