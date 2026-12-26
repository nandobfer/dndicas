import { describe, expect, it } from "vitest"
import type { SceneMark } from "@/features/campaigns/play/constants"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import type { Route, ScriptBlock, ScriptScene } from "@/features/campaigns/session-routes/types"
import { compare, isComparable, median, roundedMinutes, runTotal, sceneStats, suggestionsIn } from "@/features/campaigns/timing/compare"
import { isSteady, nightTotals, runVersion, sceneRun, versionOf, type Night, type NightScript } from "@/features/campaigns/timing/measure"
import type { TimingRun, TimingSample, TimingScene } from "@/features/campaigns/timing/types"
import { apartText, nightText, noSuggestionText, periodText, reasonText, spentText, warningsOf } from "@/features/campaigns/timing/view"

const MIN = 60_000
const scene = (id: string, over: Partial<ScriptScene> = {}): ScriptScene => ({ id, title: id, summary: "", involved: [], ...over })
const pace = (sceneId: string, minutes: number | null): ScriptBlock => ({ id: `tempo-${sceneId}`, sceneId, order: 0, content: { ...emptyBlock("pace"), minutes }, locked: false })
const script = (minutes: Record<string, number | null>, at = 0, route?: Route): NightScript => ({ at, scenes: Object.keys(minutes).map((id) => scene(id)), blocks: Object.entries(minutes).map(([id, value]) => pace(id, value)), ...(route ? { route } : {}) })
/** Linha do tempo em minutos: `[minuto, cena, "pausa"?]`. */
type Step = [at: number, scene: string | null, paused?: "pausa"]
const night = (steps: Step[] | null, end: number, { marks = {}, scripts = [script({ a: 30, b: 20 })], finished = false, legacy }: { marks?: Record<string, SceneMark>; scripts?: NightScript[]; finished?: boolean | null; legacy?: true } = {}): Night => ({
    startedAt: 0,
    endedAt: end * MIN,
    finished,
    ...(steps ? { pace: { track: steps.map(([at, sceneId, paused]) => ({ at: at * MIN, sceneId, paused: !!paused })), ...(legacy ? { legacy } : {}) } } : {}),
    marks: Object.fromEntries(Object.entries(marks).map(([id, mark]) => [id, { mark }])) as unknown as Night["marks"],
    scripts,
})
const run = (nights: Night[], id = "a") => {
    const { scripts: _scripts, played, first, ...rest } = sceneRun(nights, id)!
    return { ...rest, played: played / MIN, first: first / MIN }
}

describe("tempo de uma cena numa execução", () => {
    it("tira as pausas e separa a primeira vez das revisitas", () => {
        const visited = night([[0, null], [5, "a"], [15, "a", "pausa"], [35, "a"], [40, "b"], [50, "a"], [57, null]], 60, { marks: { a: "done" } })
        expect(run([visited])).toEqual({ state: "done", planned: 30, played: 22, first: 15, visits: 2, resized: false })
    })

    it("soma as noites de uma execução só, com a previsão de quando a cena entrou em jogo", () => {
        const first = night([[0, "a"]], 40)
        const second = night([[0, "a"], [25, "b"]], 60, { marks: { a: "done" }, scripts: [script({ a: 90, b: 20 })] })
        expect(run([first])).toMatchObject({ state: "open", played: 40 })
        expect(run([first, second])).toMatchObject({ state: "done", planned: 30, played: 65, first: 40, visits: 2 })
    })

    it("usa o roteiro que valia quando ela começou, com a duração do caminho da noite", () => {
        const swapped = [script({ a: 30, b: 20 }), script({ a: 50, b: 20 }, 10 * MIN)]
        expect(run([night([[0, "b"], [12, "a"]], 60, { scripts: swapped, marks: { a: "done" } })])).toMatchObject({ planned: 50 })
        const route: Route = { key: "essential", plan: { target: 60, scenes: [{ id: "a", mode: "condense", minutes: 10, how: "", transition: "", locked: false, print: "" }, { id: "b", mode: "skip", minutes: null, how: "", transition: "", locked: false, print: "" }] as never, clues: [], extras: [] }, added: [] }
        const nights = [night([[0, "a"]], 12, { scripts: [script({ a: 30, b: 20 }, 0, route)], marks: { a: "done" } })]
        expect(run(nights)).toMatchObject({ planned: 10, resized: true })
        expect(run(nights, "b")).toMatchObject({ state: "skipped", played: 0 })
    })

    it("sem medição nunca vira zero", () => {
        expect(run([night(null, 60, { marks: { a: "done" } })])).toMatchObject({ state: "unmeasured", played: 0 })
        expect(run([night(null, 60)])).toMatchObject({ state: "unmeasured" })
        expect(run([night([[0, null]], 60, { marks: { a: "done" } })])).toMatchObject({ state: "unmeasured" })
        // Metade da cena numa noite sem linha do tempo: a soma ficaria curta.
        expect(run([night(null, 60), night([[0, "a"]], 10, { marks: { a: "done" } })])).toMatchObject({ state: "unmeasured" })
        expect(run([night([[0, null], [30, "a"]], 60, { legacy: true, marks: { a: "done" } })], "b")).toMatchObject({ state: "unmeasured" })
    })

    it("pulada, adiada, sem conclusão, não alcançada e terminada com a sessão", () => {
        const play = (over: Parameters<typeof night>[2], id = "a") => run([night([[0, "a"]], 20, over)], id).state
        expect([play({ marks: { a: "skipped" } }), play({ marks: { a: "postponed" } }), play({}), play({}, "b"), play({ finished: true }), play({ marks: { a: "skipped" }, finished: true })]).toEqual(["skipped", "postponed", "open", "unplayed", "done", "skipped"])
        expect(sceneRun([night([[0, "a"]], 20)], "outra")).toBeNull()
    })
})

describe("a cena jogada e a de agora", () => {
    const fight = (count: number, id = crypto.randomUUID()): ScriptBlock => ({ id: crypto.randomUUID(), sceneId: "a", order: 1, locked: false, content: { ...emptyBlock("encounter", "Emboscada"), type: "combat", participants: [{ id, name: "Goblin", ref: null, count, role: "" }] } as never })
    const of = (over: Partial<ScriptScene>, ...blocks: ScriptBlock[]) => ({ scene: scene("a", over), blocks: [pace("a", 30), ...blocks] })

    it("ignora ids e minutos, avisa do texto e recusa outro tipo ou outros inimigos", () => {
        const now = of({ summary: "O salão." }, fight(3))
        expect(versionOf({ ...of({ summary: "O salão." }, fight(3)), blocks: [pace("a", 90), fight(3)] }, now)).toBe("same")
        expect(versionOf(of({ summary: "Outro texto." }, fight(3)), now)).toBe("revised")
        expect(versionOf(of({ summary: "O salão." }, fight(4)), now)).toBe("changed")
        expect(versionOf(of({ summary: "O salão." }), now)).toBe("changed")
        expect(versionOf({ scene: scene("a"), blocks: [{ ...pace("a", 30), content: { ...emptyBlock("pace"), type: "combat" } }] }, { scene: scene("a"), blocks: [pace("a", 30)] })).toBe("changed")
        // Sem trecho de duração, não há tipo para comparar.
        expect(versionOf({ scene: scene("a"), blocks: [] }, { scene: scene("a"), blocks: [pace("a", 30)] })).toBe("same")
    })
})

describe("a cena que mudou entre uma visita e outra", () => {
    const fight: ScriptBlock = { id: "luta", sceneId: "a", order: 1, locked: false, content: { ...emptyBlock("encounter", "Emboscada"), type: "combat", participants: [{ id: "x", name: "Goblin", ref: null, count: 3, role: "" }] } as never }
    const plain = script({ a: 30, b: 20 })
    const crowded = { ...script({ a: 30, b: 20 }, 20 * MIN), blocks: [pace("a", 30), pace("b", 20), fight] }
    const against = (nights: Night[], now: NightScript) => runVersion(sceneRun(nights, "a")!, "a", { scene: now.scenes[0]!, blocks: now.blocks })

    it("na mesma noite ou em outra, a visita incompatível tira a duração inteira da conta", () => {
        const same = [night([[0, "a"], [20, "b"], [30, "a"]], 70, { scripts: [plain, crowded], marks: { a: "done" } })]
        const apart = [night([[0, "a"]], 20, { scripts: [plain] }), night([[0, "a"]], 40, { scripts: [{ ...crowded, at: 0 }], marks: { a: "done" } })]
        for (const nights of [same, apart]) {
            expect(sceneRun(nights, "a")).toMatchObject({ played: 60 * MIN, visits: 2, planned: 30 })
            expect([against(nights, plain), against(nights, crowded)]).toEqual(["mixed", "mixed"])
            expect(isSteady(sceneRun(nights, "a")!, "a")).toBe(false)
        }
        const stats = sceneStats(timed("a", [sample("1", 60, { version: "mixed" }), sample("2", 60)]))
        expect(stats.suggestion).toBeNull()
        expect(apartText(stats)).toBe("1 jogada em parte em outra versão")
    })

    it("o roteiro que mudou com outra cena em jogo, ou na pausa, não é de nenhuma visita", () => {
        const between = [plain, crowded, { ...plain, at: 28 * MIN }]
        for (const steps of [[[0, "a"], [20, "b"], [30, "a"]], [[0, "a"], [20, "a", "pausa"], [30, "a"]]] as Step[][]) expect(against([night(steps, 70, { scripts: between, marks: { a: "done" } })], plain)).toBe("same")
        expect(against([night([[0, "a"]], 20), night([[0, "a"]], 20, { scripts: [], marks: { a: "done" } })], plain)).toBeNull()
    })
})

describe("cada noite", () => {
    it("diz quanto faltava, quanto levou e onde parou", () => {
        const three = { a: 30, b: 20, c: 40 }
        const nights = [night([[0, "a"], [30, "b"], [40, null], [45, "b", "pausa"]], 60, { scripts: [script(three)], marks: { a: "done" }, finished: false }), night([[0, "b"], [20, "c"]], 75, { scripts: [script(three)], finished: true }), night(null, 60, { scripts: [], finished: null })]
        const [first, second, blind] = nightTotals(nights)
        expect(first).toEqual({ measured: true, finished: false, scenes: 3, reached: 2, changed: false, planned: 90 * MIN, missing: 0, played: 40 * MIN, idle: 5 * MIN })
        // Da cena que continuou, só o que faltava.
        expect(second).toEqual({ measured: true, finished: true, scenes: 2, reached: 2, changed: false, planned: 50 * MIN, missing: 0, played: 75 * MIN, idle: 0 })
        expect(blind).toEqual({ measured: false, finished: null, scenes: 0, reached: 0, changed: false, planned: null, missing: 0, played: 0, idle: 0 })
        const at = new Date(2026, 2, 12).getTime()
        const text = (total: typeof first) => nightText({ run: "1", at, ...total! })
        expect(text(first)).toBe("12/03/2026: previsto 1 h 30 min, de mesa 40 min · 5 min sem cena conhecida · 2 de 3 cenas jogadas · encerrada antes do fim")
        expect(text(second)).toBe("12/03/2026: previsto 50 min, de mesa 1 h 15 min (+25 min) · 2 de 2 cenas jogadas · terminada")
        expect(text(blind)).toBe("12/03/2026: sem medição · não diz se terminou")
        expect(text({ ...second!, missing: 1 })).toContain("de mesa 1 h 15 min · 1 cena sem estimativa")
    })

    describe("quando o roteiro muda na mesma noite", () => {
        const at = new Date(2026, 2, 12).getTime()
        const fight: ScriptBlock = { id: "luta", sceneId: "a", order: 1, locked: false, content: { ...emptyBlock("encounter", "Emboscada"), type: "combat", participants: [{ id: "x", name: "Goblin", ref: null, count: 3, role: "" }] } as never }
        /** O roteiro adotado no minuto 10, com a luta nova na cena. */
        const adopted = (minutes: number): NightScript => ({ ...script({ a: minutes }, 10 * MIN), blocks: [pace("a", minutes), fight] })
        const only = (steps: Step[], end: number, ...scripts: NightScript[]) => {
            const [total] = nightTotals([night(steps, end, { scripts, finished: true })])
            return { total: total!, text: nightText({ run: "1", at, ...total! }) }
        }

        it("antes de jogar a cena, vale o previsto do roteiro adotado", () => {
            const { total, text } = only([[0, null], [10, "a"]], 70, script({ a: 30 }), adopted(60))
            expect(total).toMatchObject({ changed: false, planned: 60 * MIN, played: 60 * MIN })
            expect(text).toBe("12/03/2026: previsto 1 h, de mesa 1 h (+0 min) · 10 min sem cena conhecida · 1 de 1 cena jogada · terminada")
            // O de antes só esteve em uso com a mesa parada.
            expect(only([[0, "a", "pausa"], [10, "a"]], 70, script({ a: 30 }), adopted(60)).total).toMatchObject({ changed: false, planned: 60 * MIN })
        })

        it("com a cena em jogo, mostra o tempo e diz que mudou, sem diferença", () => {
            const explained = "12/03/2026: de mesa 1 h · o roteiro mudou durante a noite, sem um previsto só para comparar · 1 cena jogada · terminada"
            // Outra luta, com a mesma duração prevista ou com outra; só outra duração.
            for (const next of [adopted(30), adopted(60), script({ a: 60 }, 10 * MIN)]) {
                const { total, text } = only([[0, "a"]], 60, script({ a: 30 }), next)
                expect(total).toMatchObject({ changed: true, planned: null, played: 60 * MIN })
                expect(text).toBe(explained)
            }
            expect(only([[0, "a"]], 60, script({ a: 30 }), script({ a: 30, b: 20 }, 10 * MIN)).total).toMatchObject({ changed: true, planned: null, scenes: null, reached: 1 })
        })

        it("a cena jogada que saiu do roteiro continua na contagem da noite", () => {
            const { total, text } = only([[0, "a"], [20, "b"]], 60, script({ a: 30, b: 40 }), script({ b: 40 }, 20 * MIN))
            expect(total).toMatchObject({ changed: true, scenes: null, reached: 2, played: 60 * MIN })
            expect(text).toBe("12/03/2026: de mesa 1 h · o roteiro mudou durante a noite, sem um previsto só para comparar · 2 cenas jogadas · terminada")
        })

        it("só o texto mudou: o previsto é o mesmo, e a diferença vale", () => {
            const rewritten = { ...script({ a: 30 }, 10 * MIN), scenes: [scene("a", { summary: "Outro texto." })] }
            const { total, text } = only([[0, "a"]], 45, script({ a: 30 }), rewritten)
            expect(total).toMatchObject({ changed: false, planned: 30 * MIN })
            expect(text).toContain("previsto 30 min, de mesa 45 min (+15 min)")
        })
    })
})

const sample = (key: string, played: number, over: Partial<TimingSample> = {}): TimingSample => ({ run: key, state: "done", version: "same", planned: 30, played: played * MIN, first: played * MIN, visits: 1, ...over })
const timed = (id: string, samples: TimingSample[], over: Partial<TimingScene> = {}): TimingScene => ({ id, title: id, minutes: 30, required: true, revision: 1, locked: false, played: false, samples, encounters: [], ...over })
const runOf = (key: string, at = 0, over: Partial<TimingRun> = {}): TimingRun => ({ key, from: { at }, to: { at }, nights: 1, unmeasured: 0, idle: 0, unknown: 0, elsewhere: 0, ...over })
const session = (...scenes: TimingScene[]) => [{ id: "s", title: "Noite", target: 240, route: null, nights: [], scenes }]

describe("estimativa revisada", () => {
    it("é a mediana, em passos de 5 minutos, e desmarcar uma execução refaz a conta", () => {
        expect([median([]), median([3, 1, 2]), median([1, 2, 3, 10])]).toEqual([null, 2, 2.5])
        expect([roundedMinutes(1 * MIN), roundedMinutes(47 * MIN), roundedMinutes(48 * MIN)]).toEqual([5, 45, 50])
        const row = timed("a", [sample("1", 44), sample("2", 46), sample("3", 200)])
        expect(sceneStats(row)).toMatchObject({ suggestion: 45, median: 46 * MIN, range: { min: 44 * MIN, max: 200 * MIN }, long: 3, planned: 3, decided: 3 })
        expect(sceneStats(row, new Set(["3"]))).toMatchObject({ suggestion: 45, median: 45 * MIN })
        expect(sceneStats(row, new Set(["2", "3"])).suggestion).toBeNull()
    })

    it("não sugere com uma execução nem por uma diferença pequena", () => {
        expect(sceneStats(timed("a", [sample("1", 60)]))).toMatchObject({ suggestion: null, median: 60 * MIN })
        expect(sceneStats(timed("a", [sample("1", 33), sample("2", 34)], { minutes: 35 })).suggestion).toBeNull()
        expect(sceneStats(timed("a", [sample("1", 95), sample("2", 95)], { minutes: 100 })).suggestion).toBeNull()
        expect(sceneStats(timed("a", [sample("1", 90), sample("2", 90)], { minutes: 100 })).suggestion).toBe(90)
        expect(sceneStats(timed("a", [sample("1", 12), sample("2", 12)], { minutes: null })).suggestion).toBe(10)
    })

    it("fora da conta, com o motivo: puladas, sem medição, sem conclusão e versões que não se comparam", () => {
        const row = timed("a", [sample("1", 40), sample("2", 50, { version: "revised" }), sample("3", 0, { state: "skipped" }), sample("4", 0, { state: "unmeasured" }), sample("5", 10, { state: "open" }), sample("6", 90, { version: "changed" }), sample("7", 5, { version: "resized" }), sample("8", 5, { version: null })])
        const stats = sceneStats(row)
        expect(stats).toMatchObject({ suggestion: 45, skipped: 1, decided: 3, revised: 1 })
        expect(stats.counted.map((item) => item.run)).toEqual(["1", "2"])
        expect(apartText(stats)).toBe("1 pulada, 1 sem medição, 1 sem conclusão, 1 outra versão da cena, 1 encurtada ou ampliada na partida e 1 sem o roteiro usado")
        expect(reasonText(stats, 30)).toContain("Em 2 execuções comparáveis, a cena durou 40 min e 50 min. A estimativa de agora é 30 min.")
        expect(row.samples.filter(isComparable)).toHaveLength(2)
    })

    it("a cena que já foi jogada aqui não recebe sugestão", () => {
        const samples = [sample("1", 60), sample("2", 60)]
        expect(suggestionsIn(session(timed("a", samples), timed("b", samples, { played: true }))).map(({ scene, minutes }) => [scene.id, minutes])).toEqual([["a", 60]])
    })
})

describe("a aventura inteira", () => {
    it("só soma como total a execução medida do começo ao fim, e aponta os gargalos", () => {
        const scenes = [timed("a", [sample("1", 60), sample("2", 50)]), timed("b", [sample("1", 0, { state: "skipped" }), sample("2", 32)]), timed("c", [sample("1", 40, { planned: null })])]
        expect(runTotal(scenes, "1")).toEqual({ run: "1", complete: true, scenes: 2, played: 100 * MIN, against: { planned: 30 * MIN, played: 60 * MIN } })
        const result = compare({ sessions: session(...scenes), runs: [runOf("1"), runOf("2")] })
        expect(result).toMatchObject({ total: 100 * MIN, complete: 1, covered: 3, scenes: 3 })
        expect(result.runs[1]).toMatchObject({ complete: false, scenes: 2, played: 82 * MIN })
        expect(result.bottlenecks.map(({ scene }) => scene.id)).toEqual(["a"])
    })

    it("uma execução ou nenhuma comparável vira aviso, e não conclusão", () => {
        const warned = (samples: TimingSample[], runs: TimingRun[]) => {
            const timing = { sessions: session(timed("a", samples), timed("b", [])), runs, open: true }
            return warningsOf(timing, compare(timing)).join(" ")
        }
        expect(warned([sample("1", 60)], [runOf("1", 0, { unmeasured: 1 })])).toMatch(/uma só execução comparável.*Nenhuma execução foi medida do começo ao fim.*1 cena não tem.*1 sessão foi jogada sem medir.*em andamento/)
        expect(warned([sample("1", 60, { version: "changed" }), sample("2", 50, { version: "changed" })], [runOf("1"), runOf("2")])).toMatch(/^Nenhuma execução desta aventura/)
        expect(noSuggestionText(sceneStats(timed("a", [sample("1", 60)])))).toContain("é pouco para sugerir")
    })

    it("não mostra uma data mais certa do que ela é", () => {
        const at = new Date(2026, 2, 12).getTime()
        expect(periodText([runOf("1", at), runOf("2", new Date(2026, 3, 2).getTime())])).toBe("12/03/2026 a 02/04/2026")
        expect(periodText([{ from: { at, when: { precision: "unknown", text: "" } }, to: { at, when: { precision: "unknown", text: "" } } }])).toBe("data desconhecida")
        expect([spentText(0), spentText(10_000), spentText(90 * MIN)]).toEqual(["0 min", "menos de 1 min", "1 h 30 min"])
    })
})
