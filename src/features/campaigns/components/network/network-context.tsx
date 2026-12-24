"use client"

import { createContext, useCallback, useContext, useMemo, useState } from "react"
import type { JournalEntryKind } from "../../journal/constants"
import type { JournalMemberOption } from "../../journal/types"
import { buildGraph, hiddenAround, pathPairs, shortestPath, shownNodes, type NetworkGraph, type NetworkPath, type ShownNode } from "../../network/graph"
import { placeNodes, type Point } from "../../network/layout"
import type { NetworkPlace, NetworkSpot } from "../../network/links"
import type { NetworkDto, NetworkLinkDto, NetworkNodeDto } from "../../network/types"

export type NetworkGo = (next: Partial<NetworkSpot>) => void
export type NetworkDialog = { type: "create"; from: string; to: string | null } | { type: "edit" | "change" | "remove"; link: NetworkLinkDto }

/** O que a rede sabe da tela em que está. */
export interface NetworkSurface {
    campaignId: string
    place: NetworkPlace
    /** Numa janela da mesa ou do lobby: as sessões abrem em outra aba, sem tirar ninguém do jogo. */
    windowed: boolean
    members: readonly JournalMemberOption[]
    /** Abre a entrada por cima da rede. Ausente em "Ver como jogador": a janela mostraria o que o mestre vê. */
    openEntry?: (id: string, kind: JournalEntryKind) => void
    editEntry?: (id: string) => void
    /** Só na preparação. */
    onTimeline?: (id: string) => void
}

export interface NetworkModel extends NetworkSurface {
    data: NetworkDto
    spot: NetworkSpot
    go: NetworkGo
    graph: NetworkGraph
    /** Todas as entradas que o leitor recebeu, mesmo as que o filtro tira do mapa. */
    all: ReadonlyMap<string, NetworkNodeDto>
    focus: string
    /** O que está à mostra, na ordem em que apareceu, e quem abriu cada um. */
    shown: readonly ShownNode[]
    parents: ReadonlyMap<string, string | null>
    points: ReadonlyMap<string, Point>
    wide: boolean
    path: NetworkPath | null
    onPath: ReadonlySet<string>
    pathLines: ReadonlySet<string>
    /** As entradas abertas pela pessoa; a última é a que acabou de crescer. */
    expansions: readonly string[]
    /** Vizinhos que ainda não estão à mostra. */
    more: (id: string) => number
    expand: (id: string) => void
    canEdit: boolean
    ask: (dialog: NetworkDialog) => void
}

const Context = createContext<NetworkModel | null>(null)
export const NetworkProvider = Context.Provider
export function useNetwork() {
    const model = useContext(Context)
    if (!model) throw new Error("Use as peças da rede dentro de <NetworkProvider>.")
    return model
}

const NO_EXPANSIONS: readonly string[] = []

/** Quem já tem lugar não se move enquanto o centro for o mesmo; com outro centro, a conta recomeça. */
function usePoints(focus: string, shown: readonly ShownNode[], wide: boolean) {
    const [state, setState] = useState(() => ({ focus, shown, wide, points: placeNodes(shown, undefined, wide) }))
    if (state.focus === focus && state.shown === shown && state.wide === wide) return state.points
    const points = placeNodes(shown, state.focus === focus && state.wide === wide ? state.points : undefined, wide)
    setState({ focus, shown, wide, points })
    return points
}

/** As contas da rede sobre o que o servidor entregou, comuns ao mapa e à lista. */
export function useNetworkModel({ surface, data, spot, go, focus, wide, ask }: { surface: NetworkSurface; data: NetworkDto; spot: NetworkSpot; go: NetworkGo; focus: string; /** Tela larga: o mapa se abre para os lados. */ wide: boolean; ask: (dialog: NetworkDialog) => void }): NetworkModel {
    const { kinds, natures, ended, to, doubtful } = spot
    const graph = useMemo(() => buildGraph(data, { kinds, natures, ended }, [focus, to]), [data, kinds, natures, ended, focus, to])
    const all = useMemo(() => new Map(data.nodes.map((node) => [node.id, node])), [data.nodes])
    const path = useMemo(() => (to && to !== focus ? shortestPath(graph, focus, to, { doubtful }) : null), [graph, focus, to, doubtful])
    const [grown, setGrown] = useState<{ focus: string; ids: readonly string[] }>({ focus, ids: NO_EXPANSIONS })
    const expansions = grown.focus === focus ? grown.ids : NO_EXPANSIONS
    const shown = useMemo(() => shownNodes(graph, focus, expansions, path?.nodes), [graph, focus, expansions, path])
    const points = usePoints(focus, shown, wide)
    const expand = useCallback((id: string) => setGrown((before) => ({ focus, ids: [...(before.focus === focus ? before.ids : NO_EXPANSIONS), id] })), [focus])
    return useMemo(() => {
        const parents = new Map(shown.map((node) => [node.id, node.parent]))
        const visible = new Set(parents.keys())
        return { ...surface, data, spot, go, graph, all, focus, shown, parents, points, wide, path, onPath: new Set(path?.nodes), pathLines: pathPairs(path?.nodes ?? []), expansions, more: (id) => hiddenAround(graph, id, visible), expand, canEdit: data.canEdit, ask }
    }, [surface, data, spot, go, graph, all, focus, shown, points, wide, path, expansions, expand, ask])
}
