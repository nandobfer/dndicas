"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react"
import { anchorOf, chainOf, COMPARE_LAYERS, compareTimelines, countMarks, filterDivergences, isFiltering, NO_FILTER, type CompareLayer, type Comparison, type DivergenceFilter } from "../../../../divergence/compare"
import type { DivergencesDto } from "../../../../divergence/dto"
import { FRAME_MS, playbackFrames, type PlaybackFrame } from "../../../../divergence/playback"
import type { Divergence } from "../../../../divergence/types"
import { useCampaignDivergences, useDivergenceActions, type DivergenceActions } from "../../../../hooks/useCampaignDivergences"
import { useCampaignPlanVersion } from "../../../../hooks/useCampaignPlan"
import { planIssues } from "../../../../plan/reachability"
import type { CampaignPlanDto } from "../../../../plan/types"
import { filterPlan, type PlanFilter, type PlanStage } from "../../../../plan/view"
import type { PreparationNavigation } from "../../preparation-navigation"
import { planModel, type TimelineModel } from "../timeline-context"

/** O passado vivido, com os improvisos, seguido do futuro que vale hoje: é o que a tela mostra sem comparar. */
const DEFAULT_LAYERS: ReadonlySet<CompareLayer> = new Set(["lived", "current"])
const NOTHING: ReadonlySet<string> = new Set()
const NO_ROWS: readonly Divergence[] = []

export interface Playback {
    frames: readonly PlaybackFrame[]
    /** Nulo: a reprodução está fechada. */
    frame: PlaybackFrame | null
    index: number
    playing: boolean
    start: () => void
    stop: () => void
    toggle: () => void
    step: (by: 1 | -1) => void
}

export interface ComparisonView {
    data: DivergencesDto
    comparison: Comparison
    actions: DivergenceActions
    /** As que passam nos filtros e, na reprodução, já são conhecidas. */
    list: readonly Divergence[]
    /** Abre uma divergência (pela chave) ou um item que só existe na comparação (pelo id dele). */
    open: (id: string | null) => void
    opened: Divergence | null
    ghost: string | null
    layers: ReadonlySet<CompareLayer>
    toggleLayer: (layer: CompareLayer) => void
    /** Há um plano original para comparar. */
    hasOriginal: boolean
    originalFailed: boolean
    retryOriginal: () => void
    filter: DivergenceFilter
    setFilter: (filter: DivergenceFilter) => void
    dismissed: boolean
    showDismissed: (show: boolean) => void
    /** Só a cadeia da divergência aberta fica acesa. */
    chained: boolean
    setChained: (on: boolean) => void
    playback: Playback
}
const Context = createContext<ComparisonView | null>(null)
export const ComparisonProvider = Context.Provider
export const useComparison = () => useContext(Context)

const contentOf = ({ nodes, paths, arcs, currentNodeId, story }: CampaignPlanDto) => ({ nodes, paths, arcs, currentNodeId, story })

/** O plano da tela com a história por cima (DND-133). `plain` é o plano puro: é sobre ele que se edita. */
export function useTimelineComparison({ campaignId, plan, plain, navigation, active }: { campaignId: string; plan: CampaignPlanDto; plain: TimelineModel; navigation: PreparationNavigation; /** Falso ao ver uma versão antiga. */ active: boolean }) {
    const { location, go } = navigation
    const query = useCampaignDivergences(campaignId, active)
    const actions = useDivergenceActions(campaignId)
    const data = active ? query.data : undefined
    const on = active && location.compare

    const [picked, setPicked] = useState<ReadonlySet<CompareLayer>>(() => new Set(COMPARE_LAYERS))
    const [filter, setFilter] = useState<DivergenceFilter>(NO_FILTER)
    const [dismissed, showDismissed] = useState(false)
    const [chained, setChained] = useState(true)
    const [index, setIndex] = useState<number | null>(null)
    const [playing, setPlaying] = useState(false)
    const [drawn, setDrawn] = useState<Set<string>>(() => new Set())

    const version = useCampaignPlanVersion(campaignId, on ? plan.originalVersion : null)
    const original = on ? (version.data ?? null) : null
    const layers = on ? picked : DEFAULT_LAYERS
    const comparison = useMemo(() => data && compareTimelines(contentOf(plan), original, data, layers), [data, plan, original, layers])
    const merged = useMemo(
        // Sem nada a somar, a tela usa o próprio plano.
        () => (comparison && (on || comparison.ghosts.size) ? planModel({ ...plan, ...comparison.content, issues: original && layers.has("original") && !layers.has("current") ? planIssues(original) : plan.issues, entries: [...(original?.entries ?? []), ...plan.entries], scenes: [...(original?.scenes ?? []), ...plan.scenes], images: [...(original?.images ?? []), ...plan.images] }) : null),
        [comparison, on, original, plan, layers],
    )

    const about = plain.filter?.matches ?? null
    const all = useMemo(() => (on && data && comparison ? filterDivergences(data, filter, comparison, { dismissed, entity: location.entity, about }) : NO_ROWS), [on, data, comparison, filter, dismissed, location.entity, about])
    const frames = useMemo(() => (on && data && comparison ? playbackFrames(data.nights, comparison, all) : []), [on, data, comparison, all])
    const at = index === null || !frames.length ? null : Math.min(index, frames.length - 1)
    const frame = at === null ? null : frames[at]!
    const list = frame ? frame.divergences : all
    const running = playing && frame !== null
    useEffect(() => {
        if (!running || at === null) return
        const timer = setTimeout(() => (at + 1 < frames.length ? setIndex(at + 1) : setPlaying(false)), FRAME_MS)
        return () => clearTimeout(timer)
    }, [running, at, frames.length])

    const opened = data?.divergences.find((row) => row.key === location.divergence) ?? null
    const ghost = !opened && location.divergence && comparison?.ghosts.has(location.divergence) ? location.divergence : null

    const model = useMemo((): TimelineModel => {
        if (!data || !comparison) return plain
        const base = merged ?? plain
        const { ghosts, links, returns } = comparison
        const { tree, facts } = base
        const lived = frame?.lived ?? comparison.lived
        const stageIn = (id: string, stage: PlanStage): PlanStage => {
            if (lived.has(id)) return "lived"
            // O diário marca o item que a revisão ligou; se o mestre corrigiu a correspondência, vale a correção.
            return frame || (stage === "lived" && data.states[id]) ? (tree.byId.get(id)?.status ?? stage) : stage
        }
        const stages = new Map([...base.stages].map(([id, stage]) => [id, stageIn(id, stage)]))
        if (!merged) return [...stages].every(([id, stage]) => plain.stages.get(id) === stage) ? plain : { ...plain, stages }
        const content = frame ? { ...merged.content, currentNodeId: frame.nowId && tree.byId.has(frame.nowId) ? frame.nowId : null } : merged.content

        const chains = (rows: readonly Divergence[]) => rows.flatMap((row) => [...chainOf(row, comparison, data)])
        const lit = (ids: readonly string[]): PlanFilter => ({ matches: new Set(ids), kept: new Set(ids.flatMap((id) => [id, ...tree.ancestorsOf(id).map((node) => node.id)])) })
        const entity = location.entity ? filterPlan(content, facts, location.entity) : null
        const shown = on && opened && chained ? lit(chains([opened])) : on && isFiltering(filter) ? lit(chains(list)) : on && entity ? lit([...entity.matches, ...chains(list)]) : entity

        const anchors = Map.groupBy(list, (row) => anchorOf(row, comparison, data))
        const placed = new Map([...anchors].flatMap(([id, rows]) => (id ? [[id, rows] as const] : [])))
        return {
            ...merged,
            content,
            stages,
            filter: shown,
            compare: { on, plan: plain.content, ghosts, links, returns: on ? returns : NOTHING, marks: countMarks(placed, tree), fresh: frame?.fresh ?? NOTHING, hidden: frame?.hidden ?? NOTHING, drawn },
        }
    }, [data, comparison, merged, plain, frame, on, location.entity, opened, chained, filter, list, drawn])

    const open = useCallback((id: string | null) => go({ divergence: id, item: null }), [go])
    const toggleLayer = useCallback(
        (layer: CompareLayer) =>
            setPicked((before) => {
                const next = new Set(before)
                if (!next.delete(layer)) next.add(layer)
                // Sem nenhuma camada não há o que ver.
                return next.size ? next : before
            }),
        [setPicked],
    )
    const last = frames.length - 1
    const playback: Playback = {
        frames,
        frame,
        index: at ?? 0,
        playing: running,
        start: () => {
            // Contada de novo, a história volta a desenhar os caminhos que abriu.
            setDrawn(new Set())
            setIndex(0)
            setPlaying(true)
        },
        stop: () => {
            setIndex(null)
            setPlaying(false)
        },
        toggle: () => {
            if (!running && at === last) setIndex(0)
            setPlaying(!running)
        },
        step: (by) => {
            setPlaying(false)
            setIndex(Math.max(0, Math.min(last, (at ?? 0) + by)))
        },
    }

    const view: ComparisonView | null = data && comparison ? { data, comparison, actions, list, open, opened, ghost, layers: picked, toggleLayer, hasOriginal: plan.originalVersion !== null, originalFailed: version.isError, retryOriginal: () => void version.refetch(), filter, setFilter, dismissed, showDismissed, chained, setChained, playback } : null
    const anchor = opened && data && comparison ? anchorOf(opened, comparison, data) : ghost
    const wanted = anchor ?? location.item
    return {
        query,
        on,
        /** Sem a camada atual, o que está na tela não é o plano que se edita. */
        readOnly: on && !!comparison && !picked.has("current"),
        model,
        view,
        /** O que a tela destaca: o item aberto ou o lugar da divergência. */
        selected: wanted && model.tree.byId.has(wanted) ? wanted : null,
        toggle: () => {
            playback.stop()
            go({ compare: !location.compare, divergence: null })
        },
    }
}
