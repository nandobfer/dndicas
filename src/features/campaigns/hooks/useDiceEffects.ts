import { createContext, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import type { Control } from "../components/maps/MapViewport"
import { DiceEffects, lowest, type DiceLevel } from "../engine/dice-effects"
import type { Handle } from "../engine/resources"
import { useQuality } from "../table/quality"
import { useMeasureEngine } from "./useTableEngine"

/** Mapa sob os dados. É ele que responde pela memória da cena. */
export const DiceMapContext = createContext<Control | null>(null)

/** Quanto efeito os dados podem ter agora, pela escolha da pessoa, pela memória e pela fluidez da mesa. */
export function useDiceEffects() {
    const engine = useMeasureEngine(),
        [own] = useState(() => new DiceEffects()),
        effects = engine?.dice ?? own,
        { quality, effects: allowed, limited } = useQuality(),
        // O `useReducedMotion` do Framer Motion só lê a preferência ao montar.
        still = useMediaQuery("(prefers-reduced-motion: reduce)"),
        adapted = useSyncExternalStore(effects.subscribe, effects.level, effects.level)
    /** A escolha e a memória. A fluidez entra depois e só limita o que ainda vai rolar. */
    const ceiling: DiceLevel = still || !allowed.dice ? "numeric" : allowed.blur ? "full" : "economic"
    return { engine, effects, ceiling, level: lowest(ceiling, adapted), limited, numeric: still || quality === "low" ? ("preference" as const) : ("capacity" as const) }
}

/** Soma os Canvas dos dados à estimativa da cena e solta o motor quando o mapa é esvaziado fora da tela. */
export function useDiceCanvas(rest: () => void) {
    const map = useContext(DiceMapContext),
        bytes = useRef(0),
        handle = useRef<Handle>(undefined),
        latest = useRef(rest)
    useLayoutEffect(() => {
        latest.current = rest
    })
    useLayoutEffect(() => {
        const own = (handle.current = map?.track?.("canvas", bytes.current)),
            off = map?.onRest?.(() => latest.current())
        return () => {
            off?.()
            own?.release()
            handle.current = undefined
        }
    }, [map])
    const [held] = useState(() => (next: number) => {
        bytes.current = next
        handle.current?.resize(next)
    })
    return held
}
