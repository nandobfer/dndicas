"use client"

import { Check, CircleDashed, ImagePlus, Loader2, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { summaryText, type ReadySummary as Summary } from "../../../ready/rules"

interface Props {
    summary: Summary
    /** Revisões opcionais: aparecem à parte e não seguram nada. */
    optional: number
    readyText: string
    /** Lugares sem imagem que o nível Completo pode desenhar. */
    missing: number
    disabled: boolean
    onChoose: (() => void) | null
    onGenerate: (() => void) | null
}

/** O que falta para jogar, na mesma conta da one-shot e do aviso de abrir a mesa. */
export function ReadySummary({ summary, optional, readyText, missing, disabled, onChoose, onGenerate }: Props) {
    const { ready, solve, running } = summary
    const Icon = ready ? Check : !solve && running ? Loader2 : CircleDashed
    return (
        <section aria-label="O que falta para jogar" data-testid="ready-summary" className={cn("flex flex-wrap items-center gap-3 rounded-2xl border p-3 text-sm", ready ? "border-emerald-400/30 bg-emerald-500/10" : "border-amber-400/30 bg-amber-500/10")}>
            <div className="min-w-0 flex-1 basis-56 space-y-0.5">
                <p role="status" className={cn("flex items-start gap-2 font-semibold", ready ? "text-emerald-200" : "text-white")}>
                    <Icon className={cn("mt-0.5 size-4 shrink-0", Icon === Loader2 && "animate-spin motion-reduce:animate-none")} aria-hidden />
                    <span className="min-w-0 break-words">{ready ? readyText : summaryText(summary)}</span>
                </p>
                {optional > 0 && <p className="text-xs text-white/60">{optional === 1 ? "1 revisão opcional" : `${optional} revisões opcionais`}. Não impede de jogar.</p>}
            </div>
            {missing > 0 && (onChoose || onGenerate) && (
                <div className="flex flex-wrap gap-2">
                    {onChoose && (
                        <Button size="sm" variant="outline" onClick={onChoose}>
                            <ImagePlus aria-hidden /> Escolher imagens
                        </Button>
                    )}
                    {onGenerate && (
                        <Button size="sm" disabled={disabled} onClick={onGenerate}>
                            <Sparkles aria-hidden /> Gerar só o que falta ({missing})
                        </Button>
                    )}
                </div>
            )}
        </section>
    )
}
