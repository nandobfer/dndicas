import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Stage } from "@/features/campaigns/engine/frame-context"
import type { FrameRecord } from "@/features/campaigns/engine/frame-profiler"
import { compareStages, ENOUGH, FrameSamples, heaviest, MAX_GROUPS } from "@/features/campaigns/engine/frame-samples"

let samples: FrameSamples, clock: number
beforeEach(() => {
    clock = 0
    vi.spyOn(performance, "now").mockImplementation(() => clock)
    samples = new FrameSamples()
})
afterEach(() => vi.restoreAllMocks())
const record = ({ spent = { map: 10 }, ...over }: Partial<Omit<FrameRecord, "spent">> & { spent?: Partial<Record<Stage, number>> } = {}): FrameRecord => ({
    activity: "camera",
    complexity: "small",
    quality: "high",
    scene: 1,
    waited: 0,
    draw: Object.values(spent).reduce((sum, ms) => sum + ms, 0),
    spent: new Map(Object.entries(spent) as [Stage, number][]),
    bridge: new Map(),
    kinds: {},
    interval: 16,
    surfaces: [{ full: false, regions: 2, area: 100, reused: 50 }] as unknown as FrameRecord["surfaces"],
    ...over,
})
const add = (times: number, over?: Parameters<typeof record>[0]) => {
    for (let i = 0; i < times; i++) samples.frame(record(over))
}
const only = () => samples.snapshot().groups[0]

it("sem uso, a amostra é vazia, e não zero", () => {
    expect(samples.snapshot()).toMatchObject({ groups: [], ground: null, outside: [], dropped: 0, overhead: null, native: { compute: null, total: null } })
})
it("a participação de cada etapa sai do tempo total, não da média das partes", () => {
    add(1, { spent: { map: 10, light: 10 } })
    add(1, { spent: { map: 80 } })
    expect(only().costs.map(({ stage, stats, share }) => [stage, stats.count, share])).toEqual([["map", 2, 0.9], ["light", 1, 0.1]])
})
it("a área reaproveitada é ponderada pela área de cada superfície", () => {
    add(1, { surfaces: [{ full: true, regions: 1, area: 900, reused: 0 }, { full: false, regions: 3, area: 100, reused: 100 }] as never })
    expect(only()).toMatchObject({ reused: 0.1, full: 0, partial: 1, regions: 3 })
})
it("conta quadros lentos e pausas pelo intervalo em movimento, e o primeiro quadro não tem intervalo", () => {
    for (const interval of [null, 10, 20, 40, 130]) add(1, { interval })
    expect(only()).toMatchObject({ frames: 5, over60: 3, over30: 2, pauses: 1, fps: 20 })
    samples.clear()
    add(1, { interval: null })
    expect(only()).toMatchObject({ fps: null, intervals: null })
})
it("o período observado inclui o repouso", () => {
    add(1)
    clock = 9000
    add(1)
    expect(only().period).toBe(9000)
})
it.each([{ activity: "zoom" }, { complexity: "large" }, { quality: "low" }, { scene: 2 }] as const)("não mistura contextos: %o", (other) => {
    add(1)
    add(1, other)
    expect(samples.snapshot().groups).toHaveLength(2)
})
it("compara só a mesma etapa, pelo motor que de fato respondeu, e avisa quando faltam quadros", () => {
    add(ENOUGH, { spent: { light: 8, grid: 1 }, kinds: { light: "classic" } })
    expect(compareStages(only())).toEqual([])
    add(ENOUGH - 1, { spent: { light: 2, sight: 1 }, kinds: { light: "rust", sight: "rust" } })
    expect(compareStages(only())).toMatchObject([{ stage: "light", classic: { median: 8 }, rust: { median: 2 }, enough: false }])
    add(1, { spent: { light: 2 }, kinds: { light: "rust" } })
    expect(compareStages(only())[0].enough).toBe(true)
})
it("a etapa mais cara junta os motores, ignora a conferência e exige quadros bastantes", () => {
    add(ENOUGH - 1, { spent: { checks: 90, map: 6, light: 4 }, kinds: { light: "rust" } })
    expect(heaviest(only())).toBeUndefined()
    add(ENOUGH, { spent: { light: 9 }, kinds: { light: "classic" } })
    expect(heaviest(only())).toMatchObject({ stage: "light" })
})
it("tem teto de contextos: o usado há mais tempo sai e entra na conta das perdas", () => {
    add(3, { scene: 0 })
    for (let scene = 1; scene < MAX_GROUPS; scene++) add(1, { scene })
    add(1, { scene: 0 })
    add(1, { scene: 99 })
    const { groups, dropped } = samples.snapshot()
    expect(groups).toHaveLength(MAX_GROUPS)
    expect(groups.map(({ scene }) => scene)).toEqual(expect.arrayContaining([0, 99]))
    expect(groups.some(({ scene }) => scene === 1)).toBe(false)
    expect(dropped).toBe(1)
})
it("plano do aplicativo sem resposta conta, mas não inventa tempo", () => {
    samples.planning()({ outcome: "failed" })
    samples.planning()({ outcome: "used", compute: 0, total: 5 })
    expect(samples.snapshot().native).toMatchObject({ outcomes: { failed: 1, used: 1 }, compute: { count: 1, median: 0 }, total: { median: 5 } })
})
it("zerar apaga tudo e avisa quem está olhando", () => {
    const seen = vi.fn(),
        off = samples.subscribe(seen)
    add(2)
    samples.outside("collision", "rust", 1)
    samples.dropped()
    samples.clear()
    expect(seen).toHaveBeenCalled()
    expect(samples.snapshot()).toMatchObject({ groups: [], outside: [], dropped: 0 })
    off()
})
it("plano pedido antes de zerar não conta na amostra nova", () => {
    const old = samples.planning()
    samples.clear()
    old({ outcome: "late", compute: 1, total: 900 })
    samples.planning()({ outcome: "used", compute: 1, total: 5 })
    expect(samples.snapshot().native).toMatchObject({ outcomes: { late: 0, used: 1 }, total: { count: 1, worst: 5 } })
})
it("quadro inteiro por motor sai sem a conferência, e o tempo percebido continua com ela", () => {
    add(1, { spent: { map: 8 }, kinds: { compose: "classic" } })
    add(1, { spent: { map: 4, checks: 90 }, kinds: { compose: "rust" } })
    expect(only()).toMatchObject({ draws: { worst: 94 }, composers: { classic: { worst: 8 }, rust: { worst: 4 }, mixed: null, idle: null } })
})
it("escolhido sem trabalhar e os dois no mesmo quadro ficam fora da comparação", () => {
    add(1, { kinds: {} })
    add(1, { spent: { plan: 3 }, kinds: { compose: "mixed" } })
    add(1, { spent: { tokens: 3 }, kinds: { compose: "recovery", movement: "recovery" } })
    add(1, { spent: { drawings: 2 }, kinds: { compose: "rust", measurement: "rust", grid: "classic" } })
    const { composers, costs } = only()
    expect(composers).toMatchObject({ classic: null, rust: { count: 1 }, mixed: { count: 1 }, recovery: { count: 1 }, idle: { count: 1 } })
    expect(costs.map(({ stage, engine }) => `${stage}:${engine}`)).toEqual(["plan:mixed", "map:none", "drawings:mixed", "tokens:recovery"])
    expect(compareStages(only())).toEqual([])
})
it("o fundo em vídeo tem conta própria, fora dos quadros de quem mexe na mesa", () => {
    const { spent, bridge, kinds } = record({ spent: { map: 9, light: 1 } })
    samples.ground({ draw: 10, spent, bridge, kinds })
    expect(samples.snapshot()).toMatchObject({ groups: [], ground: { draws: { count: 1, worst: 10 }, costs: [{ stage: "map", share: 0.9 }, { stage: "light", share: 0.1 }] } })
    samples.clear()
    expect(samples.snapshot().ground).toBeNull()
})
