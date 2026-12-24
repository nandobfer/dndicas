import { describe, expect, it } from "vitest"
import { anchorOf, chainOf, compareTimelines, countMarks, filterDivergences, improvisedId, linkKey, NO_FILTER, originalCopyId, type CompareLayer, type CompareSource } from "@/features/campaigns/divergence/compare"
import { playbackFrames } from "@/features/campaigns/divergence/playback"
import type { DivergenceInput, DivergenceResult } from "@/features/campaigns/divergence/types"
import { applyPlan } from "@/features/campaigns/plan/commands"
import { planLayout } from "@/features/campaigns/plan/layout"
import { campaignLine } from "@/features/campaigns/plan/line"
import { planTree } from "@/features/campaigns/plan/tree"
import { add, all, childrenOf, connect, move, P, plan, remove, update } from "../plan/build"
import { change, clue, detect, input, night } from "./build"

const ALL = new Set<CompareLayer>(["original", "lived", "current"])
const base = plan(add("c1", "chapter"), add("s1", "session", "c1"), add("porto", "scene", "s1"), add("farol", "scene", "s1"), add("s2", "session", "c1"), add("cofre", "milestone", "s2"), add("c2", "chapter"), add("torre", "session", "c2", { status: "prepared", requires: [all("farol")] }))
const read = (value: DivergenceInput): CompareSource & Pick<DivergenceResult, "livedIn"> => ({ ...detect(value), pieces: value.pieces.map(({ id, kind, title, nodeId }) => ({ id, kind, title, nodeId })), nights: value.nights.map((row) => ({ ...row })) })
const fact = (id: string) => improvisedId(id)

describe("As três versões num roteiro só", () => {
    it("põe o improviso ao lado do caminho previsto, ligado ao que veio antes e a onde a história voltou", () => {
        const source = read(input(base, [night(base, "n1", "s1", [["happened", "porto"], ["improvised", "fuga"], ["happened", "farol"]])]))
        const { content, ghosts, links, returns, trail } = compareTimelines(base, base, source, ALL)
        expect(childrenOf(content, "s1")).toEqual(["porto", "fuga", "farol"])
        expect(ghosts.get(fact("n1/fuga"))).toBe("improvised")
        expect(links.get(linkKey(P("porto"), fact("n1/fuga")))).toBe("lived")
        expect(links.get(linkKey(fact("n1/fuga"), P("farol")))).toBe("lived")
        expect(planLayout(content).lines.some((line) => line.from === P("porto") && line.to === P("farol"))).toBe(true)
        expect(returns).toEqual(new Set([P("farol")]))
        expect(trail.map((row) => row.step.title)).toEqual(["porto", "fuga", "farol"])
        expect(campaignLine(content).points.has(fact("n1/fuga"))).toBe(true)
    })
    it("devolve o que saiu do plano ao lugar onde estava, com o que havia dentro, e nada muda no plano", () => {
        const before = structuredClone(base)
        const current = applyPlan(base, [remove("s1")])
        const { content, ghosts, links } = compareTimelines(current, base, read(input(current, [], { original: base })), ALL)
        expect(childrenOf(content, "c1")).toEqual(["s1", "s2"])
        expect(childrenOf(content, "s1")).toEqual(["porto", "farol"])
        expect(ghosts.get(P("farol"))).toBe("original")
        expect(links.get(linkKey(P("s1"), P("s2")))).toBe("original")
        expect(base).toEqual(before)
        expect(compareTimelines(current, base, read(input(current, [])), new Set(["lived", "current"])).content).toEqual(current)
    })
    it("mostra a rota que o plano original tinha e o atual não", () => {
        const original = plan(...["a", "b", "c"].map((name) => add(name, "chapter")), connect("a", "c", "pelo mar"))
        const current = applyPlan(original, [{ type: "disconnect", id: P("a>c") }])
        const { content, links } = compareTimelines(current, original, read(input(current, [], { original })), ALL)
        expect(links.get(linkKey(P("a"), P("c")))).toBe("original")
        expect(planLayout(content).lines.map((line) => linkKey(line.from, line.to)).sort()).toEqual(["a>b", "a>c", "b>c"].map((pair) => linkKey(P(pair.split(">")[0]!), P(pair.split(">")[1]!))).sort())
    })
    describe("quando o plano mudou de ordem e de nome", () => {
        const before = plan(add("cap", "chapter"), add("A", "session", "cap"), add("B", "session", "cap"), add("cena", "scene", "A"))
        const now = applyPlan(before, [move("B", "cap", 0), update("A", { title: "A nova" })])
        const source = read(input(now, [], { original: before }))
        it("só com a camada original, a ordem, os nomes e a hierarquia são os do original", () => {
            const { content, ghosts } = compareTimelines(now, before, source, new Set(["original"]))
            expect(content.nodes).toEqual(before.nodes)
            expect(content.paths).toEqual(before.paths)
            expect(ghosts.size).toBe(0)
        })
        it("com as duas, o que mudou aparece como era e como é; o que não mudou é um item só", () => {
            const { content, ghosts, links } = compareTimelines(now, before, source, ALL)
            expect(childrenOf(content, "cap").sort()).toEqual(["A", "A nova", "B"].sort())
            expect(content.nodes.find((node) => node.id === P("A"))!.title).toBe("A nova")
            expect(ghosts).toEqual(new Map([[originalCopyId(P("A")), "original"]]))
            expect(childrenOf(content, "A")).toEqual(["cena"])
            expect(links.get(linkKey(originalCopyId(P("A")), P("B")))).toBe("original")
            expect(planLayout(content).boxes.size).toBe(content.nodes.length)
            expect(campaignLine(content).points.has(originalCopyId(P("A")))).toBe(true)
        })
        it("o item que foi para outro capítulo continua mostrando onde ficava", () => {
            const moved = applyPlan(before, [{ type: "add", id: P("outro"), kind: "chapter", parentId: null, index: null, changes: { title: "outro" } }, move("B", "outro")])
            const { content } = compareTimelines(moved, before, read(input(moved, [], { original: before })), ALL)
            expect(childrenOf(content, "cap")).toEqual(["A", "B"])
            expect(childrenOf(content, "outro")).toEqual(["B"])
        })
        it("mostra a ordem que valia antes de um item entrar no meio", () => {
            const grown = applyPlan(before, [add("meio", "session", "cap", {}, 1)])
            const { content, ghosts, links } = compareTimelines(grown, before, read(input(grown, [], { original: before })), ALL)
            expect(ghosts.size).toBe(0)
            expect(links).toEqual(new Map([[linkKey(P("A"), P("B")), "original"]]))
            expect(planLayout(content).lines.map((line) => linkKey(line.from, line.to)).sort()).toEqual([linkKey(P("A"), P("meio")), linkKey(P("meio"), P("B")), linkKey(P("A"), P("B"))].sort())
        })
    })
    describe("o que aconteceu e depois saiu do plano", () => {
        const LIVED = new Set<CompareLayer>(["lived", "current"])
        // A ponte entrou depois do plano original, foi vivida e saiu do roteiro.
        const used = applyPlan(base, [add("ponte", "scene", "s1", {}, 1)])
        const nights = [night(used, "n1", "s1", [["happened", "porto"], ["happened", "ponte"], ["happened", "farol"]])]
        it("continua no lugar onde foi, só para leitura", () => {
            const source = read(input(base, nights, { original: base }))
            const comparison = compareTimelines(base, base, source, LIVED)
            expect(childrenOf(comparison.content, "s1")).toEqual(["porto", "ponte", "farol"])
            expect(comparison.ghosts).toEqual(new Map([[P("ponte"), "removed"]]))
            expect(comparison.lived.has(P("ponte"))).toBe(true)
            expect(comparison.links.get(linkKey(P("ponte"), P("farol")))).toBe("lived")
            expect(comparison.trail.map((row) => row.step.title)).toEqual(["porto", "ponte", "farol"])
            expect(playbackFrames(source, comparison, source.divergences)[0]!.lived.has(P("ponte"))).toBe(true)
        })
        it("volta com a sessão e o capítulo que também saíram", () => {
            const emptied = applyPlan(base, [remove("c1"), remove("c2")])
            const source = read(input(emptied, [night(used, "n1", "s1", [["happened", "ponte"], ["improvised", "fuga"]])]))
            const { content } = compareTimelines(emptied, null, source, LIVED)
            expect(childrenOf(content, null)).toEqual(["c1"])
            expect(childrenOf(content, "c1")).toEqual(["s1"])
            expect(childrenOf(content, "s1")).toEqual(["ponte", "fuga"])
        })
        it("com o original ligado, quem estava nele aparece uma vez só", () => {
            const current = applyPlan(base, [remove("farol")])
            const { content, ghosts } = compareTimelines(current, base, read(input(current, [night(base, "n1", "s1", [["happened", "farol"]])], { original: base })), ALL)
            expect(childrenOf(content, "s1")).toEqual(["porto", "farol"])
            expect(ghosts).toEqual(new Map([[P("farol"), "removed"]]))
        })
        it("entra no plano original quando só ele e o vivido estão ligados", () => {
            const source = read(input(used, nights, { original: base }))
            const { content, ghosts } = compareTimelines(used, base, source, new Set(["original", "lived"]))
            expect(childrenOf(content, "s1")).toEqual(["porto", "ponte", "farol"])
            expect(ghosts.size).toBe(0)
        })
    })
    it("sem a camada atual, fica só o vivido, com os lugares onde aconteceu", () => {
        const source = read(input(base, [night(base, "n1", "s1", [["happened", "porto"], ["improvised", "fuga"]])]))
        const { content } = compareTimelines(base, base, source, new Set(["lived"]))
        expect(content.nodes.map((node) => node.title).sort()).toEqual(["c1", "fuga", "porto", "s1"])
        expect(childrenOf(content, "s1")).toEqual(["porto", "fuga"])
    })
    it("um improviso de partida sem sessão entra depois do último item vivido; sem capítulos, fica fora do roteiro", () => {
        const source = read(input(base, [night(base, "n1", "s1", [["happened", "farol"]]), night(base, "n2", null, [["improvised", "tempestade"]])]))
        expect(childrenOf(compareTimelines(base, null, source, ALL).content, "s1")).toEqual(["porto", "farol", "tempestade"])
        const empty = plan()
        expect(compareTimelines(empty, null, read(input(empty, [night(empty, "n1", null, [["improvised", "prólogo"]])])), ALL).content.nodes).toEqual([])
    })
    it("um plano no limite, com muitos improvisos, continua um roteiro válido", () => {
        const big = plan(add("m", "chapter"), ...Array.from({ length: 20 }, (_, s) => [add(`m${s}`, "session", "m"), ...Array.from({ length: 28 }, (_, i) => add(`m${s}-${i}`, "scene", `m${s}`))]).flat())
        const nights = Array.from({ length: 20 }, (_, s) => night(big, `noite${s}`, `m${s}`, [["happened", `m${s}-3`], ["improvised", `x${s}`], ["happened", `m${s}-9`]]))
        const { content, ghosts } = compareTimelines(big, big, read(input(big, nights)), ALL)
        expect(ghosts.size).toBe(20)
        expect(planLayout(content).boxes.size).toBe(content.nodes.length)
        expect(campaignLine(content).points.size).toBeGreaterThan(0)
    })
})

describe("Onde a divergência aparece e o que ela alcança", () => {
    const value = input(base, [night(base, "n1", "s1", [["happened", "porto"], ["skipped", "farol"], ["improvised", "fuga"]], { changes: [change("n1", "brakka", "inimiga", "aliada")] })], { pieces: [clue("mapa", "porto")] })
    const source = read(value)
    const comparison = compareTimelines(base, base, source, ALL)
    const of = (kind: string) => source.divergences.find((row) => row.kind === kind)!
    it("fica no item, no improviso ou na sessão em que aconteceu", () => {
        expect(anchorOf(of("omission"), comparison, source)).toBe(P("farol"))
        expect(anchorOf(of("branch"), comparison, source)).toBe(fact("n1/fuga"))
        expect(anchorOf(of("world"), comparison, source)).toBe(P("s1"))
        expect(anchorOf({ ...of("omission"), unitId: P("mapa") }, comparison, source)).toBe(P("porto"))
    })
    it("a cadeia vai da causa aos itens afetados", () => {
        expect(chainOf(of("omission"), comparison, source)).toEqual(new Set([P("farol"), P("torre")]))
    })
    it("filtra por tipo, impacto, capítulo e situação, e esconde as descartadas", () => {
        const kinds = (filter: object, options = {}) => filterDivergences(source, { ...NO_FILTER, ...filter }, comparison, options).map((row) => row.kind)
        expect(kinds({ kind: "branch" })).toEqual(["branch"])
        expect(kinds({ impact: "review" })).toContain("omission")
        expect(kinds({ chapter: P("c2") }).every((kind) => kind === "omission" || kind === "invalidation")).toBe(true)
        expect(kinds({ state: "skipped" })).toEqual(["omission"])
        expect(kinds({}, { entity: "brakka" })).toEqual(["world"])
        const dismissed = { ...source, divergences: source.divergences.map((row) => ({ ...row, verdict: "dismissed" as const })) }
        expect(filterDivergences(dismissed, NO_FILTER, comparison)).toEqual([])
        expect(filterDivergences(dismissed, NO_FILTER, comparison, { dismissed: true })).toHaveLength(source.divergences.length)
    })
    it("de longe, o capítulo conta as de dentro", () => {
        const marks = countMarks(new Map([[P("farol"), [of("omission")]], [P("s1"), [of("world")]]]), planTree(comparison.content))
        expect(marks.get(P("c1"))).toEqual({ own: [], inside: 2 })
        expect(marks.get(P("s1"))).toEqual({ own: [of("world")], inside: 2 })
    })
})

describe("Reprodução", () => {
    it("conta sessão por sessão: o improviso só aparece quando acontece", () => {
        const source = read(input(base, [night(base, "n1", "s1", [["happened", "porto"]]), night(base, "vazia", "s1", []), night(base, "n2", "s1", [["improvised", "fuga"], ["happened", "farol"]])]))
        const comparison = compareTimelines(base, base, source, ALL)
        const frames = playbackFrames(source, comparison, source.divergences)
        expect(frames.map((frame) => frame.nightId)).toEqual(["n1", "n2"])
        expect(frames[0]).toMatchObject({ nowId: P("porto"), hidden: new Set([fact("n2/fuga")]), divergences: [] })
        expect(frames[1]!.lived).toEqual(new Set([P("porto"), P("farol"), fact("n2/fuga")]))
        expect(frames[1]).toMatchObject({ nowId: P("farol"), hidden: new Set() })
        expect(frames[1]!.divergences.map((row) => row.kind)).toContain("branch")
    })
    describe("a cena criada depois do original, vivida e tirada do plano", () => {
        const grown = applyPlan(base, [add("c3", "chapter"), add("s3", "session", "c3"), add("ponte", "scene", "s3")])
        const source = read(input(base, [night(base, "n1", "s1", [["happened", "porto"]]), night(grown, "n2", "s3", [["happened", "ponte"]])], { original: base }))
        const frames = (layers: CompareLayer[], from = source, now = base) => playbackFrames(from, compareTimelines(now, base, from, new Set(layers)), from.divergences)
        it("só entra na sessão em que aconteceu, com a sessão e o capítulo dela", () => {
            const [first, second] = frames(["original", "lived", "current"])
            expect(first!.hidden).toEqual(new Set(["ponte", "s3", "c3"].map(P)))
            expect(second!.hidden).toEqual(new Set())
            expect(second!.fresh).toEqual(new Set([P("ponte")]))
        })
        it("o que o original também tem fica à vista desde o começo, a menos que ele esteja desligado", () => {
            const now = applyPlan(base, [remove("farol")])
            const later = read(input(now, [night(base, "n1", "s1", [["happened", "porto"]]), night(base, "n2", "s1", [["happened", "farol"]])], { original: base }))
            expect(frames(["original", "lived", "current"], later, now)[0]!.hidden).toEqual(new Set())
            expect(frames(["lived", "current"], later, now).map((frame) => [...frame.hidden])).toEqual([[P("farol")], []])
        })
        it("só com o vivido, cada item entra quando acontece", () => {
            expect(frames(["lived"]).map((frame) => [...frame.hidden].sort())).toEqual([["ponte", "s3", "c3"].map(P).sort(), []])
        })
    })
    it("a sessão contada pelas cenas dela também entra na noite em que foi vivida", () => {
        const source = read(input(base, [night(base, "n1", "s1", [["happened", "porto"]]), night(base, "n2", "s2", [["happened", "s2"], ["happened", "cofre"]])]))
        const comparison = compareTimelines(base, base, source, ALL)
        const frames = playbackFrames(source, comparison, source.divergences)
        expect(frames.map((frame) => frame.lived.has(P("s2")))).toEqual([false, true])
        expect(frames[1]!.lived).toEqual(comparison.lived)
        expect(frames.map((frame) => frame.nowId)).toEqual([P("porto"), P("cofre")])
    })
    describe("a cena que só a primeira versão da noite tinha", () => {
        const first = applyPlan(base, [add("c3", "chapter"), add("s3", "session", "c3"), add("ponte", "scene", "s3")])
        const chose = { verdicts: [], matches: [{ factId: "n1/travessia", unitId: P("ponte"), way: "is" as const, cleared: false, stamp: "1", revision: 1 }] }
        const told = (at: number | null) => {
            const row = night(base, "n1", "s1", [["happened", "porto"], ["improvised", "travessia"]], { earlier: [{ until: 5, plan: first, approximate: false }] })
            row.outcomes[1]!.source = { ...row.outcomes[1]!.source, at }
            return read(input(base, [row], { decisions: chose }))
        }
        it.each([["sem horário", null], ["depois da troca de versão", 9], ["antes dela", 1]])("volta com a sessão e o capítulo dessa versão: fato %s", (_, at) => {
            const source = told(at)
            expect(source.steps.find((step) => step.unitId === P("ponte"))!.gone.map((row) => row.title)).toEqual(["ponte", "s3", "c3"])
            const { content, ghosts } = compareTimelines(base, base, source, ALL)
            expect(childrenOf(content, "s3")).toEqual(["ponte"])
            expect(childrenOf(content, "c3")).toEqual(["s3"])
            expect(childrenOf(content, "s1")).toEqual(["porto", "farol"])
            expect(["ponte", "s3", "c3"].map((name) => ghosts.get(P(name)))).toEqual(["removed", "removed", "removed"])
        })
    })
    it("uma pista vivida que saiu do roteiro conta na cena onde estava, mesmo que a cena também saia", () => {
        const told = { ...input(base, [{ ...night(base, "n1", "s1", [["improvised", "acharam o mapa"]]) }]), former: [clue("mapa", "porto")], decisions: { verdicts: [], matches: [{ factId: "n1/acharam o mapa", unitId: P("mapa"), way: "is" as const, cleared: false, stamp: "1", revision: 1 }] } }
        expect(compareTimelines(base, base, read(told), ALL).trail.map((row) => row.nodeId)).toEqual([P("porto")])
        const current = applyPlan(base, [remove("porto")])
        const { trail, content } = compareTimelines(current, null, read({ ...told, current }), ALL)
        expect(trail.map((row) => row.nodeId)).toEqual([P("porto")])
        expect(childrenOf(content, "s1")).toContain("porto")
    })
})
