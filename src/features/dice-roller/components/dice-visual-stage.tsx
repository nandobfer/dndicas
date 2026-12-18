"use client"

import * as React from "react"
import { DiceResultTooltip } from "./dice-result-tooltip"
import { colors } from "@/lib/config/colors"
import { cn } from "@/core/utils"
import { expandStandbyVisualTerms, expandVisualResult, physicalNotation } from "../dice-box-notation"
import { useDiceSurface } from "../hooks/use-dice-surface"
import { CRITICAL_STAGE_CONFIG, CriticalHighlight, criticalBoxShadow } from "./critical-highlight"
import type { DiceCriticalState, DiceRollMode, DiceRollResponse, DiceTerm } from "../types"

interface DiceVisualStageProps {
    terms: DiceTerm[]
    result: DiceRollResponse | null
    pendingRolls: DiceRollResponse[]
    isRolling: boolean
    mode: DiceRollMode
    criticalState: DiceCriticalState | null
    onAnimationStateChange?: (isAnimating: boolean) => void
    onRollComplete?: (result: DiceRollResponse) => void
    /** `bare`: só a tela do 3D, sem moldura, brilhos, selo de crítico nem etiquetas dos dados (dado solto no card). */
    variant?: "frame" | "bare"
    /** `compact`: palco menor, para caber dentro de um card da conversa. */
    size?: "default" | "compact"
}

function getStageColor(mode: DiceRollMode, criticalState: DiceCriticalState | null) {
    if (criticalState) return CRITICAL_STAGE_CONFIG[criticalState].color
    if (mode === "advantage") return colors.rarity.uncommon
    if (mode === "disadvantage") return colors.rarity.artifact
    return colors.rarity.rare
}

function buildContainerId(reactId: string) {
    return `dice-box-${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}`
}

export function DiceVisualStage({ terms, result, pendingRolls, isRolling, mode, criticalState, onAnimationStateChange, onRollComplete, variant = "frame", size = "default" }: DiceVisualStageProps) {
    const bare = variant === "bare"
    const reactId = React.useId()
    const containerId = React.useMemo(() => buildContainerId(reactId), [reactId])
    const preview = expandStandbyVisualTerms(terms, mode)
    const { containerRef, isReady, visualError, isAnimating, showStageResults } = useDiceSurface({
        result, pendingRolls, standby: result ? null : physicalNotation(preview, false), onAnimationStateChange, onRollComplete,
    })
    const dice = result && showStageResults ? expandVisualResult(result) : preview
    const stageColor = getStageColor(mode, showStageResults ? criticalState : null)
    const criticalConfig = !bare && showStageResults && criticalState ? CRITICAL_STAGE_CONFIG[criticalState] : null

    return (
        <div
            data-testid="dice-visual-stage"
            data-mode={mode}
            data-critical-state={showStageResults && criticalState ? criticalState : "none"}
            data-border-color={stageColor}
            data-variant={variant}
            data-size={size}
            className={cn(
                "relative flex max-w-full mx-auto items-center justify-center overflow-hidden",
                size === "compact" ? "h-[190px] w-[240px]" : "aspect-[45/26] min-h-[260px] w-full",
                !bare && "rounded-[2rem] border bg-[radial-gradient(circle_at_center,rgba(255,255,255,0.08),rgba(0,0,0,0.08)_46%,rgba(0,0,0,0.38))] p-5 transition-colors duration-500",
                !bare && (mode === "normal" ? "border-blue-400/25" : "border-white/10")
            )}
            style={bare ? undefined : {
                borderColor: `${stageColor}80`,
                boxShadow: criticalConfig
                    ? criticalBoxShadow(stageColor)
                    : `inset 0 0 32px ${stageColor}16, 0 0 42px ${stageColor}12`,
            }}
        >
            {criticalConfig && criticalState && (
                <>
                    <CriticalHighlight state={criticalState} />
                    <div className="pointer-events-none absolute inset-x-5 top-5 z-30 flex justify-center">
                        <span
                            data-testid="dice-critical-banner"
                            className={cn(
                                "rounded-full border px-4 py-1.5 text-[11px] font-black uppercase tracking-[0.34em] backdrop-blur",
                                criticalConfig.badgeClassName
                            )}
                        >
                            {criticalConfig.label}
                        </span>
                    </div>
                </>
            )}
            {!bare && (
                <>
                    <div className="absolute inset-6 rounded-full border border-white/10 blur-sm" />
                    <div className="absolute h-52 w-52 rounded-full blur-3xl" style={{ backgroundColor: `${stageColor}18` }} />
                </>
            )}
            <div
                ref={containerRef}
                id={containerId}
                data-testid="dice-box-canvas-stage"
                className={cn("pointer-events-none absolute inset-x-0 top-0 z-10", bare ? "bottom-0" : "bottom-12")}
                aria-hidden="true"
            />
            {(isRolling || !isReady) && !isAnimating && !visualError && (
                <div className={cn("pointer-events-none absolute inset-0 z-20 flex items-center justify-center text-xs font-black uppercase tracking-[0.28em] text-white/45", !bare && "bg-black/10")}>
                    <span data-testid="dice-loading-ellipsis" aria-label="Preparando dados" className="inline-flex min-w-12 justify-center">
                        <span className="animate-pulse [animation-delay:0ms]">.</span>
                        <span className="animate-pulse [animation-delay:180ms]">.</span>
                        <span className="animate-pulse [animation-delay:360ms]">.</span>
                    </span>
                </div>
            )}
            {visualError && (
                <div className={cn("absolute z-30 rounded-xl border border-amber-400/20 bg-amber-500/10 text-center font-medium text-amber-100", bare ? "inset-x-2 top-2 px-2 py-1 text-[11px]" : "inset-x-5 top-5 px-3 py-2 text-xs")}>
                    {visualError}
                </div>
            )}
            {bare && visualError && result && showStageResults && (
                <DiceResultTooltip roll={result} className="relative z-30 text-3xl font-bold">{result.total}</DiceResultTooltip>
            )}
            {!bare && <div className="pointer-events-none absolute inset-x-4 bottom-4 z-30 flex max-w-full flex-wrap items-center justify-center gap-2">
                {dice.map((die, index) => {
                    const hasValue = showStageResults || !result
                    const discarded = die.rollRole === "discarded"
                    return (
                        <span
                            key={`${die.sourceDice}-${die.dice}-${index}`}
                            data-testid="dice-visual-die"
                            data-dice={die.dice}
                            data-source-dice={die.sourceDice}
                            data-value={hasValue && typeof die.value === "number" ? die.value : undefined}
                            data-roll-role={die.rollRole}
                            className={cn("rounded-full border border-white/10 bg-black/35 px-3 py-1 text-xs font-black text-white/70 backdrop-blur", discarded && showStageResults && "line-through")}
                        >
                            {die.rollRole !== "single" && showStageResults && <span className="sr-only">{discarded ? "Descartado" : "Mantido"} </span>}
                            {die.sourceDice}{hasValue && typeof die.value === "number" ? ` ${die.value}` : ""}
                        </span>
                    )
                })}
            </div>}
        </div>
    )
}

