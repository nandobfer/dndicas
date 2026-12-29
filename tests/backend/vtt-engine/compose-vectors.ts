import { expect } from "vitest"
import type { ComposePlan, ComposeRect, ComposeView, EngineCore } from "@/features/vtt-engine/contracts"
import data from "../../fixtures/vtt-engine/compose.json"

export const composes = data as unknown as { name: string; before: ComposeView | null; now: ComposeView; dirty: ComposeRect[]; plan: ComposePlan }[]

/** Confere uma implementação contra a referência congelada. */
export function checkCompose({ compose }: EngineCore) {
    for (const { name, before, now, dirty, plan } of composes) expect(compose.plan(before, now, dirty), name).toEqual(plan)
}
