import { detectDivergences } from "@/features/campaigns/divergence/detect"
import type { DivergenceKind } from "@/features/campaigns/divergence/constants"
import type { DivergenceInput, Night, NightChange, NightOutcome, PlanPiece } from "@/features/campaigns/divergence/types"
import type { PlanOutcome } from "@/features/campaigns/analysis/plan-review"
import type { PlanContent } from "@/features/campaigns/plan/types"
import { node, P } from "../plan/build"

/** Uma história pequena posta sobre um plano: cada noite com o que o mestre aprovou na revisão. */
const source = (playId: string, id: string) => ({ playId, analysisId: `analise-${playId}`, itemId: id, entryId: null, recordingId: null, at: null, lineId: null })
export type Told = [outcome: PlanOutcome, /** Item do plano ou, no improviso, o título. */ what: string]

export function night(content: PlanContent, id: string, session: string | null, told: Told[], extra: Partial<Night> = {}): Night {
    const outcomes = told.map(([outcome, what]): NightOutcome => {
        const planned = outcome === "improvised" ? undefined : node(content, what)
        return { id: `${id}/${what}`, nodeId: planned?.id ?? null, kind: planned?.kind ?? null, title: what, text: "", outcome, source: source(id, what), stamp: "1" }
    })
    return { id, analysisId: `analise-${id}`, sessionId: session && P(session), title: id, startedAt: 0, finished: false, open: false, plan: content, earlier: [], approximate: false, outcomes, changes: [], ...extra }
}
export const change = (playId: string, entryId: string, before: string, after: string, extra: Partial<NightChange> = {}): NightChange => ({ id: `${entryId}:status:${playId}`, slot: `${entryId}:status`, kind: "world", entryId, entry: "Brakka", label: "Situação", before, after, source: { ...source(playId, entryId), entryId }, stamp: "1", ...extra })

export const input = (current: PlanContent, nights: Night[], extra: Partial<DivergenceInput> = {}): DivergenceInput => ({
    current,
    original: current,
    pieces: [],
    former: [],
    lived: new Set(),
    nights,
    readings: { matches: [], effects: [] },
    decisions: { matches: [], verdicts: [] },
    ...extra,
})
export const clue = (name: string, scene: string, extra: Partial<PlanPiece> = {}): PlanPiece => ({ id: P(name), kind: "clue", title: name, text: "", nodeId: P(scene), entryIds: [], requires: [], important: true, ...extra })

export const detect = (value: DivergenceInput) => detectDivergences(value)
/** "tipo título" de cada divergência, em ordem alfabética. */
export const kinds = (value: DivergenceInput, only?: DivergenceKind) =>
    detect(value)
        .divergences.filter((row) => !only || row.kind === only)
        .map((row) => `${row.kind} ${row.title}`)
        .sort()
export const one = (value: DivergenceInput, kind: DivergenceKind, title?: string) => detect(value).divergences.find((row) => row.kind === kind && (!title || row.title === title))!
export const touched = (value: DivergenceInput, kind: DivergenceKind, title?: string) => one(value, kind, title).affected.map((row) => `${row.title}:${row.impact}${row.direct ? "" : ":indireto"}`)
