import { checkCoherence } from "@/features/campaigns/coherence/check"
import type { CoherenceKind } from "@/features/campaigns/coherence/constants"
import { simulate } from "@/features/campaigns/coherence/simulate"
import type { CoherenceBase, Entry, Hypothesis, Knowledge } from "@/features/campaigns/coherence/types"
import type { Clock, StoryDate, StoryInput, TimeSpan } from "@/features/campaigns/arcs/types"
import { pieceOf, situationsOf } from "@/features/campaigns/divergence/pieces"
import type { PlanContent } from "@/features/campaigns/plan/types"
import { targetsOf } from "@/features/campaigns/reconcile/scope"
import type { Table } from "@/features/campaigns/reconcile/types"
import type { PrepContent } from "@/features/campaigns/session-prep/schema"
import { emptyBlock, type PrepBlock } from "@/features/campaigns/session-prep/types"
import { input } from "../divergence/build"
import { P } from "../plan/build"

/** Uma preparação pequena, toda em memória. Os registros do diário têm o próprio nome como título. */
const known = new Map<string, string>()
export const E = (name: string) => {
    if (!known.has(name)) known.set(name, (known.size + 1).toString(16).padStart(24, "e"))
    return known.get(name)!
}
export const entry = (title: string, over: Partial<Entry> = {}): Entry => ({ id: E(title), kind: "npc", title, status: null, aliases: [], relations: [], holder: null, steps: [], motivation: "", roleplay: "", bond: "", body: "", masterOnly: false, scope: null, location: null, characterId: null, ...over })
export const bond = (to: string, label = "serve a", over: Partial<Entry["relations"][number]> = {}): Entry["relations"][number] => ({ entryId: E(to), label, ...over })
export const fact = (id: string, about: string, over: Partial<Knowledge> = {}): Knowledge => ({ id, entryId: E(about), kind: "fact" as Knowledge["kind"], text: "", shown: "confirmed", truth: "true", reveals: null, npcs: [], released: false, party: false, ...over })

export const script = <K extends PrepContent["kind"]>(name: string, scene: string, kind: K, content: Partial<Extract<PrepContent, { kind: K }>> = {}, over: Partial<PrepBlock> = {}): PrepBlock =>
    ({ id: P(name), sessionId: P("S2"), sceneId: P(scene), order: 0, content: { ...emptyBlock(kind, name), ...content }, trace: [], alerts: [], edited: false, locked: false, removed: false, suggestion: null, revision: 1, ...over }) as PrepBlock
export const ref = (name: string) => ({ type: "entry" as const, id: E(name) })
export const way = (text: string, source: string | null = null, scene: string | null = null) => ({ id: P(`forma ${text}`), text, source: source ? ref(source) : null, sceneId: scene && P(scene) })
export const prize = (name: string, count = 1) => ({ id: P(`prêmio ${name}`), name, ref: ref(name), count, type: "item" as const })

export const span = (order: number, hours: number | null, over: Partial<TimeSpan> = {}): TimeSpan => ({ id: `s${order}`, kind: "travel", title: "", hours, certainty: "exact", note: "", playId: null, playedAt: null, entryId: null, routeId: null, order, revision: 1, updatedAt: 0, ...over })
export const date = (node: string, start: number, over: Partial<StoryDate> = {}): StoryDate => ({ id: `d-${node}`, title: node, start, end: null, certainty: "exact", note: "", entryId: null, nodeId: P(node), revision: 1, ...over })
export const clock = (id: string, over: Partial<Clock> = {}): Clock => ({ id, arcId: null, title: id, note: "", segments: 4, effect: "", deadline: null, triggers: [], revision: 1, createdAt: 0, ...over })

interface World extends Partial<Omit<CoherenceBase, "board" | "targets" | "entries" | "story">> {
    entries?: Entry[]
    blocks?: PrepBlock[]
    table?: Partial<Table>
    story?: Partial<StoryInput>
    lived?: string[]
}
export function base(content: PlanContent, { entries = [], blocks = [], table = {}, story = {}, lived = [], ...over }: World = {}): CoherenceBase {
    const board = {
        content,
        blocks,
        lived: new Set(lived),
        table: { done: new Set<string>(), skipped: new Set<string>(), postponed: new Set<string>(), started: new Set<string>(), found: new Set<string>(), current: null, published: new Set<string>(), fighting: new Set<string>(), ...table },
        locked: new Set<string>(),
        machine: new Set<string>(),
        protected: new Set<string>(),
    }
    const pieces = [...situationsOf(content), ...blocks.flatMap((block) => pieceOf(block) ?? [])]
    return {
        board,
        targets: targetsOf(board),
        entries: new Map(entries.map((row) => [row.id, row])),
        knowledge: [],
        deliveries: [],
        journeys: [],
        regions: new Map(),
        encounters: [],
        story: { clocks: [], spans: [], dates: [], moves: [], facts: new Map(), plays: [], readings: { triggers: [], times: [], unmatched: [] }, ...story },
        calendar: null,
        divergence: input(content, [], { pieces }),
        readings: [],
        ...over,
    }
}
export const check = (value: CoherenceBase, kind?: CoherenceKind) => checkCoherence(value).filter((row) => !kind || row.kind === kind)
/** "natureza gravidade título" de cada achado. */
export const brief = (value: CoherenceBase, kind?: CoherenceKind) => check(value, kind).map((row) => `${row.nature} ${row.severity} ${row.title}`).sort()
export const what = (value: CoherenceBase, hypothesis: Hypothesis) => simulate(value, hypothesis)
export const impact = (value: CoherenceBase, hypothesis: Hypothesis, title: string) => what(value, hypothesis).impacts.find((row) => row.title.includes(title))
