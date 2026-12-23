"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useAuth } from "@/core/hooks/useAuth"
import { clampCenter, savedView, saveView } from "../../atlas/camera"
import type { AtlasPoint } from "../../atlas/schema"
import { fitToViewport, screenToWorld, type Camera, type Point } from "../../maps/geometry"
import type { Dimensions } from "../../maps/schema"
import type { Control } from "../maps/MapViewport"

const SAVE_MS = 200
const PAN = 60
const PANS: Record<string, Point> = { ArrowLeft: { x: -PAN, y: 0 }, ArrowRight: { x: PAN, y: 0 }, ArrowUp: { x: 0, y: -PAN }, ArrowDown: { x: 0, y: PAN } }

/** Lembra e devolve a vista de cada mapa. A lembrança é relativa ao mapa inteiro, então vale em qualquer tamanho de tela. */
export function useAtlasCamera(campaignId: string, placeId: string, image: Dimensions) {
    const { userId } = useAuth()
    const [control, setControl] = useState<Control | null>(null)
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
    const { width, height } = image
    const viewOf = useCallback((camera: Camera, view: Dimensions) => ({ center: clampCenter(screenToWorld(camera, { x: view.width / 2, y: view.height / 2 }), { width, height }), zoom: camera.zoom / fitToViewport(view, { width, height }).zoom }), [width, height])

    /** Chamado a cada quadro. */
    const remember = useCallback(
        (camera: Camera, view: Dimensions) => {
            clearTimeout(timer.current)
            timer.current = setTimeout(() => userId && saveView(userId, campaignId, placeId, viewOf(camera, view)), SAVE_MS)
        },
        [campaignId, placeId, userId, viewOf],
    )

    useEffect(() => {
        if (!control) return
        const canvas = control.element()
        let size = { width: 0, height: 0 }
        const restore = () => {
            const view = userId ? savedView(userId, campaignId, placeId) : null
            control.fit()
            if (!view) return
            control.zoom(view.zoom)
            control.centerOn(clampCenter(view.center, { width, height }))
        }
        const observer = new ResizeObserver(() => {
            const next = { width: canvas.clientWidth, height: canvas.clientHeight }
            // Aba oculta mede 0×0; ao voltar, vale a vista guardada.
            if (!next.width || !next.height || (next.width === size.width && next.height === size.height)) return
            size = next
            // O quadro do tamanho antigo não pode trocar a vista guardada.
            clearTimeout(timer.current)
            restore()
        })
        restore()
        observer.observe(canvas)
        const keys = control.addTool({
            start: () => false,
            move: () => undefined,
            finish: () => undefined,
            cancel: () => undefined,
            key(event) {
                if (event.ctrlKey || event.metaKey || event.altKey) return false
                const step = PANS[event.key]
                if (step) control.centerOn(control.toWorld({ x: canvas.clientWidth / 2 + step.x, y: canvas.clientHeight / 2 + step.y }))
                else if (event.key === "+" || event.key === "=") control.zoom(1.25)
                else if (event.key === "-") control.zoom(0.8)
                else if (event.key === "0") control.fit()
                else return false
                return true
            },
        })
        return () => {
            observer.disconnect()
            keys()
            // A última vista antes de sair do mapa, sem esperar o intervalo.
            clearTimeout(timer.current)
            if (userId && canvas.clientWidth && canvas.clientHeight) saveView(userId, campaignId, placeId, viewOf(control.camera(), { width: canvas.clientWidth, height: canvas.clientHeight }))
        }
    }, [campaignId, control, height, placeId, userId, viewOf, width])

    /** Leva o ponto ao centro só quando ele está fora da vista. */
    const reveal = useCallback(
        (point: AtlasPoint) => {
            if (!control) return
            const canvas = control.element()
            const { x, y } = control.toScreen(point)
            if (x < 24 || y < 24 || x > canvas.clientWidth - 24 || y > canvas.clientHeight - 24) control.centerOn(point)
        },
        [control],
    )
    return { control, setControl, remember, reveal }
}
