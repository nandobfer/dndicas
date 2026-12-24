import { describe, expect, it } from "vitest"
import { applyHypothesis, hypothesisProblem } from "@/features/campaigns/coherence/hypothesis"
import type { CoherenceBase, Hypothesis } from "@/features/campaigns/coherence/types"
import type { PlanCommand } from "@/features/campaigns/plan/schema"
import { add, all, any, connect, P, plan } from "../plan/build"
import { base, bond, clock, E, entry, impact, ref, script, span, way, what } from "./build"

const prepared = { status: "prepared" as const }
const DAY = 24
const story = (...more: PlanCommand[]) => plan(add("C1", "chapter", null, prepared), add("S2", "session", "C1", prepared), add("cais", "scene", "S2", prepared), add("vila", "scene", "S2", prepared), add("torre", "scene", "S2", prepared), ...more)
const dies = (name: string): Hypothesis => ({ type: "being", entryId: E(name), status: "dead" })
const frozen = (value: CoherenceBase) => JSON.stringify(value, (_key, item: unknown) => (item instanceof Map ? [...item] : item instanceof Set ? [...item] : item))

describe("a morte do informante", () => {
    const value = (ways = [way("Mira conta tudo", "Mira")]) =>
        base(story(), {
            entries: [entry("Mira", { status: "alive", relations: [bond("Culto", "espiã em")] }), entry("Tobias"), entry("Culto", { kind: "faction", relations: [bond("Coroa", "inimigo de")] }), entry("Coroa", { kind: "faction", relations: [bond("Culto", "inimigo de")] }), entry("Achar o selo", { kind: "quest", status: "active", steps: [{ text: "Falar com Mira", done: false }], relations: [bond("Mira", "depende de")] })],
            blocks: [script("O selo", "vila", "clue", { important: true, truth: "É falso.", ways })],
        })

    it("alcança a pista sem outra fonte, a missão e a facção", () => {
        const result = what(value(), dies("Mira"))
        expect(result.title).toBe("Se Mira morrer")
        expect(impact(value(), dies("Mira"), "O selo")).toMatchObject({ group: "direct", targets: [P("O selo")], title: "“O selo” não teria como ser descoberta" })
        expect(impact(value(), dies("Mira"), "A missão “Achar o selo”")).toBeDefined()
        expect(impact(value(), dies("Mira"), "Culto")).toMatchObject({ group: "direct", chain: ["Se Mira morrer", "espiã em → Culto"] })
    })

    it("a versão muda com a evidência, mesmo quando título, resumo e ids continuam iguais", () => {
        const id = `finding:clue:${P("O selo")}`
        const at = (own: CoherenceBase) => what(own, dies("Mira")).impacts.find((row) => row.id === id)!
        const [tavern, dock] = [at(value([way("Mira conta na taverna", "Mira")])), at(value([way("Mira conta no cais", "Mira")]))]
        const shown = ({ stamp: _stamp, ...row }: typeof tavern) => row
        expect(shown(dock)).toEqual({ ...shown(tavern), basis: shown(dock).basis })
        expect(dock.stamp).not.toBe(tavern.stamp)
        expect(at(value([way("Mira conta na taverna", "Mira")])).stamp).toBe(tavern.stamp)
    })

    it("o vínculo em volta não prende: cada facção aparece uma vez, com a cadeia até ela", () => {
        const rows = what(value(), dies("Mira")).impacts.filter((row) => row.id.startsWith("entry:"))
        expect(rows.filter((row) => row.title.includes("Coroa"))).toHaveLength(1)
        expect(rows.find((row) => row.title.includes("Coroa"))).toMatchObject({ group: "indirect", chain: ["Se Mira morrer", "espiã em → Culto", "inimigo de → Coroa"] })
    })

    it("com outra fonte, mostra o caminho que continua de pé", () => {
        const two = value([way("Mira conta tudo", "Mira"), way("Tobias desconfia", "Tobias")])
        expect(what(two, dies("Mira")).impacts.find((row) => row.id === `clue:${P("O selo")}`)).toMatchObject({ group: "alternative", text: expect.stringContaining("Tobias desconfia") })
    })

    it("vínculo duvidoso é incerteza, e o encerrado não conta", () => {
        const only = (over: object) => base(story(), { entries: [entry("Mira", { status: "alive", relations: [bond("Culto", "espiã em", over)] }), entry("Culto", { kind: "faction" })] })
        expect(impact(only({ doubtful: true }), dies("Mira"), "Culto")).toMatchObject({ group: "uncertain" })
        expect(impact(only({ until: { playId: "p" } }), dies("Mira"), "Culto")).toBeUndefined()
    })

    it("o que se sugere serve ao plano: não manda corrigir o diário, ignorar, nem conta a hipótese", () => {
        const present = base(story(), { entries: [entry("Mira")], blocks: [script("Informante", "vila", "npc", { ref: ref("Mira"), play: "Fala baixo." })] })
        const rows = [value(), value([way("Mira conta tudo", "Mira"), way("Tobias desconfia", "Tobias")]), present].flatMap((own) => what(own, dies("Mira")).impacts)
        expect(rows.filter((row) => row.suggestion).length).toBeGreaterThan(3)
        for (const row of rows) expect(row.suggestion).not.toMatch(/diário|ignore|morr|não está mais/i)
    })

    it("tudo é condicional e nada muda na base", () => {
        const own = value()
        const before = frozen(own)
        const text = what(own, dies("Mira")).impacts.map((row) => `${row.title} ${row.text}`).join("\n")
        expect(text).not.toMatch(/morreu|segundo o diário|não vai mais acontecer|no diário, |ficou sem/)
        expect(frozen(own)).toBe(before)
        expect(what(own, dies("Mira"))).toEqual(what(own, dies("Mira")))
    })

    it("voltar resolve o que a morte tinha quebrado", () => {
        const own = value()
        const dead = applyHypothesis(own, dies("Mira"))
        expect(what({ ...dead, divergence: own.divergence }, { type: "being", entryId: E("Mira"), status: "alive" }).solved).toEqual(expect.arrayContaining(["“O selo” não tem como ser descoberta"]))
    })
})

describe("cenas e caminhos", () => {
    it("pular uma cena derruba quem a exige, pela cadeia, e mostra quem ainda tem outra opção", () => {
        const content = story(add("cripta", "scene", "S2", { ...prepared, requires: [all("vila")] }), add("final", "scene", "S2", { ...prepared, requires: [all("cripta")] }), add("fuga", "scene", "S2", { ...prepared, requires: [any("vila", "torre")] }))
        const skip: Hypothesis = { type: "scene", nodeId: P("vila"), outcome: "skipped" }
        const find = (title: string) => impact(base(content), skip, title)
        expect(find("cripta")).toMatchObject({ group: "direct" })
        expect(find("final")).toMatchObject({ group: "indirect", chain: ["Se “vila” for pulada", "“vila”", "“cripta”", "“final”"] })
        expect(find("fuga")).toMatchObject({ group: "alternative", text: "Por “torre”." })
    })

    it("escolher um caminho deixa o outro para trás", () => {
        const content = story(connect("cais", "vila", "Pela estrada"), connect("cais", "torre", "Pelo rio"))
        const rows = what(base(content), { type: "path", from: P("cais"), to: P("vila") }).impacts
        expect(rows.some((row) => row.title.includes("torre") && row.group === "direct")).toBe(true)
        expect(rows.some((row) => row.title.includes("vila"))).toBe(false)
    })

    it("dependência em círculo não trava a simulação", () => {
        const content = story(connect("vila", "torre"), connect("torre", "vila"))
        expect(what(base(content), { type: "scene", nodeId: P("vila"), outcome: "skipped" }).title).toContain("vila")
    })
})

describe("tempo, itens e vínculos", () => {
    it("o tempo move o relógio dele e, por ele, o que espera", () => {
        const time = { id: "t", kind: "time" as const, every: DAY, step: 4, since: 0, at: 0 }
        const clocks = [clock("Ritual", { triggers: [time], effect: "O portal abre." }), clock("Invasão", { triggers: [{ id: "c", kind: "clock", clockId: "Ritual", step: 1 }] })]
        const value = base(story(), { story: { clocks, spans: [span(1, 1)] } })
        const hours = (count: number): Hypothesis => ({ type: "time", hours: count })
        expect(impact(value, hours(2 * DAY), "Ritual")).toMatchObject({ group: "direct", title: "O relógio “Ritual” completaria" })
        expect(impact(value, hours(2 * DAY), "Invasão")).toMatchObject({ group: "indirect", chain: ["Se passar mais 2 dias", "“Ritual”", "“Invasão”"] })
        expect(impact(value, hours(1), "Ritual")).toBeUndefined()
    })

    it("relógios que esperam um pelo outro terminam", () => {
        const wait = (id: string, other: string) => clock(id, { triggers: [{ id: `de ${other}`, kind: "clock", clockId: other, step: 4 }, { id: `tempo ${id}`, kind: "time", every: DAY, step: 1, since: 0, at: 0 }] })
        expect(what(base(story(), { story: { clocks: [wait("A", "B"), wait("B", "A")], spans: [] } }), { type: "time", hours: 10 * DAY }).impacts.length).toBeGreaterThan(0)
    })

    it("item que muda de dono só vale na hipótese", () => {
        const value = base(story(), { entries: [entry("Lua", { kind: "item" }), entry("Ana", { kind: "character", characterId: "c1" })], blocks: [script("Baú", "vila", "reward", { items: [{ id: P("i"), name: "Lua", ref: ref("Lua"), count: 1, type: "item" as never }] })] })
        expect(impact(value, { type: "item", entryId: E("Lua"), holderId: E("Ana") }, "Lua")).toMatchObject({ group: "direct", targets: [P("Baú")] })
        expect(value.entries.get(E("Lua"))!.holder).toBeNull()
    })

    it("terminar um vínculo alcança só o outro lado dele", () => {
        const value = base(story(), { entries: [entry("Mira", { relations: [bond("Culto", "espiã em", { id: "r1" }), bond("Coroa", "serve a", { id: "r2" })] }), entry("Culto", { kind: "faction" }), entry("Coroa", { kind: "faction" })] })
        const rows = what(value, { type: "bond", entryId: E("Mira"), relation: "r1" }).impacts.map((row) => row.title)
        expect(rows).toContain("Facção “Culto”")
        expect(rows).not.toContain("Facção “Coroa”")
    })
})

describe("hipóteses que não valem", () => {
    const value = base(story(), { entries: [entry("Mira", { status: "dead" }), entry("Lua", { kind: "item" })], table: { done: new Set([P("vila")]) } })
    it.each<[string, Hypothesis]>([
        ["já está morta", dies("Mira")],
        ["não é uma pessoa", dies("Lua")],
        ["registro excluído", dies("Ninguém")],
        ["cena jogada", { type: "scene", nodeId: P("vila"), outcome: "skipped" }],
        ["cena fora do plano", { type: "scene", nodeId: P("sumiu"), outcome: "happened" }],
        ["caminho que não existe", { type: "path", from: P("cais"), to: P("torre") }],
        ["vínculo que não existe", { type: "bond", entryId: E("Mira"), relation: "x" }],
    ])("%s", (_name, hypothesis) => expect(hypothesisProblem(value, hypothesis)).toMatch(/\.$/))
})
