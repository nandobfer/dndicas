"use client"

import { useEffect, useRef } from "react"
import { ATLAS_LIMITS } from "../../atlas/constants"
import { clampCenter } from "../../atlas/camera"
import type { AtlasPoint } from "../../atlas/schema"
import type { Dimensions } from "../../maps/schema"
import type { Control } from "../maps/MapViewport"
import type { MapDraft } from "./AtlasMap"

const REACH = 16
const SLOP = 6

/** Desenha no mapa: um toque põe um ponto, arrastar um ponto do rascunho o move. No toque, arrastar fora deles move o mapa. */
export function useMarkDraft(control: Control | null, draft: MapDraft | null, image: Dimensions, onDraft: (points: AtlasPoint[]) => void) {
    const latest = useRef({ draft, onDraft })
    useEffect(() => {
        latest.current = { draft, onDraft }
    }, [draft, onDraft])
    const drafting = !!draft
    const { width, height } = image
    useEffect(() => {
        if (!control || !drafting) return
        /** O ponto do rascunho que o ponteiro leva; -1: um toque que ainda pode virar ponto. */
        let held = -1
        let from: AtlasPoint = { x: 0, y: 0 }
        let before: AtlasPoint[] = []
        const points = () => latest.current.draft?.points ?? []
        const move = (at: AtlasPoint) => latest.current.onDraft(points().map((point, i) => (i === held ? clampCenter(at, { width, height }) : point)))
        return control.addTool({
            priority: true,
            hold: () => false,
            start(at, event) {
                const reach = REACH / control.camera().zoom
                before = points()
                held = event.intent === "tap" ? -1 : before.findIndex((point) => Math.hypot(point.x - at.x, point.y - at.y) <= reach)
                from = at
                return held >= 0 || event.intent !== "drag"
            },
            move(at) {
                if (held >= 0) move(at)
            },
            finish(at) {
                if (held >= 0) return move(at)
                if (Math.hypot(at.x - from.x, at.y - from.y) * control.camera().zoom > SLOP) return
                const point = clampCenter(at, { width, height })
                const single = latest.current.draft?.shape === "point" || latest.current.draft?.shape === "label"
                latest.current.onDraft(single ? [point] : [...points(), point].slice(0, ATLAS_LIMITS.points))
            },
            cancel() {
                if (held >= 0) latest.current.onDraft(before)
            },
            key(event) {
                if (event.key === "Enter") {
                    const at = clampCenter(control.toWorld({ x: control.element().clientWidth / 2, y: control.element().clientHeight / 2 }), { width, height })
                    const single = latest.current.draft?.shape === "point" || latest.current.draft?.shape === "label"
                    latest.current.onDraft(single ? [at] : [...points(), at].slice(0, ATLAS_LIMITS.points))
                    return true
                }
                if (event.key !== "Backspace") return false
                latest.current.onDraft(points().slice(0, -1))
                return true
            },
        })
    }, [control, drafting, height, width])
}
