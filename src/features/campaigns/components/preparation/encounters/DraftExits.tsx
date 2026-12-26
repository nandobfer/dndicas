"use client"

import { useRef, useState } from "react"
import { Loader2, Sparkles, Square } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { randomId } from "@/lib/random-id"
import type { PanelProps } from "./encounter-ui"

/** Pedir as saídas à IA, parar e ver por que não deu (DND-177). O que já está escrito continua como está. */
export function DraftExits({ dto, actions, editable }: PanelProps) {
    const { draft } = dto
    const [refused, refuse] = useState<string>()
    const operation = useRef<string>(undefined)
    const failure = refused ?? draft.failure
    const ask = async () => {
        refuse(undefined)
        // Sem resposta, repetir usa a mesma operação: o servidor não paga outra chamada.
        operation.current ??= randomId()
        const reply = await actions.draft(operation.current)
        if (!reply.ok) refuse(reply.message)
        if (reply.ok || reply.code) operation.current = undefined
    }
    return (
        <div className="flex flex-wrap items-center gap-2">
            {/* O mesmo botão nos dois momentos: o foco não se perde quando a geração começa ou termina. */}
            <Button
                size="sm"
                variant="outline"
                className="pointer-coarse:min-h-11"
                disabled={!editable || (actions.busy && !draft.generating)}
                onClick={() => void (draft.generating && draft.operation ? actions.stopDraft(draft.operation) : ask())}
            >
                {draft.generating ? <Square aria-hidden /> : <Sparkles aria-hidden />} {draft.generating ? "Parar" : failure ? "Tentar de novo" : "Preparar com IA"}
            </Button>
            <div role="status" className="min-w-0 text-xs empty:hidden">
                {draft.generating ? (
                    <span className="flex items-center gap-1.5 text-white/70">
                        <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> Preparando sugestões. Você pode continuar.
                    </span>
                ) : (
                    failure && <span className="break-words text-amber-200">{failure}</span>
                )}
            </div>
        </div>
    )
}
