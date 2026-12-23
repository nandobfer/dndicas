import { describe, expect, it } from "vitest"
import { estimateOf, isLived, mergeCommands, mergeSessions, moveCommands, moveSession, orderUnits, sessionUnits, splitCommands, splitSession, suggest, type SessionUnit } from "@/features/campaigns/chapters/sessions"
import type { SessionDraft } from "@/features/campaigns/chapters/types"
import { applyEdit, applyPlan } from "@/features/campaigns/plan/commands"
import type { PlanBlock, PlanCommand } from "@/features/campaigns/plan/schema"
import type { PlanContent, PlanNode } from "@/features/campaigns/plan/types"
import { add, all, any, childrenOf, connect, move, node, P, plan, update } from "../plan/build"

const unit = (id: string, minutes = 60, over: Partial<SessionUnit> = {}): SessionUnit => ({ id, title: id, minutes, stop: 1, requires: [], ...over })
const draft = (id: string, ...covers: string[]): SessionDraft => ({ id, title: id, summary: `resumo ${id}`, covers })
const mapOf = (units: SessionUnit[]) => new Map(units.map((row) => [row.id, row]))
const run = (content: PlanContent, commands: PlanCommand[]) => applyPlan(content, commands)

describe("sugerir sessões", () => {
    const twelve = Array.from({ length: 12 }, (_, i) => unit(`u${i}`))

    it("propõe até duas divisões perto da duração do grupo, sem perder nem repetir nada", () => {
        const options = suggest(twelve, { minutes: 210, pace: "normal" })
        expect(options.map((groups) => groups.length)).toEqual([3, 4])
        for (const groups of options) expect(groups.flat()).toEqual(twelve.map((row) => row.id))
    })

    it("o ritmo muda a conta, e não a estimativa da IA", () => {
        const count = (pace: "calm" | "intense") => Math.max(...suggest(twelve, { minutes: 210, pace }).map((groups) => groups.length))
        expect(count("calm")).toBeGreaterThan(count("intense"))
    })

    it("prefere parar num bom momento", () => {
        const units = [unit("a", 60, { stop: 0 }), unit("b", 60, { stop: 3 }), unit("c", 60, { stop: 0 }), unit("d", 60)]
        expect(suggest(units, { minutes: 120, pace: "normal" })).toContainEqual([["a", "b"], ["c", "d"]])
    })

    it("uma situação só vira uma sessão, e nada vira nenhuma", () => {
        expect(suggest([unit("a")], { minutes: 240, pace: "normal" })).toEqual([[["a"]]])
        expect(suggest([], { minutes: 240, pace: "normal" })).toEqual([])
    })

    it("adia o que depende de algo que ainda não veio, mesmo com uma volta na resposta", () => {
        expect(orderUnits([unit("b", 60, { requires: ["a"] }), unit("a"), unit("c")]).map((row) => row.id)).toEqual(["a", "b", "c"])
        expect(orderUnits([unit("a", 60, { requires: ["b"] }), unit("b", 60, { requires: ["a"] })])).toHaveLength(2)
    })

    it("sem a duração do grupo, só o tamanho é guardado", () => {
        const units = mapOf([unit("a", 100), unit("b", 80)])
        expect(estimateOf(["a", "b"], units, { minutes: null, pace: "normal" })).toEqual({ minutes: null, size: "medium", covers: [{ id: "a", minutes: null }, { id: "b", minutes: null }] })
        expect(estimateOf(["a", "b"], units, { minutes: 180, pace: "normal" })).toMatchObject({ minutes: 180, covers: [{ minutes: 100 }, { minutes: 80 }] })
    })
})

describe("mexer nas sessões da proposta", () => {
    const sessions = [draft("s1", "a", "b"), draft("s2", "c"), draft("s3", "d")]
    const units = [unit("a"), unit("b"), unit("c", 60, { requires: ["a"] }), unit("d")]

    it("unir mantém a primeira e dividir cria só a segunda", () => {
        const merged = mergeSessions(sessions, "s1")
        expect(merged.map((row) => [row.id, row.covers])).toEqual([["s1", ["a", "b", "c"]], ["s3", ["d"]]])
        const split = splitSession(merged, "s1", 2, { id: "novo", title: "Nova" })
        expect(split.map((row) => [row.id, row.covers])).toEqual([["s1", ["a", "b"]], ["novo", ["c"]], ["s3", ["d"]]])
    })

    it("recusa unir a última e dividir nas pontas", () => {
        expect(() => mergeSessions(sessions, "s3")).toThrow("sessão seguinte")
        for (const at of [0, 2]) expect(() => splitSession(sessions, "s1", at, { id: "x", title: "X" })).toThrow("ponto entre")
    })

    it("recusa a ordem que quebra uma dependência e diz qual", () => {
        expect(() => moveSession(sessions, "s2", 0, units)).toThrow("“c” depende de “a”")
        expect(moveSession(sessions, "s3", 0, units).map((row) => row.id)).toEqual(["s3", "s1", "s2"])
    })
})

describe("mexer nas sessões do plano", () => {
    const LIVED = new Set(["a".repeat(24)])
    const block = (name: string, ...requires: string[]): PlanBlock => ({ id: P(name), section: "situation", title: name, text: "", entryId: null, ways: [], requires: requires.map(P) })
    const session = (minutes: number | null, ...covers: string[]) => ({ minutes, size: "medium" as const, covers: covers.map((id) => ({ id: P(id), minutes: minutes && minutes / covers.length })) })
    const base = (...more: PlanCommand[]) =>
        plan(
            add("cap", "chapter", null, { brief: [block("sit1"), block("sit2"), block("sit3")] }),
            add("fim", "chapter"),
            add("s1", "session", "cap", { summary: "Chegada", session: session(120, "sit1", "m1") }),
            add("s2", "session", "cap", { summary: "Cripta", session: session(100, "sit2", "m2") }),
            add("s3", "session", "cap", { session: session(null, "sit3") }),
            add("m1", "milestone", "s1"),
            add("m2", "milestone", "s2"),
            ...more,
        )

    it("unir leva o que estava na segunda e aponta para a primeira tudo o que a citava", () => {
        const choice = { conditions: [], choices: [{ id: P("op"), text: "Descer", entryIds: [], targetId: P("s2") }], consequences: [] }
        const before = base(connect("s2", "s3", "seguir"), update("fim", { requires: [all("s2")] }), add("porta", "milestone", "s3", { milestone: choice }))
        const after = run(before, mergeCommands(before, P("s1"), LIVED))
        expect(childrenOf(after, "cap")).toEqual(["s1", "s3"])
        expect(childrenOf(after, "s1")).toEqual(["m1", "m2"])
        expect(node(after, "s1").summary).toBe("Chegada\n\nCripta")
        expect(node(after, "s1").session).toMatchObject({ minutes: 220, size: "medium", covers: ["sit1", "m1", "sit2", "m2"].map((id) => ({ id: P(id) })) })
        expect(node(after, "fim").requires).toEqual([all("s1")])
        expect(node(after, "porta").milestone!.choices[0]!.targetId).toBe(P("s1"))
        expect(after.paths).toMatchObject([{ from: P("s1"), to: P("s3"), label: "seguir" }])
    })

    it("o que dependia da primeira por dentro da segunda não passa a esperar por si", () => {
        const before = base(connect("s1", "s2"), connect("m2", "s1", "voltar"), update("s2", { requires: [all("m1")] }), update("m2", { requires: [all("s1"), any("s1", "fim")] }))
        const after = run(before, mergeCommands(before, P("s1"), LIVED))
        expect(after.paths).toEqual([])
        expect(node(after, "s1").requires).toEqual([])
        expect(node(after, "m2").requires).toEqual([])
    })

    it("unir guarda todas as dependências; se não couberem, recusa em vez de descartar", () => {
        const names = Array.from({ length: 24 }, (_, i) => `d${i}`)
        const before = (first: PlanNode["requires"], second: PlanNode["requires"]) => base(...names.map((name) => add(name, "milestone", "fim")), update("s1", { requires: first }), update("s2", { requires: second }))
        const merged = (content: PlanContent) => node(run(content, mergeCommands(content, P("s1"), LIVED)), "s1").requires
        // Doze grupos "todos" dizem o mesmo que um só; o "qualquer um" continua à parte.
        const must = names.slice(0, 12).map((name) => all(name))
        expect(merged(before(must.slice(0, 6), [...must.slice(6), any("d20", "d21")]))).toEqual([all(...names.slice(0, 12)), any("d20", "d21")])
        // Doze escolhas diferentes não cabem em dez grupos.
        const choices = Array.from({ length: 12 }, (_, i) => any(names[i * 2]!, names[i * 2 + 1]!))
        const full = before(choices.slice(0, 6), choices.slice(6))
        expect(() => mergeCommands(full, P("s1"), LIVED)).toThrow("grupos de dependências")
        const long = base(update("s1", { summary: "a".repeat(3000) }), update("s2", { summary: "b".repeat(3000) }))
        expect(() => mergeCommands(long, P("s1"), LIVED)).toThrow("resumos")
    })

    it("dividir leva marcos e saídas para a nova e soma os tempos de cada parte", () => {
        const before = base(connect("s1", "s3"))
        expect(sessionUnits(before, P("s1")).map((row) => row.title)).toEqual(["sit1", "m1"])
        const after = run(before, splitCommands(before, P("s1"), 1, { id: P("nova"), title: "nova" }, LIVED))
        expect(childrenOf(after, "cap")).toEqual(["s1", "nova", "s2", "s3"])
        expect(childrenOf(after, "nova")).toEqual(["m1"])
        expect(node(after, "s1").session).toEqual({ minutes: 60, size: "short", covers: [{ id: P("sit1"), minutes: 60 }] })
        expect(node(after, "nova").session).toMatchObject({ minutes: 60, covers: [{ id: P("m1") }] })
        expect(after.paths).toMatchObject([{ from: P("nova"), to: P("s3") }])
    })

    it("o que o mestre criou à mão conta como parte da sessão, junto do vizinho anterior", () => {
        const content = base(add("cena", "scene", "s1"))
        expect(sessionUnits(content, P("s1"))).toMatchObject([{ title: "sit1", child: false }, { title: "m1", child: true }, { title: "cena", minutes: null, child: true }])
    })

    it("reordena com a vizinha e recusa quebrar uma dependência", () => {
        const before = base(update("s3", { requires: [all("m2")] }))
        expect(childrenOf(run(before, moveCommands(before, P("s2"), -1, LIVED)), "cap")).toEqual(["s2", "s1", "s3"])
        expect(() => moveCommands(before, P("s3"), -1, LIVED)).toThrow(/s3|m2/)
        // A dependência entre situações vale igual, e a que saiu do capítulo não prende ninguém.
        const chained = base(update("cap", { brief: [block("sit1"), block("sit2", "sit1"), block("sit3", "saiu")] }))
        expect(() => moveCommands(chained, P("s2"), -1, LIVED)).toThrow("“sit2” depende de “sit1”")
        expect(() => moveCommands(chained, P("s1"), 1, LIVED)).toThrow("“sit2” depende de “sit1”")
        expect(moveCommands(chained, P("s3"), -1, LIVED)).toHaveLength(1)
        expect(() => moveCommands(before, P("s1"), -1, LIVED)).toThrow("primeira sessão")
    })

    it("mover pela linha do tempo também não põe uma situação antes daquilo de que ela depende", () => {
        const before = base(add("antes", "chapter", null, {}, 0), update("cap", { brief: [block("sit1"), block("sit2", "sit1"), block("sit3")] }))
        const refused = "“sit2” depende de “sit1”"
        expect(() => applyEdit(before, [move("s2", "cap", 0)])).toThrow(refused)
        expect(() => applyEdit(before, [move("s1", "cap", 1)])).toThrow(refused)
        // Em outro capítulo a ordem conta do mesmo jeito.
        expect(() => applyEdit(before, [move("s2", "antes")])).toThrow(refused)
        expect(() => applyEdit(before, [move("s1", "fim")])).toThrow(refused)
        expect(childrenOf(applyEdit(before, [move("s2", "fim")]), "fim")).toEqual(["s2"])
        // Vale o resultado do lote, e uma ordem que já estava errada não trava o resto do plano.
        expect(childrenOf(applyEdit(before, [move("s2", "cap", 0), move("s1", "cap", 0)]), "cap")).toEqual(["s1", "s2", "s3"])
        const wrong = run(before, [move("s2", "cap", 0)])
        expect(childrenOf(applyEdit(wrong, [move("s3", "cap", 0)]), "cap")).toEqual(["s3", "s2", "s1"])
    })

    it("sessão que aconteceu ou está acontecendo não é unida, dividida nem reordenada", () => {
        const lived = base(update("m1", { entryId: "a".repeat(24) }))
        const now = base({ type: "set-current", id: P("m2") })
        expect(isLived(lived, P("s1"), LIVED)).toBe(true)
        // Desmarcada no diário, a entrada continua ligada e a sessão volta a poder mudar.
        expect(isLived(lived, P("s1"), new Set())).toBe(false)
        expect(() => mergeCommands(lived, P("s1"), new Set())).not.toThrow()
        expect(() => mergeCommands(lived, P("s1"), LIVED)).toThrow("já aconteceu")
        expect(() => splitCommands(lived, P("s1"), 1, { id: P("x"), title: "x" }, LIVED)).toThrow("já aconteceu")
        expect(() => mergeCommands(now, P("s1"), LIVED)).toThrow("está acontecendo")
        expect(() => moveCommands(now, P("s3"), -1, LIVED)).toThrow("está acontecendo")
    })
})
