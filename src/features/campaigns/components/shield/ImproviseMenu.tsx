"use client"

import { useEffect, useId, useRef, useState } from "react"
import { Send, Sparkles } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { Field } from "@/components/ui/opex/field"
import { Textarea } from "@/components/ui/opex/textarea"
import { requestOpexCompose } from "@/features/opex-agent/compose"
import type { OpexFocusItem } from "@/features/opex-agent/focus"
import { randomId } from "@/lib/random-id"
import { usePreparationVisit } from "../../hooks/usePreparationTelemetry"
import { askTime } from "../../improvisation/ask"
import { IMPROVISATION_KINDS, IMPROVISATION_LABELS, IMPROVISATION_LIMITS, IMPROVISATION_REQUESTS, type CreatedKind } from "../../improvisation/constants"
import { clockLimit, needsScene, TIME_ACTION_LABELS, TIME_ACTIONS, TIME_LIMITS, type TimeAction, type TimeRequest } from "../../improvisation/time"
import type { PaceReading } from "../../play/pacing"
import { Choice } from "./ImproviseChoice"
import { ImproviseTime, minutesOf, type Duration } from "./ImproviseTime"

type Wanted = { type: "time"; action: TimeAction } | { type: "create"; kind: CreatedKind }
/** Abre o menu já num pedido de tempo: do aviso do ritmo ou de "Editar pedido". */
export type MenuStart = Pick<TimeRequest, "action"> & Partial<Pick<TimeRequest, "minutes" | "told" | "replaces">>

interface Props {
    campaignId: string
    /** `null`: a sessão, sem cena escolhida. */
    sceneId: string | null
    /** `null`: a sessão não está mais no plano. */
    sessionId: string | null
    focus: readonly OpexFocusItem[]
    encounter: boolean
    /** O tempo combinado, se o mestre acompanha o ritmo. */
    reading: PaceReading | null
    start: MenuStart | null
    onStarted: () => void
}

/** Pede um improviso no Agente Opex que já existe. O pedido usa IA; abrir o menu, não. */
export function ImproviseMenu({ campaignId, sceneId, sessionId, focus, encounter, reading, start, onStarted }: Props) {
    const id = useId()
    const visit = usePreparationVisit()
    const [open, setOpen] = useState(false)
    const [wanted, want] = useState<Wanted>(sceneId ? { type: "create", kind: "npc" } : { type: "time", action: "end" })
    const [guidance, setGuidance] = useState("")
    const [told, setTold] = useState("")
    const [picked, setDuration] = useState<Duration | null>(null)
    const [replaces, setReplaces] = useState<string | undefined>()
    const panel = useRef<HTMLFormElement>(null)
    const toggle = useRef<HTMLButtonElement>(null)
    // O Escudo é uma janela baixa: sem isto, o botão de pedir abre fora da vista.
    useEffect(() => {
        if (open) panel.current?.scrollIntoView({ block: "nearest" })
    }, [open])
    useEffect(() => {
        if (!start) return
        const { action, minutes, told, replaces } = start
        want({ type: "time", action: sceneId || !needsScene(action) ? action : "end" })
        setDuration(minutes === undefined ? null : minutes === null ? { type: "left" } : { type: "other", text: String(minutes) })
        if (told !== undefined) setTold(told)
        setReplaces(replaces)
        setOpen(true)
        onStarted()
        // Quem abriu foi outro botão: o foco vem para o formulário.
        toggle.current?.focus()
    }, [start, sceneId, onStarted])

    const actions = TIME_ACTIONS.filter((action) => (sceneId || !needsScene(action)) && (encounter || action !== "peace"))
    const kinds = sceneId ? IMPROVISATION_KINDS.filter((value) => encounter || value !== "difficulty") : []
    const left = wanted.type === "time" ? clockLimit(wanted.action, reading, sceneId) : null
    const usable = left !== null && left >= TIME_LIMITS.minutes.min
    const fallback: Duration = usable ? { type: "left" } : { type: "minutes", minutes: 30 }
    // O que resta muda com o pedido e com o relógio: sem ele, a escolha volta para uma duração.
    const duration = picked && (picked.type !== "left" || usable) ? picked : fallback
    const minutes = minutesOf(duration)

    const done = () => {
        visit?.did("preparacao_improviso_iniciado")
        setOpen(false)
        setGuidance("")
        setTold("")
        setDuration(null)
        setReplaces(undefined)
    }
    const send = () => {
        if (wanted.type === "time") {
            if (minutes === undefined) return
            // Guardado antes de sair: sem o agente, o próprio pedido fica na cena para tentar de novo.
            askTime(campaignId, { request: { requestId: randomId(), action: wanted.action, minutes, told: told.trim(), place: sessionId ? { sessionId, sceneId } : null, ...(replaces ? { replaces } : {}) }, sceneId, focus: [...focus], chat: null })
            return done()
        }
        const text = [IMPROVISATION_REQUESTS[wanted.kind], guidance.trim()].filter(Boolean).join("\n\n")
        if (!requestOpexCompose({ text, campaignId, focus })) return void toast.error("O Agente Opex não está disponível agora. Seu texto continua aqui.")
        done()
    }
    return (
        <div className="space-y-2">
            <Button ref={toggle} size="sm" variant="outline" className="pointer-coarse:min-h-11" aria-expanded={open} aria-controls={`${id}-panel`} onClick={() => setOpen(!open)}>
                <Sparkles aria-hidden /> Improvisar
            </Button>
            {open && (
                <form
                    ref={panel}
                    id={`${id}-panel`}
                    aria-label={sceneId ? "Improvisar nesta cena" : "Improvisar nesta sessão"}
                    className="scroll-mb-24 space-y-3 rounded-xl border border-white/10 bg-white/5 p-3"
                    onSubmit={(event) => {
                        event.preventDefault()
                        send()
                    }}
                >
                    <div className="space-y-1.5">
                        <span id={`${id}-pace`} className="block text-xs font-semibold text-white">
                            Ajustar o tempo
                        </span>
                        <div role="group" aria-labelledby={`${id}-pace`} className="flex flex-wrap gap-1.5">
                            {actions.map((action) => (
                                <Choice key={action} on={wanted.type === "time" && wanted.action === action} onClick={() => want({ type: "time", action })}>
                                    {TIME_ACTION_LABELS[action]}
                                </Choice>
                            ))}
                        </div>
                    </div>
                    {kinds.length > 0 && (
                        <div className="space-y-1.5">
                            <span id={`${id}-create`} className="block text-xs font-semibold text-white">
                                Criar algo
                            </span>
                            <div role="group" aria-labelledby={`${id}-create`} className="flex flex-wrap gap-1.5">
                                {kinds.map((kind) => (
                                    <Choice key={kind} on={wanted.type === "create" && wanted.kind === kind} onClick={() => want({ type: "create", kind })}>
                                        {kind === "clue" ? "Criar outra pista" : IMPROVISATION_LABELS[kind]}
                                    </Choice>
                                ))}
                            </div>
                        </div>
                    )}
                    {wanted.type === "time" ? (
                        <ImproviseTime action={wanted.action} left={left} duration={duration} onDuration={setDuration} told={told} onTold={setTold} />
                    ) : (
                        <Field id={`${id}-guidance`} label="Orientação (opcional)">
                            <Textarea id={`${id}-guidance`} rows={2} maxLength={IMPROVISATION_LIMITS.guidance} placeholder="Ex.: uma loja de poções decadente, dona desconfiada" value={guidance} onChange={(event) => setGuidance(event.target.value)} />
                        </Field>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs text-white/60">Fica em rascunho, só para você, até incorporar.</p>
                        <Button type="submit" size="sm" className="pointer-coarse:min-h-11" disabled={wanted.type === "time" && minutes === undefined}>
                            <Send aria-hidden /> Pedir ao Agente Opex
                        </Button>
                    </div>
                </form>
            )}
        </div>
    )
}
