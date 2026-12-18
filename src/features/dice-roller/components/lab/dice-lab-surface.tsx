"use client"

import { useEffect, useRef, useState } from "react"
import { GlassButton } from "@/components/ui/glass-button"
import { createBox, disposeBox, engines, type Engine } from "../../visual/adapters"
import { compareFaces, sampleFrames } from "../../visual/benchmark"
import { mountDiceSurface } from "../../visual/dice-surface"
import type { DiceRollResponse } from "../../types"

export interface LabThrow {
    result: DiceRollResponse
    color: string
    replay: number
}

const backgrounds = {
    Pedra: "repeating-linear-gradient(45deg,#273548,#273548 20px,#324157 20px,#324157 40px)",
    Escuro: "#12161f",
    Claro: "#e7dfcc",
}

export type LabBackground = keyof typeof backgrounds
export type LabSize = "Livre" | "Compacto" | "Expandido"
interface Props {
    engine: Engine
    rolls: LabThrow[]
    sounds: boolean
    background: LabBackground
    size: LabSize
}

let serial = 0
// A comparação pode compilar três conjuntos de shaders na mesma thread.
const LAB_TIMEOUT_MS = 30_000
export function DiceLabSurface({ engine, rolls, sounds, background, size }: Props) {
    const host = useRef<HTMLDivElement>(null)
    const surface = useRef<ReturnType<typeof mountDiceSurface> | null>(null)
    const active = useRef(new Map<string, number>())
    const samples = useRef(new Map<string, ReturnType<typeof sampleFrames>>())
    const [status, setStatus] = useState<Record<string, string>>({})
    const [init, setInit] = useState("Preparando…")
    const [clicks, setClicks] = useState(0)
    const [recovery, setRecovery] = useState(0)
    const [error, setError] = useState("")

    useEffect(() => {
        const node = host.current!
        setStatus({})
        setError("")
        setInit("Preparando…")
        const runtime = mountDiceSurface(node, engine, async () => {
            const container = document.createElement("div")
            container.id = `dice-lab-${++serial}`
            container.style.cssText = "position:absolute;inset:0"
            node.appendChild(container)
            try {
                const box = await createBox(engine, container, sounds)
                return { box, release() { container.remove(); disposeBox(box) } }
            } catch (cause) {
                container.remove()
                throw cause
            }
        }, {
            ready(ms) { setInit(`Início ${Math.round(ms)} ms`); setError("") },
            started({ rollId }) {
                samples.current.set(rollId, sampleFrames())
                setStatus(prev => ({ ...prev, [rollId]: "Rolando…" }))
            },
            settled(result, ms, faces) {
                const id = result.rollId
                const metrics = samples.current.get(id)?.()
                samples.current.delete(id)
                const label = faces ? `${compareFaces(result, faces) ? "Faces conferem" : "Divergência"} (${faces.join(", ")}) · ${Math.round(ms)} ms · ${metrics}` : "Somente resultado numérico"
                setStatus(prev => ({ ...prev, [id]: label }))
            },
            error(message) { setInit("3D indisponível"); setError(message) },
        }, LAB_TIMEOUT_MS)
        surface.current = runtime
        const running = samples.current
        const ids = active.current
        return () => {
            running.forEach(stop => stop())
            running.clear()
            ids.clear()
            runtime.dispose()
            surface.current = null
        }
    }, [engine, sounds, recovery])

    useEffect(() => {
        const runtime = surface.current!
        const incoming = new Map(rolls.map(roll => [roll.result.rollId, roll.replay]))
        for (const [id, replay] of active.current) {
            if (incoming.get(id) === replay) continue
            samples.current.get(id)?.()
            samples.current.delete(id)
            if (rolls.length) runtime.remove(id)
            active.current.delete(id)
            setStatus(prev => { const next = { ...prev }; delete next[id]; return next })
        }
        if (!rolls.length) runtime.clear()
        for (const { result, color, replay } of rolls) {
            if (active.current.has(result.rollId)) continue
            active.current.set(result.rollId, replay)
            runtime.roll(result, { color })
        }
    }, [rolls, engine, sounds, recovery])

    function loseContext() {
        const canvas = host.current?.querySelector("canvas")
        const gl = canvas?.getContext("webgl2") ?? canvas?.getContext("webgl")
        const extension = gl?.getExtension("WEBGL_lose_context")
        if (extension) extension.loseContext()
        else setError("Simulação indisponível neste navegador.")
    }

    return <section className="min-w-0 space-y-3 rounded-2xl border border-white/10 bg-black/20 p-3">
        <header className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">{engines[engine]}</h2>
            <span className="font-mono text-xs text-white/60">{init}</span>
        </header>
        {engine !== "lambersond" && <p className="text-xs text-amber-200">Em lançamentos simultâneos, este motor pode interromper o anterior.</p>}
        {engine === "lambersond" && <p className="text-xs text-emerald-200">Motor do site · lançamentos independentes</p>}
        <div className="relative mx-auto min-h-40 min-w-40 max-w-full resize overflow-hidden rounded-xl"
            style={{ background: backgrounds[background], width: size === "Compacto" ? 240 : "100%", height: size === "Expandido" ? "70dvh" : size === "Compacto" ? 190 : 320 }}>
            <button className="absolute bottom-3 left-3 rounded-lg border border-white/30 bg-black/60 px-3 py-2 text-xs text-white" onClick={() => setClicks(n => n + 1)}>Testar fundo · {clicks}</button>
            <div ref={host} className="pointer-events-none absolute inset-0" aria-hidden="true" />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-white/60">
            <span>Arraste o canto inferior direito</span>
            <GlassButton size="sm" variant="outline" onClick={error ? () => setRecovery(n => n + 1) : loseContext}>{error ? "Reiniciar 3D" : "Perder WebGL"}</GlassButton>
        </div>
        {error && <p role="alert" className="text-sm text-amber-300">{error}</p>}
        <ol className="space-y-1 text-xs text-white/75" aria-live="polite">
            {rolls.map(({ result, color }, index) => <li key={result.rollId} className="border-l-4 pl-2" style={{ borderColor: color }}>#{index + 1} · {status[result.rollId] ?? "Preparando…"}</li>)}
        </ol>
    </section>
}
