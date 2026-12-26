import { describe, expect, it } from "vitest"
import type { PlanCommand } from "@/features/campaigns/plan/schema"
import type { PrepBlock } from "@/features/campaigns/session-prep/types"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { clueAlternatives } from "@/features/campaigns/session-routes/alternatives"
import { applyRoute, proposedPlan } from "@/features/campaigns/session-routes/apply"
import { checkRoute, isBlocked, type OtherSession } from "@/features/campaigns/session-routes/check"
import { routeTarget } from "@/features/campaigns/session-routes/constants"
import { alignedScenes, differences, stepDifference } from "@/features/campaigns/session-routes/diff"
import { effectiveScript, placedBlocks, routeScenes, routeTiming, scenePrint } from "@/features/campaigns/session-routes/effective"
import { emptyRoute, PLANNED, type Route, type ScriptScene } from "@/features/campaigns/session-routes/types"
import { add, all, nameOf, P, plan, update } from "../plan/build"
import { block, clue, extra, paces, route, row, TIMES, way } from "./build"

const MIRA = "a".repeat(24)
const REF = { type: "entry" as const, id: MIRA }
const scenes = (played: string[] = []): ScriptScene[] => TIMES.map(([name]) => ({ id: P(name), title: name, summary: "", involved: name === "Salão" ? [MIRA] : [], played: played.includes(name) }))
const carta = (over: object = {}) => block("carta", "Cripta", 1, clue("A carta", { ways: [way("lareira"), way("Mira", null, REF)], ...over }))
const make = (blocks: PrepBlock[] = [carta()], played: string[] = []) => ({ scenes: scenes(played), blocks: [...paces(), ...blocks] })
const story = (...commands: PlanCommand[]) => plan(add("Cap", "chapter"), add("Noite 1", "session", "Cap"), ...TIMES.map(([name]) => add(name, "scene", "Noite 1")), add("Noite 2", "session", "Cap"), add("Depois", "scene", "Noite 2"), ...commands)
const check = (script: ReturnType<typeof make>, of: Route, { content = story(), others = [] as OtherSession[], pending = new Map<string, string[]>() } = {}) => checkRoute({ script, content, minutes: 240, oneShot: true, others, pending }, of)
const kinds = (issues: ReturnType<typeof check>, level: "block" | "warn") => issues.filter((issue) => issue.level === level).map((issue) => issue.kind)
const short = (over: object = {}) => route("essential", { target: 120, scenes: [row("Portão", "condense", { minutes: 25, print: "" }), row("Salão", "condense", { minutes: 35 }), row("Cripta", "skip", { transition: "O zelador conta." }), row("Ritual", "condense", { minutes: 60 })], ...over })
const moved = { id: P("carta"), sceneId: P("Salão"), text: "Mira confessa.", source: REF }

describe("o roteiro num caminho", () => {
    it("quatro horas viram duas, sem perder a pista que estava na cena pulada", () => {
        const script = make()
        const essential = short({ clues: [moved] })
        const now = effectiveScript(script, essential)
        expect(now.scenes.map((scene) => scene.title)).toEqual(["Portão", "Salão", "Ritual"])
        expect(now.blocks.find((item) => item.id === P("carta"))).toMatchObject({ sceneId: P("Salão"), content: { title: "A carta", ways: [{ text: "Mira confessa.", source: REF }] } })
        expect(routeTiming(script, essential, { minutes: 240 }, true)).toMatchObject({ required: 120, target: 120, missing: 0 })
        expect(isBlocked(check(script, essential))).toBe(false)
        // O roteiro lido não muda.
        expect(script.blocks.find((item) => item.id === P("carta"))!.sceneId).toBe(P("Cripta"))
    })
    it("o Planejado é o próprio roteiro, menos o que nasceu no Estendido", () => {
        const script = make()
        expect(effectiveScript(script, PLANNED)).toEqual({ scenes: script.scenes, blocks: script.blocks })
        expect(effectiveScript(script, route("planned", {}, ["Cripta"])).scenes.map((scene) => scene.title)).toEqual(["Portão", "Salão", "Ritual"])
        expect(effectiveScript(script, route("extended", {}, ["Cripta"])).scenes).toHaveLength(4)
        expect(routeScenes(script, route("extended", {}, ["Cripta"]))[2]).toMatchObject({ mode: "new", out: false })
    })
    it("a cena já jogada é igual em todos, e a que tem trecho bloqueado não encolhe nem sai", () => {
        const script = make([carta(), block("runas", "Salão", 2, { ...emptyBlock("aloud"), text: "Runas." } as PrepBlock["content"], { locked: true })], ["Portão"])
        const rows = routeScenes(script, route("essential", { scenes: [row("Portão", "skip"), row("Salão", "condense", { minutes: 10 }), row("Cripta", "skip")] }))
        expect(rows.map(({ mode, fixed, minutes }) => [mode, fixed, minutes])).toEqual([["keep", "played", 60], ["keep", "locked", 60], ["skip", null, null], ["keep", null, 75]])
    })
    it("as cenas novas entram onde a proposta diz, na ordem dela", () => {
        const long = route("extended", { extras: [extra("Moinho", "Salão"), extra("Poço", "Salão"), extra("Prólogo", null)] })
        expect(routeScenes(make(), long).map((scene) => scene.title)).toEqual(["Prólogo", "Portão", "Salão", "Moinho", "Poço", "Cripta", "Ritual"])
        // Ainda não estão no plano: nada fora da comparação as lê.
        expect(effectiveScript(make(), long).scenes).toHaveLength(4)
        expect(routeTiming(make(), long, { minutes: 240 }, true)).toMatchObject({ required: 195, optional: 135 })
    })
    it("propõe metade no Essencial e um quarto a mais no Estendido", () => {
        expect([routeTarget("essential", 240), routeTarget("extended", 240), routeTarget("essential", 20), routeTarget("extended", null)]).toEqual([120, 300, 15, null])
    })
})

describe("conferência", () => {
    it("a pista importante sem nenhuma forma de descoberta impede; com destino, não", () => {
        expect(check(make(), short())[0]).toMatchObject({ kind: "clue", level: "block", clueId: P("carta"), sceneId: P("Cripta") })
        const now = check(make(), short({ clues: [moved] }))
        expect(kinds(now, "block")).toEqual([])
        expect(kinds(now, "warn")).toContain("single")
        // O destino que também saiu do caminho não conta.
        expect(kinds(check(make(), short({ clues: [{ ...moved, sceneId: P("Cripta") }] })), "block")).toEqual(["clue"])
    })
    it("outra forma numa cena mantida basta, e a pista passa para ela", () => {
        const script = make([carta({ ways: [way("lareira"), way("diário", "Ritual")] })])
        expect(kinds(check(script, short()), "block")).toEqual([])
        expect(routeScenes(script, short())[3]!.moved).toMatchObject([{ title: "A carta", from: P("Cripta"), text: "Por diário." }])
    })
    it("a que ainda se descobre em outra sessão avisa em vez de impedir", () => {
        const script = make([carta({ ref: REF })])
        const other = { title: "Noite 2", cites: new Set([MIRA]), clues: new Set([MIRA]) }
        const now = check(script, short(), { others: [other] })
        expect(kinds(now, "block")).toEqual([])
        expect(now.find((issue) => issue.kind === "elsewhere")!.text).toContain("Noite 2")
        // Só citada lá: continua sem como ser descoberta.
        expect(kinds(check(script, short(), { others: [{ ...other, clues: new Set() }] }), "block")).toEqual(["clue"])
    })
    it("a pista bloqueada não sai da cena dela, mesmo com destino dado antes do bloqueio", () => {
        const senha = (locked: boolean) => block("senha", "Salão", 2, clue("A senha", { ways: [way("livro", "Cripta")] }), { locked })
        const essential = route("essential", { scenes: [row("Cripta", "skip", { transition: "x" })], clues: [{ id: P("senha"), sceneId: P("Portão"), text: "Na guarita.", source: null }] })
        const at = (script: ReturnType<typeof make>) => [placedBlocks(script, essential), effectiveScript(script, essential).blocks].map((blocks) => blocks.find((item) => item.id === P("senha")))
        for (const found of at(make([senha(false)]))) expect(found).toMatchObject({ sceneId: P("Portão"), content: { ways: [{ text: "Na guarita." }] } })
        const script = make([senha(true)])
        for (const found of at(script)) expect(found).toEqual(senha(true))
        expect(check(script, essential)[0]).toMatchObject({ kind: "clue", level: "block", clueId: P("senha") })
        // A saída que resta é manter a cena em que ela é descoberta.
        expect(clueAlternatives(script, essential, P("senha"))).toEqual({ source: [], scenes: [], condense: { id: P("Cripta"), title: "Cripta" }, locked: true })
        expect(kinds(check(script, route("essential", { scenes: [row("Cripta", "condense", { minutes: 20 })] })), "block")).toEqual([])
    })
    it("cena mantida que depende da pulada impede, também em outra sessão", () => {
        const safe = short({ clues: [moved] })
        const now = check(make(), safe, { content: story(update("Ritual", { requires: [all("Cripta")] }), update("Depois", { requires: [all("Cripta")] })) })
        expect(now.filter((issue) => issue.level === "block").map((issue) => [issue.kind, issue.sceneId && nameOf(issue.sceneId)])).toEqual([["depends", "Ritual"], ["depends", "Cripta"]])
        const either = story(update("Ritual", { requires: [{ mode: "any", nodeIds: [P("Cripta"), P("Salão")] }] }))
        expect(kinds(check(make(), safe, { content: either }), "block")).toEqual([])
    })
    it("o que já era assim no Planejado vira aviso, e ele nunca é impedido", () => {
        const lost = make([carta({ ways: [] }), block("anel", "Cripta", 2, clue("O anel", { ways: [way("sumida", "Fora")] }))])
        expect(kinds(check(lost, PLANNED), "block")).toEqual([])
        expect(kinds(check(make(), route("planned", {}, ["Cripta"])), "block")).toEqual([])
    })
    it("um caminho sem cena nenhuma não serve", () => {
        expect(kinds(check(make([]), route("essential", { scenes: TIMES.map(([name]) => row(name, "skip")) })), "block")).toContain("empty")
    })
    it("avisa do que falta sem impedir: obrigatória pulada, transição, duração, recurso, tempo e cena mudada", () => {
        const now = check(make([]), route("essential", { target: 30, scenes: [row("Portão", "skip"), row("Salão", "condense", { print: "antiga" })] }), { pending: new Map([[P("Ritual"), ["mapa"]]]) })
        expect(kinds(now, "block")).toEqual([])
        for (const kind of ["required", "transition", "duration", "resource", "time", "changed"]) expect(kinds(now, "warn")).toContain(kind)
    })
})

describe("alternativas para a pista", () => {
    it("primeiro onde a mesma fonte já aparece, depois as outras cenas e encurtar em vez de pular", () => {
        const found = clueAlternatives(make(), short(), P("carta"))!
        expect(found.source).toEqual([{ id: P("carta"), sceneId: P("Salão"), text: "Por Mira.", source: REF }])
        expect(found.scenes.map((scene) => scene.title)).toEqual(["Portão", "Ritual"])
        expect(found.condense).toEqual({ id: P("Cripta"), title: "Cripta" })
        expect(clueAlternatives(make(undefined, ["Salão"]), short(), P("carta"))!.source).toEqual([])
    })
})

describe("ajustes do mestre", () => {
    const base = emptyRoute(120)
    const scene = (name: string, mode: "keep" | "condense" | "expand" | "skip", minutes: number | null = null, route: "essential" | "extended" = "essential") => ({ type: "scene" as const, route, id: P(name), mode, minutes, how: "", transition: "" })
    it("guarda só a diferença, com a impressão da cena", () => {
        const script = make()
        const changed = applyRoute(base, scene("Salão", "condense", 30), script, [])
        expect(changed.scenes).toEqual([row("Salão", "condense", { minutes: 30, print: scenePrint(script.scenes[1]!, script.blocks) })])
        expect(applyRoute(changed, scene("Salão", "keep"), script, []).scenes).toEqual([])
    })
    it("recusa pular a jogada e a bloqueada, e levar a pista para cena que não acontece", () => {
        const script = make([carta(), block("runas", "Salão", 2, emptyBlock("aloud"), { locked: true })], ["Portão"])
        expect(() => applyRoute(base, scene("Portão", "skip"), script, [])).toThrow("já aconteceu")
        expect(() => applyRoute(base, scene("Salão", "skip"), script, [])).toThrow("bloqueado")
        expect(() => applyRoute(short().plan!, { type: "clue", route: "essential", id: P("carta"), to: { sceneId: P("Cripta"), text: "x", source: null } }, make(), [])).toThrow("acontece neste caminho")
        expect(() => applyRoute(base, scene("Fora", "skip"), script, [])).toThrow("não está mais")
        const locked = make([block("carta", "Salão", 1, clue("A carta", { ways: [way("lareira", "Cripta")] }), { locked: true })])
        expect(() => applyRoute(base, { type: "clue", route: "essential", id: P("carta"), to: { sceneId: P("Portão"), text: "x", source: null } }, locked, [])).toThrow("bloqueada")
        // Nem a proposta da IA a leva.
        expect(proposedPlan(base, { ...base, scenes: [row("Cripta", "skip")], clues: [{ ...moved, sceneId: P("Portão") }] }, locked, "essential", []).clues).toEqual([])
    })
    it("propor de novo não muda o que está travado nem o lugar que ele deu à pista", () => {
        const before = { ...emptyRoute(120), scenes: [row("Salão", "condense", { minutes: 40, how: "Meu jeito", locked: true })], clues: [moved], extras: [extra("Minha", "Salão", { locked: true }), extra("Solta", "Salão")] }
        const proposal = { target: 120, scenes: [row("Salão", "skip"), row("Cripta", "skip"), row("Portão", "skip")], clues: [{ ...moved, sceneId: P("Ritual"), text: "Outra." }], extras: [extra("Da IA", "Ritual")] }
        const now = proposedPlan(before, proposal, make([carta()], ["Portão"]), "extended", [])
        expect(now.scenes.map((item) => [nameOf(item.id), item.mode, item.how])).toEqual([["Salão", "condense", "Meu jeito"], ["Cripta", "skip", ""]])
        expect(now.clues).toEqual([moved])
        expect(now.extras.map((item) => item.title)).toEqual(["Minha", "Da IA"])
        expect(proposedPlan(before, proposal, make(), "essential", []).extras).toEqual([])
    })
})

describe("diferenças", () => {
    it("alinha as cenas dos três caminhos e anda entre as que mudam, dando a volta", () => {
        const script = make([])
        const lists = [route("essential", { scenes: [row("Salão", "skip")] }), PLANNED, route("extended", { extras: [extra("Moinho", "Cripta")] })].map((item) => routeScenes(script, item))
        const order = alignedScenes(lists)
        expect(order.map(nameOf)).toEqual(["Portão", "Salão", "Cripta", "Moinho", "Ritual"])
        const changed = differences(lists)
        expect(changed.map(nameOf)).toEqual(["Salão", "Moinho"])
        expect([stepDifference(order, changed, null, 1), stepDifference(order, changed, P("Salão"), 1), stepDifference(order, changed, P("Ritual"), 1), stepDifference(order, changed, P("Salão"), -1), stepDifference(order, [], null, 1)].map((id) => id && nameOf(id))).toEqual(["Salão", "Moinho", "Salão", "Moinho", null])
    })
})
