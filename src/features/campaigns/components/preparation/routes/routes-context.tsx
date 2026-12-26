"use client"

import { createContext, useContext } from "react"
import type { RouteDrafts } from "../../../hooks/useRouteDrafts"
import type { SessionRouteActions } from "../../../hooks/useSessionRoutes"
import type { RouteKey } from "../../../session-routes/constants"
import type { RouteDto, SessionRoutesDto } from "../../../session-routes/dto"
import type { RouteSceneView } from "../../../session-routes/types"

/** A comparação aberta (DND-175): o que chegou do servidor, o caminho à vista e o que o mestre ainda não salvou. */
export interface RoutesScope {
    dto: SessionRoutesDto
    route: RouteDto
    key: RouteKey
    editable: boolean
    actions: SessionRouteActions
    texts: RouteDrafts
    sceneOf: (id: string) => RouteSceneView | undefined
    /** Leva à cena, no caminho à vista, e põe o foco nela. */
    show: (sceneId: string) => void
}
const Context = createContext<RoutesScope | null>(null)
export const RoutesProvider = Context.Provider
export function useRoutes(): RoutesScope {
    const value = useContext(Context)
    if (!value) throw new Error("Caminhos fora do contexto.")
    return value
}

const STEP = 5
const rounded = (minutes: number) => Math.max(STEP, Math.round(minutes / STEP) * STEP)
/** De onde partir ao mudar o tamanho de uma cena; o mestre ajusta. */
export const shorter = (before: number | null) => (before === null ? null : Math.min(before, rounded(before / 2)))
export const longer = (before: number | null) => (before === null ? null : rounded(before * 1.5))
