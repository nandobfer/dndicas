"use client"

import { useEffect, useId, useRef, useState } from "react"
import { Send, Sparkles } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { Field } from "@/components/ui/opex/field"
import { Textarea } from "@/components/ui/opex/textarea"
import { requestOpexCompose } from "@/features/opex-agent/compose"
import type { OpexFocusItem } from "@/features/opex-agent/focus"
import { cn } from "@/lib/utils"
import { usePreparationVisit } from "../../hooks/usePreparationTelemetry"
import { IMPROVISATION_KINDS, IMPROVISATION_LABELS, IMPROVISATION_LIMITS, IMPROVISATION_REQUESTS, type ImprovisationKind } from "../../improvisation/constants"

/** Pede um improviso para a cena aberta no Agente Opex que já existe. O pedido usa IA; abrir o menu, não. */
export function ImproviseMenu({ campaignId, focus, encounter }: { campaignId: string; focus: readonly OpexFocusItem[]; encounter: boolean }) {
    const id = useId()
    const visit = usePreparationVisit()
    const [open, setOpen] = useState(false)
    const [kind, setKind] = useState<ImprovisationKind>("npc")
    const [guidance, setGuidance] = useState("")
    const panel = useRef<HTMLFormElement>(null)
    // O Escudo é uma janela baixa: sem isto, o botão de pedir abre fora da vista.
    useEffect(() => {
        if (open) panel.current?.scrollIntoView({ block: "nearest" })
    }, [open])
    const kinds = IMPROVISATION_KINDS.filter((value) => encounter || value !== "difficulty")
    const send = () => {
        const text = [IMPROVISATION_REQUESTS[kind], guidance.trim()].filter(Boolean).join("\n\n")
        if (!requestOpexCompose({ text, campaignId, focus })) return void toast.error("O Agente Opex não está disponível agora. Seu texto continua aqui.")
        visit?.did("preparacao_improviso_iniciado")
        setOpen(false)
        setGuidance("")
    }
    return (
        <div className="space-y-2">
            <Button size="sm" variant="outline" className="pointer-coarse:min-h-11" aria-expanded={open} aria-controls={`${id}-panel`} onClick={() => setOpen(!open)}>
                <Sparkles aria-hidden /> Improvisar
            </Button>
            {open && (
                <form
                    ref={panel}
                    id={`${id}-panel`}
                    aria-label="Improvisar nesta cena"
                    className="scroll-mb-24 space-y-3 rounded-xl border border-white/10 bg-white/5 p-3"
                    onSubmit={(event) => {
                        event.preventDefault()
                        send()
                    }}
                >
                    <div role="group" aria-label="O que improvisar" className="flex flex-wrap gap-1.5">
                        {kinds.map((value) => (
                            <button
                                key={value}
                                type="button"
                                aria-pressed={kind === value}
                                onClick={() => setKind(value)}
                                className={cn("min-h-8 rounded-full border border-white/15 px-3 text-xs text-white/80 outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-primary/60 motion-reduce:transition-none pointer-coarse:min-h-11", kind === value && "border-primary bg-primary font-semibold text-primary-foreground hover:bg-primary")}
                            >
                                {IMPROVISATION_LABELS[value]}
                            </button>
                        ))}
                    </div>
                    <Field id={`${id}-guidance`} label="Orientação (opcional)">
                        <Textarea id={`${id}-guidance`} rows={2} maxLength={IMPROVISATION_LIMITS.guidance} placeholder="Ex.: uma loja de poções decadente, dona desconfiada" value={guidance} onChange={(event) => setGuidance(event.target.value)} />
                    </Field>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs text-white/60">Fica em rascunho, só para você, até incorporar.</p>
                        <Button type="submit" size="sm" className="pointer-coarse:min-h-11">
                            <Send aria-hidden /> Pedir ao Agente Opex
                        </Button>
                    </div>
                </form>
            )}
        </div>
    )
}
