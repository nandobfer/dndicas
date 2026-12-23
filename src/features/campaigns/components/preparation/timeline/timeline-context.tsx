"use client"

import { createContext, useContext, useMemo } from "react"
import type { ChapterRunDto } from "../../../chapters/dto"
import type { PlanRun } from "../../../hooks/useCampaignPlan"
import type { JournalMentionDto } from "../../../journal/types"
import type { PlanKind } from "../../../plan/constants"
import { planLayout, type PlanLayout } from "../../../plan/layout"
import type { PlanChanges } from "../../../plan/schema"
import { planTree, type PlanTree } from "../../../plan/tree"
import type { CampaignPlanDto, PlanContent, PlanFactDto, PlanIssue } from "../../../plan/types"
import { filterPlan, looseFacts, planSummaries, stageOf, type PlanFilter, type PlanStage, type PlanSummary } from "../../../plan/view"
import type { Campaign } from "../../../types"

/** O que a tela lê do plano, já cruzado (DND-126). Muda só quando o plano ou o filtro mudam: foco e seleção vão à parte. */
export interface TimelineModel {
    content: PlanContent
    tree: PlanTree
    layout: PlanLayout
    summaries: ReadonlyMap<string, PlanSummary>
    stages: ReadonlyMap<string, PlanStage>
    facts: ReadonlyMap<string, PlanFactDto>
    /** Vivido fora do plano. */
    loose: readonly PlanFactDto[]
    entries: ReadonlyMap<string, JournalMentionDto>
    scenes: ReadonlyMap<string, CampaignPlanDto["scenes"][number]>
    images: ReadonlyMap<string, CampaignPlanDto["images"][number]>
    issues: ReadonlyMap<string, readonly PlanIssue[]>
    filter: PlanFilter | null
}

export type TimelineSource = PlanContent & Pick<CampaignPlanDto, "facts" | "entries" | "scenes" | "images" | "issues">

const byId = <T extends { id: string }>(items: readonly T[]) => new Map(items.map((item) => [item.id, item]))

export function useTimelineModel(source: TimelineSource, entity: string | null): TimelineModel {
    const base = useMemo(() => {
        const content: PlanContent = { nodes: source.nodes, paths: source.paths, arcs: source.arcs, currentNodeId: source.currentNodeId, story: source.story }
        const tree = planTree(content)
        const facts = new Map(source.facts.map((fact) => [fact.entryId, fact]))
        const issues = new Map<string, PlanIssue[]>()
        for (const issue of source.issues) issues.set(issue.nodeId, [...(issues.get(issue.nodeId) ?? []), issue])
        return {
            content,
            tree,
            facts,
            issues,
            layout: planLayout(content),
            summaries: planSummaries(tree),
            stages: new Map(content.nodes.map((node) => [node.id, stageOf(node, facts)])),
            loose: looseFacts(content, source.facts),
            entries: byId(source.entries),
            scenes: byId(source.scenes),
            images: byId(source.images),
        }
    }, [source])
    return useMemo(() => ({ ...base, filter: entity ? filterPlan(base.content, base.facts, entity) : null }), [base, entity])
}

export type TimelineDialog =
    | { type: "move" | "connect" | "split" | "remove"; id: string }
    | { type: "fact"; entryId: string }
    | { type: "arcs" }
    | { type: "story" }
    | { type: "versions" }

/** Texto ainda não salvo de um item. Fica na tela, fora do painel: trocar de item ou perder um conflito não o apaga. */
export interface TimelineDraft {
    changes: PlanChanges
    /** Revisão que o mestre via ao começar; nula depois de um conflito, quando ele já viu o plano atual. */
    seen: number | null
    /** Registros escolhidos que o plano salvo ainda não cita. */
    picked: readonly JournalMentionDto[]
    conflict: boolean
}

export interface TimelineActions {
    campaign: Campaign
    /** Edição liberada: campanha ativa e plano atual, não uma versão antiga. */
    editable: boolean
    revision: number
    originalVersion: number | null
    run: PlanRun
    /** Abre o item no painel e leva o foco a ele, a menos que `focus` seja falso. */
    open: (id: string | null, focus?: boolean) => void
    add: (kind: PlanKind, parentId: string | null, index?: number | null) => void
    branch: (id: string) => void
    /** Nulo quando só se lê: uma proposta, por exemplo, tem as ações em outro lugar. */
    menu: ((id: string, at: { x: number; y: number }) => void) | null
    ask: (dialog: TimelineDialog) => void
    /** Itens com texto não salvo. */
    unsaved: ReadonlySet<string>
}

/** A preparação dos capítulos vista da linha do tempo (DND-129). Nula onde não se prepara: numa versão antiga ou na proposta da campanha. */
export interface TimelineChapters {
    runs: ReadonlyMap<string, ChapterRunDto>
    /** Dá para pedir uma preparação agora. */
    editable: boolean
    /** Escolhe o que preparar, começando por estes capítulos. */
    prepare: (ids: readonly string[]) => void
    review: (id: string) => void
    /** Escolha em lote: enquanto não é nula, clicar num item marca o capítulo dele. */
    picking: ReadonlySet<string> | null
    pick: (id: string) => void
    /** O que acabou de entrar no capítulo, na ordem em que aparece. */
    growth: { chapterId: string; order: ReadonlyMap<string, number> } | null
    /** Quanto o grupo joga, em minutos. */
    target: number | null
}
const Model = createContext<TimelineModel | null>(null)
const Actions = createContext<TimelineActions | null>(null)
const Chapters = createContext<TimelineChapters | null>(null)
export const TimelineModelProvider = Model.Provider
export const TimelineActionsProvider = Actions.Provider
export const TimelineChaptersProvider = Chapters.Provider

function required<T>(value: T | null): T {
    if (!value) throw new Error("Linha do tempo fora do contexto.")
    return value
}
export const useTimeline = () => required(useContext(Model))
export const useTimelineActions = () => required(useContext(Actions))
export const useTimelineChapters = () => useContext(Chapters)
