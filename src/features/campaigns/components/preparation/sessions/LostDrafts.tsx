"use client"

import { Copy, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { textsOf } from "../../../session-prep/types"
import type { ScriptDraft } from "./script-context"

const textOf = ({ content }: ScriptDraft) => [content.title, ...textsOf(content)].filter(Boolean).join("\n\n")

/** Texto que o mestre não salvou e que perdeu o lugar: a sessão, a cena ou o trecho saiu ou já foi jogado. Nada some sem ele ver. */
export function LostDrafts({ drafts, onDiscard }: { drafts: readonly (readonly [string, ScriptDraft])[]; onDiscard: (id: string) => void }) {
    if (!drafts.length) return null
    const copy = async (draft: ScriptDraft) => {
        try {
            await navigator.clipboard.writeText(textOf(draft))
            toast.success("Texto copiado.")
        } catch {
            toast.error("Não foi possível copiar. Selecione o texto.")
        }
    }
    return (
        <section aria-label="Textos não salvos" role="alert" className="space-y-3 rounded-2xl border border-amber-400/25 bg-amber-500/10 p-4 text-sm text-amber-100">
            <p>O lugar destes textos saiu do roteiro ou já foi jogado, e eles não foram salvos. Copie o que quiser aproveitar.</p>
            {drafts.map(([id, draft]) => (
                <div key={id} className="space-y-2 rounded-xl border border-white/10 bg-black/30 p-3">
                    <p className="font-medium text-white">{draft.title}</p>
                    <p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-white/80">{textOf(draft)}</p>
                    <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={() => void copy(draft)}>
                            <Copy aria-hidden /> Copiar
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => onDiscard(id)}>
                            <Trash2 aria-hidden /> Descartar
                        </Button>
                    </div>
                </div>
            ))}
        </section>
    )
}
