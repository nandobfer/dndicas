"use client"

import { useLayoutEffect, useState } from "react"

/** Abaixo disto a lista é o padrão, e o painel toma o lugar dela em vez de ficar ao lado. */
export const WIDE = 900

/** Largura do espaço que a tela tem, não da janela: na mesa ela mora numa janela estreita. */
export function useWidth() {
    const [width, setWidth] = useState(0)
    const [element, ref] = useState<HTMLDivElement | null>(null)
    useLayoutEffect(() => {
        if (!element) return
        // Com a aba oculta não há largura: vale a última.
        const measure = () => element.clientWidth && setWidth(element.clientWidth)
        measure()
        if (typeof ResizeObserver === "undefined") return
        const observer = new ResizeObserver(measure)
        observer.observe(element)
        return () => observer.disconnect()
    }, [element])
    return [width, ref] as const
}
