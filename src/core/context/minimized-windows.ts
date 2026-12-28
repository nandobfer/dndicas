import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react"

/** Altura ocupada pela barra de janelas minimizadas, publicada no `<html>`; sem janelas, a variável sai. */
export const MINIMIZED_WINDOWS_HEIGHT_VAR = "--minimized-windows-height"

export type MinimizedWindow = {
    id: string
    title: string
    /** Lugar na barra: cresce a cada minimização, junto com as janelas do `WindowProvider`. */
    order: number
    hidden: boolean
    restore: () => void
    close: () => void
}

let sequence = 0
export const nextMinimizedOrder = () => ++sequence

const none: MinimizedWindow[] = []
let entries = none
const listeners = new Set<() => void>()
const change = (next: MinimizedWindow[]) => {
    entries = next
    listeners.forEach((notify) => notify())
}
const subscribe = (notify: () => void) => {
    listeners.add(notify)
    return () => void listeners.delete(notify)
}

/** Janelas de fora do `WindowProvider` que estão na barra. */
export const useMinimizedWindows = () => useSyncExternalStore(subscribe, () => entries, () => none)

/**
 * Põe uma janela que não é do `WindowProvider` na mesma barra das entidades. Ela continua montada e escondida por quem a
 * desenha: a barra só mostra o título e devolve os cliques de restaurar e de fechar.
 */
export function useMinimizedWindow({ id, title, minimized, hidden = false, restore, close }: {
    id: string
    title: string
    minimized: boolean
    /** Minimizada, mas fora da tela com o resto do contexto dela: sai da barra e volta no mesmo lugar. */
    hidden?: boolean
    restore: () => void
    close: () => void
}) {
    const latest = useRef({ title, hidden, restore, close })
    useLayoutEffect(() => {
        latest.current = { title, hidden, restore, close }
    })
    useEffect(() => {
        if (!minimized) return
        const { title, hidden } = latest.current
        change([...entries, { id, title, hidden, order: nextMinimizedOrder(), restore: () => latest.current.restore(), close: () => latest.current.close() }])
        return () => change(entries.filter((entry) => entry.id !== id))
    }, [id, minimized])
    useEffect(() => {
        if (entries.some((entry) => entry.id === id && (entry.title !== title || entry.hidden !== hidden)))
            change(entries.map((entry) => (entry.id === id ? { ...entry, title, hidden } : entry)))
    }, [id, title, hidden])
}
