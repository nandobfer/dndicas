import { describe, expect, it } from "vitest"
import { summaryOf, summaryText } from "@/features/campaigns/divergence/decisions"
import { situationsOf } from "@/features/campaigns/divergence/pieces"
import type { PlanRequirement } from "@/features/campaigns/plan/schema"
import type { MatchReading, Night } from "@/features/campaigns/divergence/types"
import { applyPlan } from "@/features/campaigns/plan/commands"
import { add, all, any, connect, P, plan, remove } from "../plan/build"
import { change, clue, detect, input, kinds, night, one, touched } from "./build"

const NPC = "a".repeat(24)
const done = { status: "prepared" as const }
/** Dois capítulos: a cripta (s1, s2) e o porto (s3). */
const base = plan(
    add("cripta", "chapter"),
    add("s1", "session", "cripta", done),
    add("porta", "scene", "s1", done),
    add("altar", "scene", "s1", done),
    add("s2", "session", "cripta", done),
    add("espiao", "scene", "s2", done),
    add("carta", "event", "espiao"),
    add("porto", "chapter"),
    add("s3", "session", "porto"),
    add("barco", "scene", "s3"),
)

describe("antecipação", () => {
    it("aponta o que foi vivido antes da sessão prevista e quem ainda conta com isso", () => {
        const value = input(base, [night(base, "n1", "s1", [["happened", "porta"], ["happened", "espiao"]])])
        expect(kinds(value)).toEqual(["anticipation espiao"])
        expect(touched(value, "anticipation")).toEqual(["s2:review"])
        expect(one(value, "anticipation").confidence).toBe("sure")
    })
    it("não há antecipação no que era mesmo daquela sessão nem no que veio depois", () => {
        expect(kinds(input(base, [night(base, "n1", "s1", [["happened", "porta"]]), night(base, "n2", "s2", [["happened", "altar"], ["happened", "espiao"]])]))).toEqual([])
    })
    it("vale o plano usado naquela noite, e não o que o mestre arrumou depois", () => {
        const after = plan(add("cripta", "chapter"), add("s1", "session", "cripta"), add("espiao", "scene", "s1"), add("s2", "session", "cripta"))
        const played = night(base, "n1", "s1", [["happened", "espiao"]])
        expect(kinds(input(after, [played]))).toEqual(["anticipation espiao"])
        expect(kinds(input(after, [{ ...played, plan: null, approximate: true }]))).toEqual([])
    })
    it("uma pista encontrada cedo é antecipação, com a confiança de quem a ligou", () => {
        const reading: MatchReading = { factId: "n1/acharam o selo", unitId: P("selo"), way: "is", confidence: "likely", why: "O selo é a pista." }
        const value = input(base, [night(base, "n1", "s1", [["improvised", "acharam o selo"]])], { pieces: [clue("selo", "espiao")], readings: { matches: [reading], effects: [] } })
        const found = one(value, "anticipation")
        expect(found).toMatchObject({ title: "selo", confidence: "likely", by: "ai", relevance: "medium" })
        expect(found.uncertainties[0]).toContain("Confira")
        // A IA não marca nada como vivido.
        expect(detect(value).states[P("selo")]).toBe("ahead")
    })
})

describe("o que saiu do plano depois da sessão", () => {
    const told = night(base, "n1", "s1", [["improvised", "negociação"], ["skipped", "altar"], ["postponed", "porta"]])
    const chose = (unit: string) => ({ verdicts: [], matches: [{ factId: "n1/negociação", unitId: P(unit), way: "replaces" as const, cleared: false, stamp: "1", revision: 1 }] })
    it("a substituição confirmada continua sendo do item que a noite tinha, sem alcançar o que já não depende dele", () => {
        const before = input(base, [told], { decisions: chose("espiao") })
        expect(kinds(before, "substitution")).toEqual(["substitution espiao"])
        expect(touched(before, "substitution")).not.toEqual([])
        const after = { ...before, current: applyPlan(base, [remove("espiao")]) }
        expect(one(after, "substitution")).toMatchObject({ key: one(before, "substitution").key, title: "espiao", by: "master", confidence: "sure", impact: "none", affected: [] })
        expect(kinds(after, "branch")).toEqual([])
        expect(detect(after).matches[0]).toMatchObject({ unitId: P("espiao"), by: "master" })
    })
    it("vale também para uma pista ou um encontro que o roteiro tinha, e para o que a noite só teve antes de trocar de versão", () => {
        const cut = { ...input(base, [told], { decisions: chose("selo") }), former: [clue("selo", "espiao")] }
        expect(kinds(cut, "substitution")).toEqual(["substitution selo"])
        const now = applyPlan(base, [remove("espiao")])
        const swapped = { ...told, plan: now, earlier: [{ until: 5, plan: base, approximate: false }] }
        expect(kinds(input(now, [swapped], { decisions: chose("espiao") }), "substitution")).toEqual(["substitution espiao"])
    })
    it("um destino que a noite nunca teve não vale: fica o que a revisão disse", () => {
        expect(kinds(input(base, [told], { decisions: chose("inexistente") }), "branch")).toEqual(["branch negociação"])
    })
    it("a cena pulada com a sessão dela não se repete, mesmo que só a primeira versão da noite as tivesse", () => {
        const first = applyPlan(base, [add("c3", "chapter"), add("extra", "session", "c3"), add("beco", "scene", "extra")])
        const skipped = night(first, "n1", "s1", [["skipped", "extra"], ["skipped", "beco"]], { plan: base, earlier: [{ until: 5, plan: first, approximate: false }] })
        expect(kinds(input(base, [skipped]), "omission")).toEqual(["omission extra"])
    })
    it("o que foi pulado ou adiado naquela noite também não some", () => {
        const now = input(applyPlan(base, [remove("altar"), remove("porta")]), [told])
        expect(kinds(now).filter((row) => !row.startsWith("branch"))).toEqual(["omission altar", "postponement porta"])
        expect(one(now, "omission")).toMatchObject({ effect: "Depois disso, saiu do plano.", impact: "none" })
    })
})

describe("adiamento e omissão", () => {
    it("adiada segue valendo; pulada deixa de apoiar o que vinha depois", () => {
        const value = input(base, [night(base, "n1", "s1", [["postponed", "porta"], ["skipped", "altar"]])])
        expect(kinds(value)).toEqual(["omission altar", "postponement porta"])
        expect(detect(value).states).toMatchObject({ [P("porta")]: "postponed", [P("altar")]: "skipped", [P("barco")]: "ahead" })
    })
    it("sem registro nunca vira omissão, nem com a sessão encerrada", () => {
        const value = input(base, [night(base, "n1", "s1", [["unknown", "porta"]], { finished: true })])
        expect(kinds(value)).toEqual([])
        expect(detect(value).states).toMatchObject({ [P("porta")]: "unknown", [P("altar")]: "unknown", [P("espiao")]: "ahead" })
    })
    it("a adiada que aconteceu depois deixa de ser divergência", () => {
        expect(kinds(input(base, [night(base, "n1", "s1", [["postponed", "porta"]]), night(base, "n2", "s2", [["happened", "porta"]])]))).toEqual([])
    })
    it("a sessão adiada fala por tudo o que está dentro dela", () => {
        expect(kinds(input(base, [night(base, "n1", "s2", [["postponed", "s2"], ["postponed", "espiao"]])]))).toEqual(["postponement s2"])
    })
})

describe("substituição", () => {
    const fork = plan(
        add("cap", "chapter"),
        add("escolha", "milestone", "cap"),
        add("norte", "session", "cap", done),
        add("neve", "scene", "norte", done),
        add("sul", "session", "cap", done),
        add("fim", "session", "cap", { requires: [all("escolha")] }),
        connect("escolha", "norte", "Ir ao norte"),
        connect("escolha", "sul", "Ir ao sul"),
        connect("norte", "fim"),
        connect("sul", "fim"),
    )
    it("a alternativa vivida deixa a outra para trás, sem fechar o reencontro", () => {
        const value = input(fork, [night(fork, "n1", "sul", [["happened", "escolha"], ["happened", "sul"]])])
        expect(kinds(value)).toEqual(["substitution norte"])
        expect(touched(value, "substitution")).toEqual(["norte:review", "neve:review:indireto"].map((row) => row.replace(":indireto", "")))
        expect(one(value, "substitution").otherId).toBe(P("sul"))
    })
    it("o que só dependia do caminho fechado fica inválido, com a noite que o fechou", () => {
        const more = { ...fork, nodes: fork.nodes.map((row) => (row.id === P("fim") ? { ...row, requires: [all("neve")] } : row)) }
        const value = input(more, [night(more, "n1", "sul", [["happened", "sul"]])])
        expect(kinds(value)).toEqual(["invalidation fim", "substitution norte"])
        expect(one(value, "invalidation").nightId).toBe("n1")
    })
    it("um improviso que o mestre pôs no lugar do item não invalida quem o exigia", () => {
        const needs = plan(add("cap", "chapter"), add("s1", "session", "cap"), add("duelo", "scene", "s1", done), add("s2", "session", "cap", { ...done, requires: [all("duelo")] }))
        const value = input(needs, [night(needs, "n1", "s1", [["improvised", "acordo de paz"]])], { decisions: { matches: [{ factId: "n1/acordo de paz", unitId: P("duelo"), way: "replaces", cleared: false, stamp: "1", revision: 1 }], verdicts: [] } })
        expect(kinds(value)).toEqual(["substitution duelo"])
        expect(one(value, "substitution").by).toBe("master")
        expect(touched(value, "substitution")).toContain("s2:review")
    })
})

describe("invalidação", () => {
    const needs = (group: PlanRequirement) => plan(add("cap", "chapter"), add("s1", "session", "cap"), add("a", "scene", "s1"), add("b", "scene", "s1"), add("s2", "session", "cap", { ...done, requires: [group] }), add("s3", "session", "cap", { requires: [all("s2")] }))
    it("“todas” perde com uma só; “qualquer uma”, apenas quando nenhuma resta", () => {
        const [strict, loose] = [needs(all("a", "b")), needs(any("a", "b"))]
        expect(kinds(input(strict, [night(strict, "n", "s1", [["skipped", "a"]])]), "invalidation")).toEqual(["invalidation s2"])
        expect(kinds(input(loose, [night(loose, "n", "s1", [["skipped", "a"]])]), "invalidation")).toEqual([])
        expect(kinds(input(loose, [night(loose, "n", "s1", [["skipped", "a"], ["skipped", "b"]])]), "invalidation")).toEqual(["invalidation s2"])
        expect(kinds(input(strict, [night(strict, "n", "s1", [["postponed", "a"], ["unknown", "b"]])]), "invalidation")).toEqual([])
    })
    it("mostra a cadeia até quem depende do item que não acontece mais", () => {
        const content = needs(all("a"))
        const value = input(content, [night(content, "n", "s1", [["skipped", "a"]])])
        expect(touched(value, "omission")).toEqual(["s2:review", "s3:context:indireto"])
        expect(one(value, "omission").affected[1]!.chain.map((step) => `${step.how} ${step.title}`.trim())).toEqual(["a", "depende de s2", "depende de s3"])
    })
    it("um ciclo de exigências termina e não aponta para a própria causa", () => {
        const loop = plan(add("cap", "chapter"), add("s1", "session", "cap"), add("a", "scene", "s1"), add("b", "event", "cap"), add("c", "event", "cap"))
        const cyclic = { ...loop, nodes: loop.nodes.map((row) => ({ ...row, requires: row.id === P("b") ? [all("a", "c")] : row.id === P("c") ? [all("b")] : row.id === P("a") ? [all("c")] : [] })) }
        const value = input(cyclic, [night(cyclic, "n", "s1", [["postponed", "a"]])])
        expect(touched(value, "postponement")).toEqual(["b:context", "c:context:indireto"])
    })
    it("a contradição que a IA vê é só provável, e some quando o item já foi jogado", () => {
        const effect = { factId: "n1/aliança", unitId: P("espiao"), contradicts: true, confidence: "possible" as const, why: "Ele agora é aliado do grupo." }
        const value = input(base, [night(base, "n1", "s1", [["improvised", "aliança"]])], { readings: { matches: [], effects: [effect] } })
        expect(one(value, "invalidation")).toMatchObject({ confidence: "possible", by: "ai", title: "espiao" })
        const later = night(base, "n2", "s2", [["happened", "espiao"]])
        expect(kinds({ ...value, nights: [...value.nights, later] }, "invalidation")).toEqual([])
    })
})

describe("ramificação e convergência", () => {
    const road = plan(add("cap", "chapter"), add("s1", "session", "cap"), add("mapa", "scene", "s1"), add("trilha", "scene", "s1"), add("templo", "milestone", "s1", { requires: [all("trilha")] }), add("s2", "session", "cap", { ...done, requires: [all("templo")] }))
    it("outro trajeto até o mesmo marco converge e não invalida nada", () => {
        const value = input(road, [night(road, "n1", "s1", [["happened", "mapa"], ["improvised", "barco roubado"], ["improvised", "gruta"], ["skipped", "trilha"], ["happened", "templo"]])])
        expect(kinds(value)).toEqual(["branch barco roubado", "convergence templo", "omission trilha"])
        expect(one(value, "branch")).toMatchObject({ unitId: P("mapa"), otherId: P("templo"), factIds: ["n1/barco roubado", "n1/gruta"], impact: "none" })
        expect(one(value, "convergence").relevance).toBe("high")
    })
    it("seguir o plano não é convergência", () => {
        expect(kinds(input(road, [night(road, "n1", "s1", [["happened", "mapa"], ["happened", "trilha"], ["happened", "templo"]])]))).toEqual([])
    })
    it("a volta pode ser em outra noite", () => {
        const value = input(road, [night(road, "n1", "s1", [["improvised", "gruta"]]), night(road, "n2", "s1", [["happened", "trilha"], ["happened", "templo"]])])
        expect(one(value, "branch").otherId).toBe(P("trilha"))
        expect(kinds(value, "convergence")).toEqual(["convergence templo"])
    })
    it("marco alcançado sem registro do que exigia fica com a dúvida à mostra", () => {
        const value = input(road, [night(road, "n1", "s1", [["unknown", "trilha"], ["happened", "templo"]])])
        expect(one(value, "convergence").uncertainties[0]).toContain("sem registro")
        expect(kinds(value, "omission")).toEqual([])
    })
})

/** O mesmo fato, com o horário em que aconteceu. */
const timed = (row: Night, times: Record<string, number>): Night => ({ ...row, outcomes: row.outcomes.map((fact) => ({ ...fact, source: { ...fact.source, at: times[fact.title] ?? null } })) })

describe("o plano que valia quando aconteceu", () => {
    const nodes = [add("cap", "chapter"), add("s1", "session", "cap"), add("mapa", "scene", "s1"), add("trilha", "scene", "s1"), add("templo", "milestone", "s1")] as const
    const free = plan(...nodes)
    const strict = { ...free, nodes: free.nodes.map((row) => (row.id === P("templo") ? { ...row, requires: [all("trilha")] } : row)) }

    it("a cena em que a história voltou ao plano pode sair dele depois", () => {
        const played = night(free, "n1", "s1", [["happened", "mapa"], ["improvised", "gruta"], ["happened", "trilha"]])
        const branch = one(input({ ...free, nodes: free.nodes.filter((row) => row.id !== P("trilha")) }, [played]), "branch")
        expect(branch).toMatchObject({ otherId: P("trilha"), effect: "Depois disso, a história voltou a “trilha”." })
    })
    it("uma exigência posta depois não vira convergência na sessão que já passou", () => {
        const played = night(free, "n1", "s1", [["happened", "mapa"], ["happened", "templo"]])
        expect(kinds(input(strict, [played]))).toEqual([])
        expect(kinds(input(free, [{ ...played, plan: strict }]))).toEqual(["convergence templo"])
    })
    it("trocar de roteiro durante a sessão separa o que aconteceu antes e depois", () => {
        const at = (time: number) => input(strict, [timed({ ...night(strict, "n1", "s1", [["happened", "templo"]]), earlier: [{ until: 100, plan: free, approximate: false }] }, { templo: time })])
        expect(kinds(at(50))).toEqual([])
        expect(kinds(at(150))).toEqual(["convergence templo"])
        const untimed = input(strict, [{ ...night(strict, "n1", "s1", [["happened", "templo"]]), earlier: [{ until: 100, plan: free, approximate: false }] }])
        expect(one(untimed, "convergence").uncertainties).toContain("O roteiro mudou durante a sessão, e este fato não tem horário: a comparação usa a versão do fim dela.")
    })
    it("a escolha é a que o plano oferecia então, e só fecha o que o de hoje ainda põe em jogo", () => {
        const roads = plan(add("cap", "chapter"), add("escolha", "milestone", "cap"), add("norte", "session", "cap", done), add("sul", "session", "cap", done), connect("escolha", "norte", "Norte"), connect("escolha", "sul", "Sul"))
        const before = { ...roads, paths: [] }
        const played = [["happened", "sul"]] as [["happened", string]]
        expect(kinds(input(roads, [night(before, "n1", "sul", played)]))).toEqual([])
        expect(one(input(roads, [night(roads, "n1", "sul", played)]), "substitution").impact).toBe("review")
        expect(one(input(before, [night(roads, "n1", "sul", played)]), "substitution")).toMatchObject({ title: "norte", impact: "none" })
    })
    it("o que o marco exigia e só aconteceu depois não apaga a convergência", () => {
        const first = night(strict, "n1", "s1", [["happened", "templo"]])
        expect(kinds(input(strict, [first, night(strict, "n2", "s1", [["happened", "trilha"]])]))).toEqual(["convergence templo"])
        const same = night(strict, "n1", "s1", [["happened", "templo"], ["happened", "trilha"]])
        expect(kinds(input(strict, [timed(same, { templo: 10, trilha: 20 })]))).toEqual(["convergence templo"])
        expect(kinds(input(strict, [timed(same, { templo: 20, trilha: 10 })]))).toEqual([])
        expect(kinds(input(strict, [timed(same, { templo: 20 })]))).toEqual([])
    })
})

describe("mudança do mundo e de relação", () => {
    const cites = plan(add("cap", "chapter"), add("s1", "session", "cap"), add("s2", "session", "cap"), add("emboscada", "scene", "s2", { ...done, involved: [NPC] }), add("s3", "session", "cap", { requires: [all("emboscada")] }))
    it("chega a quem cita a ficha e, sem a IA, a quem depende expressamente dele", () => {
        const value = input(cites, [night(cites, "n1", "s1", [], { changes: [change("n1", NPC, "Inimiga", "Aliada")] })])
        expect(kinds(value)).toEqual(["world Brakka"])
        expect(touched(value, "world")).toEqual(["emboscada:review", "s3:context:indireto"])
        expect(one(value, "world").affected[1]!.chain.map((step) => `${step.how} ${step.title}`.trim())).toEqual(["Brakka", "cita emboscada", "depende de s3"])
    })
    it("a relação é um tipo à parte, e a mudança que mudou de novo não pesa mais", () => {
        const value = input(cites, [night(cites, "n1", "s1", [], { changes: [change("n1", NPC, "Inimiga", "Aliada", { kind: "relation" })] }), night(cites, "n2", "s1", [], { changes: [change("n2", NPC, "Aliada", "Morta", { kind: "relation" })] })])
        expect(detect(value).divergences.map((row) => [row.kind, row.nightId, row.impact])).toEqual([["relation", "n2", "review"], ["relation", "n1", "none"]])
    })
    it("o efeito que a IA vê num fato previsto aparece mesmo sem outra divergência", () => {
        const value = input(cites, [night(cites, "n1", "s1", [["happened", "s1"]])], { readings: { matches: [], effects: [{ factId: "n1/s1", unitId: P("emboscada"), contradicts: false, confidence: "likely", why: "Os guardas foram avisados." }] } })
        expect(one(value, "world")).toMatchObject({ by: "ai", confidence: "likely", impact: "review" })
        expect(one(value, "world").affected[0]!.why?.text).toBe("Os guardas foram avisados.")
    })
})

describe("decisões do mestre", () => {
    const played = night(base, "n1", "s1", [["happened", "espiao"]])
    const key = `anticipation:${P("espiao")}`
    it("descartar tira da conta e reconhecer tira só o impacto; as duas continuam no histórico", () => {
        const decided = (verdict: "dismissed" | "accepted") => detect(input(base, [played], { decisions: { matches: [], verdicts: [{ key, verdict, stamp: "1", revision: 3 }] } })).divergences
        expect(decided("dismissed")).toMatchObject([{ verdict: "dismissed", impact: "none", revision: 3, changed: false }])
        expect(summaryOf(decided("dismissed"))).toEqual({ turns: 0, review: 0 })
        expect(summaryOf(decided("accepted"))).toEqual({ turns: 1, review: 0 })
        expect(summaryText(summaryOf(detect(input(base, [played])).divergences))).toBe("1 mudança de rumo · 1 preparação pode precisar de revisão")
    })
    it("a decisão fica quando o fato muda, com o aviso", () => {
        const edited = { ...played, outcomes: played.outcomes.map((row) => ({ ...row, stamp: "2" })) }
        expect(detect(input(base, [edited], { decisions: { matches: [], verdicts: [{ key, verdict: "accepted", stamp: "1", revision: 1 }] } })).divergences[0]).toMatchObject({ verdict: "accepted", changed: true })
    })
    it("corrigir para outro item, ou para nenhum, vale mais que a revisão", () => {
        const match = (unitId: string | null) => input(base, [played], { decisions: { matches: [{ factId: "n1/espiao", unitId, way: "is", cleared: false, stamp: "1", revision: 1 }], verdicts: [] } })
        expect(kinds(match(P("porta")))).toEqual([])
        expect(detect(match(P("porta"))).states).toMatchObject({ [P("porta")]: "lived", [P("espiao")]: "ahead" })
        expect(kinds(match(null))).toEqual(["branch espiao"])
    })
    it("a correção para um item que saiu do plano volta ao que a revisão disse", () => {
        const less = plan(...[], add("cripta", "chapter"), add("s1", "session", "cripta"), add("porta", "scene", "s1"), add("espiao", "scene", "s1"), remove("porta"))
        const value = input(less, [night(less, "n1", "s1", [["happened", "espiao"]])], { decisions: { matches: [{ factId: "n1/espiao", unitId: P("porta"), way: "is", cleared: false, stamp: "1", revision: 1 }], verdicts: [] } })
        expect(detect(value).matches[0]).toMatchObject({ unitId: P("espiao"), by: "review" })
    })
})

it("não toca no plano nem nos fatos", () => {
    const value = input(base, [night(base, "n1", "s1", [["skipped", "porta"], ["happened", "espiao"], ["improvised", "fuga"]])])
    const before = JSON.stringify(value.current)
    detect(value)
    expect(JSON.stringify(value.current)).toBe(before)
})

it("as situações do capítulo entram na comparação com o que exigem", () => {
    const block = (name: string, requires: string[] = []) => ({ id: P(name), section: "situation" as const, title: name, text: "", entryId: null, ways: [], requires: requires.map(P) })
    const content = plan(add("cap", "chapter", null, { brief: [block("cerco"), block("resgate", ["cerco"])] }), add("s1", "session", "cap"), add("s2", "session", "cap", { ...done, session: { minutes: null, size: null, covers: [{ id: P("cerco"), minutes: null }] } }))
    const value = input(content, [night(content, "n1", "s1", [["improvised", "invadiram cedo"]])], { pieces: situationsOf(content), readings: { matches: [{ factId: "n1/invadiram cedo", unitId: P("cerco"), way: "is", confidence: "likely", why: "" }], effects: [] } })
    expect(kinds(value)).toEqual(["anticipation cerco"])
    expect(touched(value, "anticipation").sort()).toEqual(["resgate:review", "s2:review"])
})

it("um plano de 600 itens com 40 noites é lido sem demora", () => {
    const sessions = Array.from({ length: 60 }, (_, i) => `g${i}`)
    const big = plan(...sessions.flatMap((name, i) => [...(i % 10 ? [] : [add(`c${i / 10}`, "chapter")]), add(name, "session", `c${Math.floor(i / 10)}`, i ? { requires: [all(`g${i - 1}`)] } : {}), ...Array.from({ length: 8 }, (_, j) => add(`${name}-${j}`, "scene", name, { involved: [NPC] }))]))
    const nights = sessions.slice(0, 40).map((name, i) => night(big, `n${i}`, name, [["happened", name], ["skipped", `${name}-1`], ["improvised", `fuga ${i}`]], { changes: [change(`n${i}`, NPC, String(i), String(i + 1))] }))
    const start = performance.now()
    expect(detect(input(big, nights)).divergences.length).toBeGreaterThan(100)
    expect(performance.now() - start).toBeLessThan(15_000)
})
