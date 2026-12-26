"use client"

import { useId, useRef, useState } from "react"
import { AlarmClock, ChevronDown, Hourglass, Pause, Play, Route, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { adviceOf, driftOf, type AdaptType } from "../../play/adapt"
import { alertText, ignoredKey, leftText, playedText, projectionText, unpredictable } from "../../play/pacing"
import type { PaceSettings } from "../../play/types"
import { PacingPanel } from "./PacingPanel"
import { ShieldAdapt } from "./ShieldAdapt"
import { useShield } from "./shield-context"

/** Ritmo da partida (DND-172), numa linha: o que já foi, o que falta e quando deve acabar. O resto fica recolhido. */
export function ShieldPacing() {
    const { campaign, state, play, pacing, running, send, set: show } = useShield()
    const [open, setOpen] = useState(false)
    const [adapting, adapt] = useState(false)
    const id = useId()
    const toggle = useRef<HTMLButtonElement>(null)
    const opener = useRef<HTMLButtonElement>(null)
    const { pace } = state
    if (!play || !pace || !pacing) return null
    const { settings } = pace
    const { closed, paused, time, remaining, projected, now, alert } = pacing
    const set = (next: PaceSettings, base: PaceSettings) => send({ type: "pace-set", settings: next, base, revision: pace.settingsRevision })

    const advised = running && settings?.on ? adviceOf(pacing) : null
    const advice = advised && !pace.dismissed.includes(ignoredKey(state, advised)) ? advised : null
    const ignore = advice
        ? (offered: AdaptType[]) => {
              send({ type: "pace-dismiss", key: ignoredKey(state, advice), offered })
              adapt(false)
              // O aviso e o painel somem: o foco não pode cair no começo da página.
              opener.current?.focus()
          }
        : null
    const adaptButton = running && (
        <Button ref={opener} size="sm" variant="ghost" className="pointer-coarse:min-h-11" aria-expanded={adapting} aria-controls={adapting ? `${id}-adapt` : undefined} onClick={() => adapt(!adapting)}>
            <Route aria-hidden /> Ajustar cenas
        </Button>
    )
    const adaptPanel = running && adapting && (
        <ShieldAdapt
            key={play.play.id}
            id={`${id}-adapt`}
            play={play}
            pacing={pacing}
            ignore={ignore}
            close={() => {
                adapt(false)
                // O painel some: o foco não pode cair no começo da página.
                opener.current?.focus()
            }}
        />
    )

    if (!settings?.on) {
        const base = settings ?? play.suggestedPace
        if (!running || !base) return null
        return (
            <div className="space-y-2">
                <p className="flex flex-wrap items-center gap-x-2 text-xs text-white/70">
                    <span className="mr-auto">
                        <span className="font-semibold text-white">Ritmo:</span> não acompanhado
                    </span>
                    <Button
                        size="sm"
                        variant="ghost"
                        className="pointer-coarse:min-h-11"
                        onClick={() => {
                            set({ ...base, on: true }, { ...base, on: false })
                            setOpen(true)
                        }}
                    >
                        <Hourglass aria-hidden /> Acompanhar o ritmo
                    </Button>
                    {adaptButton}
                </p>
                {adaptPanel}
            </div>
        )
    }

    const drift = advice && !alert && !adapting && driftOf(pacing)
    const parts = [
        `Jogado ${playedText(time.total)}`,
        ...(remaining === null ? [] : [remaining >= 0 ? `${closed ? "Sobraram" : "Restam"} ${leftText(remaining)}` : `${closed ? "Passou" : "Já passou"} ${playedText(-remaining)} do combinado`]),
        ...(projected ? [projectionText(projected, now)] : unpredictable(pacing) ? ["Sem previsão de término: faltam as estimativas das cenas"] : []),
    ]
    return (
        <section aria-label="Ritmo da partida" className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-1 gap-y-1 text-xs text-white/70">
                <p className="mr-auto min-w-0 tabular-nums">
                    {paused && !closed && <span className="mr-1.5 rounded-full bg-amber-400/20 px-2 py-0.5 text-[11px] font-semibold text-amber-100">Pausado</span>}
                    {parts.join(" · ")}
                </p>
                {running && (
                    <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11" onClick={() => send({ type: "pace-clock", paused: !paused, revision: pace.clockRevision })}>
                        {paused ? <Play aria-hidden /> : <Pause aria-hidden />} {paused ? "Retomar" : "Pausar"}
                    </Button>
                )}
                {adaptButton}
                <Button ref={toggle} size="sm" variant="ghost" className="pointer-coarse:min-h-11" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
                    Duração <ChevronDown className={cn("transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
                </Button>
            </div>
            {/* Sempre aqui: o leitor de tela só anuncia o que muda numa região que já existia. */}
            <div role="status" className="empty:hidden">
                {alert && running && (
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                        <AlarmClock className="size-4 shrink-0" aria-hidden />
                        <span className="mr-auto min-w-0 flex-1 basis-40 break-words">{alertText(alert.kind, pacing, settings.climax, settings.epilogue)}</span>
                        {campaign.status === "active" && (
                            <Button size="sm" variant="ghost" className="shrink-0 pointer-coarse:min-h-11" onClick={() => show({ tab: "scenes", sceneId: state.current.sceneId, improvise: alert.kind === "climax" ? "climax" : "end" })}>
                                <Sparkles aria-hidden /> Improvisar
                            </Button>
                        )}
                        <Button
                            size="sm"
                            variant="ghost"
                            className="shrink-0 pointer-coarse:min-h-11"
                            onClick={() => {
                                send({ type: "pace-dismiss", key: alert.key })
                                // O botão some: o foco não pode cair no começo da página.
                                toggle.current?.focus()
                            }}
                        >
                            Dispensar
                        </Button>
                    </p>
                )}
            </div>
            {/* Fora da região acima: ele muda a cada minuto, e seria anunciado sem parar. */}
            {drift && (
                <p className="flex flex-wrap items-center gap-x-2 text-xs text-white/70">
                    <span className="mr-auto">{advice === "late" ? `Passa ${drift.missing ? "pelo menos " : ""}${playedText(drift.ms)} do combinado.` : `Sobram ${playedText(-drift.ms)} no fim.`}</span>
                    <Button
                        size="sm"
                        variant="ghost"
                        className="pointer-coarse:min-h-11"
                        onClick={() => {
                            adapt(true)
                            // Este botão some ao abrir: o foco vai para o que fecha o painel.
                            opener.current?.focus()
                        }}
                    >
                        Ver ajustes
                    </Button>
                    {ignore && (
                        <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11" onClick={() => ignore([])}>
                            Ignorar
                        </Button>
                    )}
                </p>
            )}
            {adaptPanel}
            {open && <PacingPanel id={id} settings={settings} pacing={pacing} suggested={play.suggestedPace?.climax ?? null} set={running ? (next) => set(next, settings) : null} />}
        </section>
    )
}
