"use client"
import { useEffect, useRef } from "react"

/** Atualiza em segundo plano quando uma aba oculta da Preparação volta a aparecer, sem limpar o conteúdo mostrado. */
export function useRefreshOnShow(active: boolean, refresh: () => unknown) {
    const was = useRef(active),
        latest = useRef(refresh)
    useEffect(() => {
        latest.current = refresh
    })
    useEffect(() => {
        if (active && !was.current) void latest.current()
        was.current = active
    }, [active])
}
