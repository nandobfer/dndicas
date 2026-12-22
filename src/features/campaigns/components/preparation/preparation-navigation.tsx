"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { parsePreparation, preparationQuery, type PreparationLocation } from "../../world/links"

/** Onde o mestre está na central de preparação (DND-124): na URL da página ou guardado por sessão na janela da mesa. */
export interface PreparationNavigation {
    location: PreparationLocation
    go: (next: Partial<PreparationLocation>) => void
    /** `true` na janela da mesa: nenhuma ação tira o mestre do jogo. */
    windowed: boolean
}

const Context = createContext<PreparationNavigation | null>(null)
export const PreparationNavigationProvider = Context.Provider
export const usePreparationNavigation = () => useContext(Context)

/**
 * O estado é local e a URL o acompanha (a History API do navegador, que o Next integra): a tela responde na hora e a busca
 * não disputa com uma navegação pendente. Trocar de área, de registro ou de item do plano cria um passo no histórico; filtros, não.
 */
export function useUrlPreparationNavigation(): PreparationNavigation {
    const params = useSearchParams()
    const [location, setLocation] = useState(() => parsePreparation(new URLSearchParams(params.toString())))
    const current = useRef(location)
    const show = useCallback((next: PreparationLocation) => {
        current.current = next
        setLocation(next)
    }, [])
    useEffect(() => {
        const back = () => show(parsePreparation(new URLSearchParams(window.location.search)))
        window.addEventListener("popstate", back)
        return () => window.removeEventListener("popstate", back)
    }, [show])
    const go = useCallback(
        (change: Partial<PreparationLocation>) => {
            const before = current.current
            const next = { ...before, ...change }
            const query = preparationQuery(next)
            if (query === preparationQuery(before)) return
            const url = `${window.location.pathname}${query ? `?${query}` : ""}`
            if (next.area !== before.area || next.record !== before.record || next.item !== before.item) window.history.pushState(null, "", url)
            else window.history.replaceState(null, "", url)
            show(next)
        },
        [show],
    )
    return useMemo(() => ({ location, go, windowed: false }), [location, go])
}

const storageKey = (userId: string, campaignId: string) => `preparacao:${userId}:${campaignId}`

function stored(key: string): PreparationLocation {
    try {
        return parsePreparation(new URLSearchParams(window.sessionStorage.getItem(key) ?? ""))
    } catch {
        return parsePreparation(new URLSearchParams())
    }
}

/** Janela da mesa: reabre onde o mestre estava, por pessoa e campanha, até a aba do navegador fechar. */
export function useSessionPreparationNavigation(userId: string, campaignId: string): PreparationNavigation {
    const key = storageKey(userId, campaignId)
    const [location, setLocation] = useState(() => stored(key))
    useEffect(() => {
        try {
            window.sessionStorage.setItem(key, preparationQuery(location))
        } catch {
            /* Sem armazenamento, a janela só não lembra a posição. */
        }
    }, [key, location])
    const go = useCallback((change: Partial<PreparationLocation>) => setLocation((before) => ({ ...before, ...change })), [])
    return useMemo(() => ({ location, go, windowed: true }), [location, go])
}
