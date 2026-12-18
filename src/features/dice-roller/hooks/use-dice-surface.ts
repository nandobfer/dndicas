"use client"

import { useLayoutEffect, useRef, useState } from "react"
import { mountSharedSurface } from "../visual/shared-surface"
import type { DiceRollResponse } from "../types"

interface StageOptions {
    result: DiceRollResponse | null
    pendingRolls: DiceRollResponse[]
    standby: string | null
    onAnimationStateChange?: (animating: boolean) => void
    onRollComplete?: (roll: DiceRollResponse) => void
}

export function useDiceSurface(options: StageOptions) {
    const containerRef = useRef<HTMLDivElement>(null)
    const surface = useRef<ReturnType<typeof mountSharedSurface> | null>(null)
    const latest = useRef(options)
    const [isReady, setReady] = useState(false)
    const [visualError, setError] = useState("")
    const [animatingId, setAnimatingId] = useState<string | null>(null)
    const [settledId, setSettledId] = useState<string | null>(null)
    useLayoutEffect(() => { latest.current = options })

    useLayoutEffect(() => {
        const runtime = mountSharedSurface(containerRef.current!, {
            ready() { setReady(true); setError("") },
            error(message) { setError(message); setReady(false) },
            started({rollId}) {
                if (latest.current.result?.rollId !== rollId) return
                setError("")
                setAnimatingId(rollId)
                latest.current.onAnimationStateChange?.(true)
            },
            settled(roll, _elapsed, faces) {
                if (latest.current.result?.rollId === roll.rollId) {
                    if (!faces) setError(previous => previous || "Animação interrompida. Exibindo o resultado oficial.")
                    setSettledId(roll.rollId)
                    setAnimatingId(null)
                    latest.current.onAnimationStateChange?.(false)
                }
                latest.current.onRollComplete?.(roll)
            },
        })
        surface.current = runtime
        return () => {
            surface.current = null
            runtime.dispose()
        }
    }, [])

    const { result, standby, pendingRolls } = options
    useLayoutEffect(() => {
        if (!result) {
            if (isReady) setError("")
            setSettledId(null)
            setAnimatingId(null)
            surface.current?.standby(standby)
            return
        }
        for (const roll of pendingRolls) surface.current?.roll(roll, { dwellMs: 5000 })
    }, [pendingRolls, result, standby, isReady])

    return { containerRef, isReady, visualError, isAnimating: animatingId === result?.rollId, showStageResults: settledId === result?.rollId }
}
