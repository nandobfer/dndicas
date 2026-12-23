"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react"
import type { LineMark } from "../../../../plan/line-view"

const OPEN_MS = 120
/** Tempo para o ponteiro atravessar do ponto até a prévia. */
const CLOSE_MS = 200

export interface OpenPreview {
    /** O ponto como estava ao abrir: aproximar ou abrir um item não troca o que está sendo lido. */
    mark: LineMark
    pinned: boolean
}

const LAYERS = "[role=menu],[role=listbox],[role=dialog],[role=alertdialog]"

/**
 * A prévia abre ao passar o mouse ou ao chegar pelo teclado e se fixa no clique, no toque ou no Enter. Fecha com Esc, ao tocar
 * fora ou, sem estar fixada, quando o ponteiro ou o foco vão embora.
 */
export function useLinePreview({ root, onEscape }: { root: RefObject<HTMLElement | null>; /** Fechada pelo Esc: o foco volta ao ponto. */ onEscape: (id: string) => void }) {
    const [preview, setPreview] = useState<OpenPreview | null>(null)
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
    const hold = useCallback(() => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = null
    }, [])
    useEffect(() => hold, [hold])
    const close = useCallback(() => {
        hold()
        setPreview(null)
    }, [hold])
    const actions = useMemo(
        () => ({
            hold,
            close,
            /** O ponteiro chegou a um ponto. */
            enter: (mark: LineMark) => {
                hold()
                timer.current = setTimeout(() => setPreview((now) => (now?.pinned || now?.mark.id === mark.id ? now : { mark, pinned: false })), OPEN_MS)
            },
            /** O ponteiro ou o foco saíram do ponto ou da prévia. */
            leave: () => {
                hold()
                timer.current = setTimeout(() => setPreview((now) => (now?.pinned ? now : null)), CLOSE_MS)
            },
            show: (mark: LineMark) => {
                hold()
                setPreview((now) => (now?.mark.id === mark.id ? now : { mark, pinned: false }))
            },
            pin: (mark: LineMark) => {
                hold()
                setPreview((now) => ({ mark: now?.mark.id === mark.id ? now.mark : mark, pinned: true }))
            },
            /** Mover a linha leva embora a prévia que ninguém fixou. */
            drift: () => {
                hold()
                setPreview((now) => (now?.pinned ? now : null))
            },
        }),
        [hold, close],
    )

    const id = preview?.mark.id ?? null
    useEffect(() => {
        if (!id) return
        /** Um menu ou uma janela aberta por cima cuida do próprio Esc e dos próprios cliques; o painel de detalhes também. */
        const elsewhere = (target: EventTarget | null) => {
            const layer = target instanceof Element ? target.closest(LAYERS) : null
            return layer !== null && !layer.contains(root.current)
        }
        const inPanel = (target: EventTarget | null) => target instanceof Element && target.closest("[data-testid=plan-item-panel]") !== null
        const key = (event: KeyboardEvent) => {
            if (event.key !== "Escape" || elsewhere(event.target) || inPanel(event.target) || document.querySelector("[role=menu]")) return
            event.preventDefault()
            event.stopPropagation()
            close()
            onEscape(id)
        }
        const click = ({ target }: MouseEvent) => {
            if (!(target instanceof Element) || !target.isConnected || elsewhere(target) || inPanel(target) || target.closest("[data-line-keep]")) return
            close()
        }
        window.addEventListener("keydown", key, true)
        document.addEventListener("click", click)
        return () => {
            window.removeEventListener("keydown", key, true)
            document.removeEventListener("click", click)
        }
    }, [id, root, close, onEscape])

    return { preview, ...actions }
}
