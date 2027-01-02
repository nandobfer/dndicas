import mongoose from "mongoose"
import type { StructureDoc } from "../../campaigns/models/structure"
import type { StructureItem } from "../../campaigns/structure/types"
import type { PlanContent } from "../../campaigns/plan/types"
import type { Preparation } from "../plan-types"

export interface PlanRun extends Omit<StructureDoc, "state"> {
    campaignId: string
    state: Preparation["state"]
    sending: string[]
    completed?: number
    elapsed?: number
    workingSince?: number
    interview?: string
    generationSettings?: { round: number; settings: import("../../ai/campaign-structurer").CampaignStructurerSettings }
    retries?: number
    spent?: Partial<import("../../campaigns/structure/dto").CostDto>
    corrections?: number
    correction?: string
    reviewed?: boolean
    candidate?: StructureItem[]
}
export interface Version {
    _id: string
    campaignId: string
    content: PlanContent
    provenance?: (Pick<StructureItem, "id" | "kind" | "section"> & Pick<StructureItem["machine"], "segments" | "conditions" | "choices" | "consequences">)[]
    source: string
    opening: string
    agreements: string[]
}
export interface PlannedEntity {
    _id: string
    version: string
    campaignId: string
    item: StructureItem
}
export const runs = () => mongoose.connection.collection<PlanRun>("maddox_plan_runs")
export const versions = () => mongoose.connection.collection<Version>("maddox_plan_versions")
export const entities = () => mongoose.connection.collection<PlannedEntity>("maddox_plan_entities")
export const sessionSources = () => mongoose.connection.collection<{
    _id: string; campaignId: string; version: string; sessionId: string; memory: unknown
}>("maddox_plan_session_sources")

// A revisão (UUID gerado pelo servidor) é também a chave imutável da versão inicial.
export async function planIndexes() {
    await Promise.all([
        runs().createIndex({ instance: 1, state: 1, next: 1 }),
        versions().createIndex({ campaignId: 1, _id: 1 }),
        sessionSources().createIndex({ campaignId: 1, sessionId: 1, version: 1 }),
        entities().createIndex({ campaignId: 1, version: 1, "item.id": 1 }, { unique: true }),
    ])
}
