import type { ScenarioConsolidation } from "./interview-schemas"
import type { StructureStage } from "../campaigns/structure/constants"

export type PlanPointer = {
    revision: string
    source: string
    confirmed: number
    agreements: string[]
    preference?: string
    answer?: string
    pending?: { token: string; data: ScenarioConsolidation }
    original?: string
    current?: string
    links?: Record<string, string>
}

export type Preparation = {
    revision: string
    state: "queued" | "running" | "awaiting-preference" | "validating" | "applying" | "ready" | "failed" | "superseded"
    stage?: StructureStage
    ready: boolean
    retry?: boolean
    uncertain?: boolean
    configuration?: boolean
    question?: string
}

export const readyToStart = (preparation?: Preparation) => !preparation || preparation.ready
