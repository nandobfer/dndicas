"use client"

import { X } from "lucide-react"
import { OPEX_FOCUS_LABELS, focusKey } from "../../focus"
import { dismissOpexFocus, useOpexFocus } from "../../hooks/useOpexFocus"
import { useOpexScope } from "../OpexScopeProvider"

/** O que vai junto com a próxima mensagem: o que a pessoa tem aberto na campanha. Tirar uma etiqueta vale até ela abrir aquilo de novo. */
export function OpexFocusChips() {
    const { campaignId } = useOpexScope()
    const items = useOpexFocus(campaignId)
    if (!items.length) return null
    return (
        <ul aria-label="Aberto na tela, vai com a mensagem" className="mb-2 flex flex-wrap gap-1.5">
            {items.map((item) => (
                <li key={focusKey(item)} className="inline-flex max-w-full items-center gap-1 rounded-full border border-primary/30 bg-primary/10 pl-2.5 text-[11px]">
                    <span className="shrink-0 text-muted-foreground">{OPEX_FOCUS_LABELS[item.kind]}</span>
                    <span className="max-w-[14rem] truncate text-foreground">{item.label}</span>
                    <button
                        type="button"
                        aria-label={`Não enviar ${item.label}`}
                        onClick={() => dismissOpexFocus(item)}
                        className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 motion-reduce:transition-none pointer-coarse:size-11"
                    >
                        <X className="h-3 w-3" aria-hidden />
                    </button>
                </li>
            ))}
        </ul>
    )
}
