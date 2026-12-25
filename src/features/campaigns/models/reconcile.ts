import mongoose from "mongoose"
import type { Place } from "../coherence/types"
import type { EncounterPlan } from "../encounters/types"
import type { Metered } from "../preparation-telemetry-catalog"
import type { PlanPath, PlanRequirement } from "../plan/schema"
import type { PlanNode } from "../plan/types"
import type { ItemState, ReconcileAction, ReconcileRunState, TargetKind } from "../reconcile/constants"
import type { Fields } from "../reconcile/patch"
import type { PrepBlock } from "../session-prep/types"
import type { StructureFailure } from "../structure/constants"

/**
 * Ajustes da preparação futura (DND-134), só do mestre. O que pede revisão é calculado a cada leitura; aqui ficam as propostas, o que o
 * mestre decidiu e o que cada aplicação mudou, campo a campo, para poder desfazer.
 */

export type ReconcileRunDoc = {
    /** A própria campanha. */
    _id: string
    instance: string
    ownerId: string
    state: ReconcileRunState
    failure?: StructureFailure
    /** Todo pedido e fim avançam a revisão; o andamento do worker, não. */
    revision: number
    /** Cada início abre uma geração: o resultado de uma anterior nunca é gravado. */
    generation: number
    round: number
    /** `places`: sessões, capítulos ou cenas. `target`: outra alternativa para um item só. */
    request: { places: string[]; target: { id: string; guidance: string } | null }
    /** Itens do escopo que ficaram para a próxima rodada. */
    left: number
    progress: { done: number; total: number }
    /** Último pedido aceito: repetir não abre outra rodada. */
    operation: string
    attempts: number
    next: number
    claim?: string
    until?: number
    startedAt: number
    updatedAt: number
    finishedAt?: number
    /** Só para a coleta (DND-147). `cycle`: desde o primeiro pedido até zerar as pendências dos lugares pedidos. `acting`: decisões ainda sem resposta. `solved`: o que as últimas resolveram. */
    metered?: Metered
    cycle?: { from: number; places: string[]; acting?: { id: string; from: number }[]; solved?: { at: number; ids: string[] }[] }
}

export type ReconcileItemDoc = {
    /** `<campanha>:<item>`: uma proposta por item. */
    _id: string
    campaignId: string
    targetId: string
    kind: TargetKind
    /** Resumo do que a proposta leu: o texto e as causas. Se nada mudou, ela é reaproveitada. */
    input: string
    marks: string[]
    /** O texto que a proposta muda, como estava. */
    base: Fields
    action: ReconcileAction
    /** Só os campos que mudam. */
    fields: Fields
    edit: Fields | null
    reason: string
    /** Causas que a IA citou. */
    evidence: string[]
    /** Propostas anteriores deste item, para a próxima ser outra. */
    earlier: Fields[]
    state: ItemState
    /** Arquivamento aceito: resumo do que sairia junto quando o mestre aceitou. */
    takes?: string
    application?: string
    revision: number
    operation?: string
    updatedAt: number
}

/** `kept`: o mestre conferiu e manteve; `applied`: entrou numa aplicação. */
export type SettledMark = { mark: string; by: "kept" | "applied"; application: string | null; at: number }
export type ReconcileGuardDoc = {
    /** `<campanha>:<item>`. */
    _id: string
    campaignId: string
    targetId: string
    protected: boolean
    settled: SettledMark[]
    revision: number
    operation?: string
    updatedAt: number
}

type Own = { targetId: string; label: string; title: string; placeId: string; marks: string[] }
export type ReconcileChange =
    | (Own & { type: "text"; kind: TargetKind; before: Fields; after: Fields; /** Como o trecho do roteiro era, além do texto. */ was?: Pick<PrepBlock, "edited" | "alerts"> })
    | (Own & { type: "removed"; was: Pick<PrepBlock, "edited" | "suggestion"> })
    | (Own & { type: "archived" })
    | (Own & { type: "settled" })
    /** Reaproveitado: `stamp` é o que foi criado, para saber se alguém mexeu depois. */
    | (Own & { type: "added"; what: "scene" | "encounter"; stamp: string })
export type ReconcileApplicationDoc = {
    /** A própria operação: repetir o pedido encontra a aplicação pronta. */
    _id: string
    campaignId: string
    kind: "apply" | "reuse"
    changes: ReconcileChange[]
    /** Cópias guardadas antes de mudar. */
    planVersion: number | null
    sessionVersions: { sessionId: string; version: number }[]
    at: number
    by: string
    undone: { at: number; operation: string; /** O que ficou como estava, por escolha ou por já ter sido jogado. */ left: string[] } | null
}

/** O que o mestre arquivou, inteiro, com o que apontava para ele. */
export type ReconcileShelfDoc = {
    /** O mesmo id da cena ou do encontro. */
    _id: string
    campaignId: string
    application: string
    kind: "scene" | "encounter"
    title: string
    place: string
    nodes: PlanNode[]
    blocks: PrepBlock[]
    encounters: (EncounterPlan & { blockId: string })[]
    links: { paths: PlanPath[]; requires: { nodeId: string; groups: PlanRequirement[]; left: PlanRequirement[] }[]; choices: { nodeId: string; choiceId: string; targetId: string }[] }
    at: number
}

/**
 * Ajuste que o mestre pediu a partir da verificação ou da simulação (DND-143): entra ao lado das divergências, com a mesma conferência. Da
 * simulação vem só o texto que ele confirmou, nunca a hipótese.
 */
export type ReconcileRequestDoc = {
    _id: string
    campaignId: string
    from: "check" | "simulation"
    /** Achado de onde veio. Nulo na simulação. */
    finding: string | null
    /** A causa desse achado quando foi encaminhado: depois de corrigido, é ela que diz o que mais conferir. */
    root: string | null
    title: string
    text: string
    targets: string[]
    /** Em que o pedido se apoia, fora o texto dos próprios itens, e como estava. */
    basis: Place[]
    stamp: string
    by: string
    at: number
}

const collection = <T extends { _id: string }>(name: string) => mongoose.connection.collection<T>(name)
export const reconcileRuns = () => collection<ReconcileRunDoc>("campaign_reconcile_runs"),
    reconcileItems = () => collection<ReconcileItemDoc>("campaign_reconcile_items"),
    reconcileGuards = () => collection<ReconcileGuardDoc>("campaign_reconcile_guards"),
    reconcileApplications = () => collection<ReconcileApplicationDoc>("campaign_reconcile_applications"),
    reconcileRequests = () => collection<ReconcileRequestDoc>("campaign_reconcile_requests"),
    reconcileShelf = () => collection<ReconcileShelfDoc>("campaign_reconcile_shelf")

export async function reconcileIndexes() {
    await Promise.all([
        reconcileRuns().createIndex({ instance: 1, state: 1, next: 1 }),
        reconcileItems().createIndex({ campaignId: 1 }),
        reconcileGuards().createIndex({ campaignId: 1 }),
        reconcileApplications().createIndex({ campaignId: 1, at: -1 }),
        reconcileRequests().createIndex({ campaignId: 1, at: 1 }),
        reconcileShelf().createIndex({ campaignId: 1, at: -1 }),
    ])
}
