"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { usePreparationVisit } from "../../hooks/usePreparationTelemetry"
import { isNetworkStep } from "../../network/links"
import { parsePreparation, preparationQuery, type PreparationLocation } from "../../world/links"

/** Onde o mestre está na central de preparação (DND-124): na URL da página ou guardado por sessão na janela da mesa. */
export interface PreparationNavigation {
    location: PreparationLocation
    /** `replace`: não cria um passo no histórico (virar a página de um livro). */
    go: (next: Partial<PreparationLocation>, options?: { replace?: boolean }) => void
    /** `true` na janela da mesa: nenhuma ação tira o mestre do jogo. */
    windowed: boolean
}

const Context = createContext<PreparationNavigation | null>(null)
export const PreparationNavigationProvider = Context.Provider
export const usePreparationNavigation = () => useContext(Context)

const PLACE_FIELDS = ["area", "record", "item", "prep", "script", "encounter", "arcs", "arc", "atlas", "spot"] as const

/** Ir a um item ou à comparação fecha os ajustes, que ocupam o lugar da linha do tempo (DND-134). Ir a uma área fecha a simulação, que fica por cima dela, e ir a outro lugar tira o destaque do trecho (DND-143). Abrir um roteiro sai das listas de lugares e de encontros (DND-174). */
export const movePreparation = (before: PreparationLocation, change: Partial<PreparationLocation>): PreparationLocation => ({ ...before, ...(change.item || change.divergence || change.compare ? { adjust: null } : {}), ...(change.area ? { simulate: null } : {}), ...(PLACE_FIELDS.some((field) => field in change) ? { mark: null } : {}), ...(change.script ? { part: null } : {}), ...change })

/**
 * O estado é local e a URL o acompanha (a History API do navegador, que o Next integra): a tela responde na hora e a busca
 * não disputa com uma navegação pendente. Trocar de área, de registro, de item do plano ou da proposta, dos ajustes, dos caminhos de duração, da simulação, de lugar num material de mapa no atlas ou de lugar na rede cria um passo no histórico; filtros, não.
 */
export function useUrlPreparationNavigation(): PreparationNavigation {
    const params = useSearchParams()
    const [location, setLocation] = useState(() => parsePreparation(new URLSearchParams(params.toString())))
    const current = useRef(location)
    const visit = usePreparationVisit()
    const show = useCallback(
        (next: PreparationLocation) => {
            visit?.moved()
            current.current = next
            setLocation(next)
        },
        [visit],
    )
    useEffect(() => {
        const back = () => show(parsePreparation(new URLSearchParams(window.location.search)))
        window.addEventListener("popstate", back)
        return () => window.removeEventListener("popstate", back)
    }, [show])
    const go = useCallback(
        (change: Partial<PreparationLocation>, { replace = false }: { replace?: boolean } = {}) => {
            const before = current.current
            const next = movePreparation(before, change)
            const query = preparationQuery(next)
            if (query === preparationQuery(before)) return
            const url = `${window.location.pathname}${query ? `?${query}` : ""}`
            const step = (["area", "record", "item", "material", "version", "place", "proposal", "prep", "adjust", "script", "cast", "castScenes", "ready", "part", "encounter", "simulate", "atlas"] as const).some((field) => next[field] !== before[field]) || Boolean(next.routes) !== Boolean(before.routes) || isNetworkStep(before.network, next.network)
            if (step && !replace) window.history.pushState(null, "", url)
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
    const visit = usePreparationVisit()
    const go = useCallback(
        (change: Partial<PreparationLocation>) => {
            visit?.moved()
            setLocation((before) => movePreparation(before, change))
        },
        [visit],
    )
    return useMemo(() => ({ location, go, windowed: true }), [location, go])
}
