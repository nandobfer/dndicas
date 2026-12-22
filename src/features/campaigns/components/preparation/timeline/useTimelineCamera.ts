"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { useReactFlow, useStore } from "@xyflow/react"
import { useReducedMotion } from "framer-motion"
import { followBox, frameBox, PLAN_ZOOM, revealBox, type PlanViewport } from "../../../plan/camera"
import type { PlanBox } from "../../../plan/layout"
import { FOCUS_ZOOM, planLevel, type PlanLevel } from "../../../plan/view"
import { useTimeline } from "./timeline-context"

export const FOCUS_MS = 300
const REVEAL_MS = 150
const FIT = { min: PLAN_ZOOM.min, max: FOCUS_ZOOM.chapter.max }
const HISTORY = 30

/** Nível do zoom de agora. No limite entre dois, fica o que já estava. */
export function useTimelineLevel(): PlanLevel {
    const [level, setLevel] = useState<PlanLevel>()
    const now = useStore((state) => planLevel(state.transform[2], level))
    if (now !== level) setLevel(now)
    return now
}

/**
 * A câmera só se move a pedido: abrir um item, voltar, ajustar ou andar pelo teclado. Uma edição nunca reenquadra: se ela
 * desloca o item em foco, a câmera compensa e ele fica no mesmo ponto da tela.
 */
export function useTimelineCamera({ selected, start, right, onOpen }: { selected: string | null; /** Onde a tela abre. */ start: string | null; right: number; onOpen: (id: string | null) => void }) {
    const { layout, tree } = useTimeline()
    const flow = useReactFlow()
    const width = useStore((state) => state.width)
    const height = useStore((state) => state.height)
    const still = useReducedMotion()
    const started = useRef(false)
    const anchor = useRef(selected ?? start)
    const last = useRef(selected)
    const past = useRef<{ item: string | null; viewport: PlanViewport }[]>([])
    const [canGoBack, setCanGoBack] = useState(false)

    const go = useCallback((viewport: PlanViewport, duration: number) => void flow.setViewport(viewport, { duration: still ? 0 : duration }), [flow, still])
    const viewOf = useCallback(
        (id: string, inset: number) => {
            const node = tree.byId.get(id)
            const box = layout.boxes.get(id)
            return node && box ? frameBox(box, { width, height, right: inset }, FOCUS_ZOOM[node.kind]) : null
        },
        [tree, layout, width, height],
    )
    const remember = useCallback((item: string | null) => {
        past.current = [...past.current.slice(1 - HISTORY), { item, viewport: flow.getViewport() }]
        setCanGoBack(true)
    }, [flow])

    const fit = useCallback(
        (duration = FOCUS_MS) => {
            if (duration) remember(last.current)
            anchor.current = null
            go(frameBox(layout.bounds, { width, height, right: 0 }, FIT), duration)
        },
        [go, layout, width, height, remember],
    )
    const focus = useCallback(
        (id: string) => {
            const view = viewOf(id, right)
            if (!view) return
            remember(last.current === id ? anchor.current : last.current)
            anchor.current = id
            go(view, FOCUS_MS)
        },
        [viewOf, right, remember, go],
    )
    const frameArc = useCallback(
        (box: PlanBox) => {
            remember(last.current)
            anchor.current = null
            go(frameBox(box, { width, height, right: 0 }, FIT), FOCUS_MS)
        },
        [go, width, height, remember],
    )
    const reveal = useCallback(
        (id: string) => {
            const box = layout.boxes.get(id)
            const now = flow.getViewport()
            const next = box && revealBox(now, box, { width, height, right })
            if (next && next !== now) go(next, REVEAL_MS)
            anchor.current = id
        },
        [layout, flow, width, height, right, go],
    )
    const back = useCallback(() => {
        const step = past.current.pop()
        setCanGoBack(past.current.length > 0)
        if (!step) return
        const item = step.item && tree.byId.has(step.item) ? step.item : null
        last.current = item
        anchor.current = item
        onOpen(item)
        go(step.viewport, FOCUS_MS)
    }, [go, onOpen, tree])

    // A tela só ganha tamanho depois de montar (ou de a aba aparecer).
    useEffect(() => {
        if (started.current || !width || !height) return
        started.current = true
        const id = selected ?? start
        const view = id && viewOf(id, selected ? right : 0)
        if (view) go(view, 0)
        else go(frameBox(layout.bounds, { width, height, right: 0 }, FIT), 0)
    }, [width, height, selected, start, right, viewOf, go, layout])

    const drawn = useRef(layout)
    useLayoutEffect(() => {
        const before = drawn.current
        drawn.current = layout
        const id = anchor.current
        const [from, to] = id ? [before.boxes.get(id), layout.boxes.get(id)] : []
        if (started.current && from && to && (from.x !== to.x || from.y !== to.y)) go(followBox(flow.getViewport(), from, to), 0)
    }, [layout, flow, go])

    // Vale para o clique, a lista, um aviso, o botão voltar do navegador ou um link.
    useEffect(() => {
        if (!started.current || last.current === selected) return
        if (selected) focus(selected)
        last.current = selected
    }, [selected, focus])

    return { fit, focus, frameArc, reveal, back, canGoBack }
}
