import { describe, expect, it } from "vitest"
import { detectDivergences } from "@/features/campaigns/divergence/detect"
import type { PlanChanges, PlanCommand } from "@/features/campaigns/plan/schema"
import type { PlanContent } from "@/features/campaigns/plan/types"
import { archiveEffects, changedRequires, copyCommands, cutLinks, joinLinks, restoreCommands } from "@/features/campaigns/reconcile/archive"
import { hideLinks, showLinks } from "@/features/campaigns/reconcile/links"
import { clashes, readFields, rollback, usable, writeNode, writeScript } from "@/features/campaigns/reconcile/patch"
import { relatedTo } from "@/features/campaigns/reconcile/related"
import { affectsOf, defaultPlaces, preparedSessions, targetsOf } from "@/features/campaigns/reconcile/scope"
import type { Board, Table } from "@/features/campaigns/reconcile/types"
import { applyPlan } from "@/features/campaigns/plan/commands"
import { emptyBlock, type PrepBlock } from "@/features/campaigns/session-prep/types"
import { change, input, night } from "../divergence/build"
import { add, all, connect, node, P, plan } from "../plan/build"

const BRAKKA = "b00000000000000000000001"
const prepared = { status: "prepared" as const }
type Brief = NonNullable<PlanChanges["brief"]>[number]
const part = (name: string, over: Partial<Brief> = {}): Brief => ({ id: P(name), section: "situation", title: name, text: "", entryId: null, ways: [], requires: [], ...over })
const script = (name: string, scene: string | null, over: Partial<PrepBlock> = {}): PrepBlock => ({ id: P(name), sessionId: P("S2"), sceneId: scene && P(scene), order: 0, content: { ...emptyBlock("development", name), text: "Texto." } as PrepBlock["content"], trace: [], alerts: [], edited: false, locked: false, removed: false, suggestion: null, revision: 1, ...over })
const table = (over: Partial<Table> = {}): Table => ({ done: new Set(), skipped: new Set(), postponed: new Set(), started: new Set(), found: new Set(), current: null, published: new Set(), fighting: new Set(), ...over })
const board = (content: PlanContent, over: Partial<Board> = {}): Board => ({ content, blocks: [], lived: new Set(), table: table(), locked: new Set(), machine: new Set(), protected: new Set(), ...over })
const holds = (value: Board) => Object.fromEntries([...targetsOf(value).values()].map((row) => [row.title, row.hold]))

const story = (...more: PlanCommand[]) =>
    plan(
        add("C1", "chapter", null, prepared),
        add("S1", "session", "C1", prepared),
        add("luta", "scene", "S1", prepared),
        add("S2", "session", "C1", prepared),
        add("vila", "scene", "S2", { ...prepared, involved: [BRAKKA] }),
        add("paz", "scene", "S2", { ...prepared, requires: [all("luta")] }),
        add("S3", "session", "C1", { involved: [BRAKKA] }),
        add("C2", "chapter", null, { ...prepared, brief: [part("cerco", { entryId: BRAKKA }), part("praga")] }),
        add("C3", "chapter", null, { involved: [BRAKKA] }),
        ...more,
    )

describe("o que pode mudar", () => {
    it("só o que está preparado; a sessão e o capítulo sugeridos ficam de fora", () => {
        expect(Object.keys(holds(board(story(), { blocks: [script("névoa", "vila"), script("tirado", "vila", { removed: true })] }))).sort()).toEqual(["C1", "C2", "S1", "S2", "cerco", "luta", "névoa", "paz", "praga", "vila"])
    })

    it("uma sessão com roteiro escrito conta como preparada, mesmo sem a marca", () => {
        const content = plan(add("C1", "chapter"), add("S2", "session", "C1"), add("vila", "scene", "S2"))
        expect([...preparedSessions({ content, blocks: [] })]).toEqual([])
        expect([...preparedSessions({ content, blocks: [script("névoa", "vila")] })]).toEqual([P("S2")])
    })

    it("o que foi jogado, está na mesa, começou, está travado ou protegido não muda", () => {
        const map = "c00000000000000000000001"
        const content = applyPlan(story(add("mapa", "scene", "S2", { ...prepared, sceneId: map })), [])
        const blocks = [script("névoa", "vila", { locked: true }), script("briga", "paz"), script("carta", "paz"), script("abertura", null)]
        expect(holds(board(content, { blocks, locked: new Set([P("cerco")]), protected: new Set([P("praga")]), table: table({ done: new Set([P("vila")]), found: new Set([P("carta")]), fighting: new Set([P("briga")]), published: new Set([map]), started: new Set([P("S2")]) }) }))).toMatchObject({
            vila: "played", névoa: "played", abertura: "played", S2: "played", carta: "played", briga: "fighting", mapa: "live", cerco: "locked", praga: "protected", paz: null,
        })
        expect(holds(board(content, { table: table({ current: P("paz"), skipped: new Set([P("vila")]) }) }))).toMatchObject({ paz: "live" })
        expect(holds(board(content, { table: table({ skipped: new Set([P("vila")]) }) }))).not.toHaveProperty("vila")
    })

    it("arquivar uma cena não leva junto algo que não pode mudar", () => {
        const at = (over: Partial<PrepBlock>) => targetsOf(board(story(), { blocks: [script("névoa", "vila", over)] })).get(P("vila"))!.archivable
        expect([at({}), at({ locked: true })]).toEqual([true, false])
    })

    it("o escopo sugerido é a próxima sessão preparada e o capítulo dela", () => {
        const value = board(story(), { table: table({ started: new Set([P("S1")]), done: new Set([P("luta")]) }) })
        expect(defaultPlaces(value, targetsOf(value), new Map())).toEqual([P("S2"), P("C1")])
    })
})

describe("o que a história alcança", () => {
    const reached = (content: PlanContent, value = input(content, [night(content, "n1", "S1", [["skipped", "luta"]], { changes: [change("n1", BRAKKA, "inimigo", "aliado")] })])) => {
        const own = board(content, { table: table({ skipped: new Set([P("luta")]) }) })
        const targets = targetsOf(own)
        return { targets, ...affectsOf(value, detectDivergences(value).divergences, targets, preparedSessions(own)) }
    }

    it("chega ao que depende e ao que cita, para no sugerido e não toca no capítulo 3", () => {
        const { causes, targets, context } = reached(story())
        expect([...causes.keys()].map((id) => targets.get(id)!.title).sort()).toEqual(["cerco", "paz", "vila"])
        expect(context.map((row) => row.title).sort()).toEqual(["C3", "S3"])
    })

    it("um ciclo de dependências termina, e cada item aparece uma vez", () => {
        const { causes, targets } = reached(story(add("a", "scene", "S2", { ...prepared, requires: [all("paz")] }), add("b", "scene", "S2", { ...prepared, requires: [all("a")] }), connect("b", "paz"), connect("paz", "b")))
        expect([...causes.keys()].map((id) => targets.get(id)!.title)).toEqual(expect.arrayContaining(["paz", "a", "b"]))
        for (const rows of causes.values()) expect(new Set(rows.map((row) => row.mark)).size).toBe(rows.length)
    })

    it("o que o mestre considerou aceito não pede ajuste", () => {
        const content = story()
        const value = input(content, [night(content, "n1", "S1", [["skipped", "luta"]])])
        const found = detectDivergences(value).divergences
        const decided = { ...value, decisions: { matches: [], verdicts: found.map((row) => ({ key: row.key, verdict: "accepted" as const, stamp: row.stamp, revision: 1 })) } }
        expect(reached(content, decided).causes.size).toBe(0)
    })
})

describe("o texto, campo a campo", () => {
    const scene = node(story(), "vila")
    it("muda o texto e quem participa: mapa e dependências não são campos", () => {
        expect(Object.keys(readFields({ kind: "node", node: scene }))).toEqual(["title", "summary", "link:involved"])
        expect(writeNode(scene, { "link:involved": `entry:${BRAKKA}` })).toMatchObject({ title: "vila", involved: [BRAKKA] })
        expect(usable({ kind: "node", node: scene }, { title: "vila", summary: "Nova.", sceneId: "x", involved: "y" })).toEqual({ summary: "Nova." })
        expect(writeNode(scene, { summary: "Nova." })).toEqual({ title: "vila", summary: "Nova." })
        expect(usable({ kind: "node", node: scene }, { title: " " })).toBeNull()
    })
    it("as linhas de um encontro mudam pelo id, sem mexer em quem participa", () => {
        const content = { ...emptyBlock("encounter", "Briga"), participants: [{ id: P("linha"), name: "Brakka", ref: { type: "entry" as const, id: BRAKKA }, count: 1, role: "inimigo" }] }
        const subject = { kind: "script" as const, content }
        expect(usable(subject, { [`role:${P("linha")}`]: "guia" })).toEqual({ [`role:${P("linha")}`]: "guia" })
        expect(usable(subject, { [`role:${P("outra")}`]: "guia" })).toEqual({})
    })
    it("a forma de descobrir troca a fonte e a cena pelo id; um valor malformado é recusado", () => {
        const content = { ...emptyBlock("clue", "Selo"), ways: [{ id: P("forma"), text: "Brakka conta.", source: { type: "entry" as const, id: BRAKKA }, sceneId: P("vila") }] }
        const subject = { kind: "script" as const, content }
        const other = "c".repeat(24)
        const key = `link:source:${P("forma")}`
        expect(writeScript(content, usable(subject, { [key]: `entry:${other}`, [`link:scene:${P("forma")}`]: "" })!)).toMatchObject({ ways: [{ id: P("forma"), text: "Brakka conta.", source: { type: "entry", id: other }, sceneId: null }] })
        expect(writeScript(content, { [key]: "" })).toMatchObject({ ways: [{ source: null, sceneId: P("vila") }] })
        expect(usable(subject, { [key]: "Tobias" })).toBeNull()
    })
    it("há conflito quando o campo mudou depois da proposta, menos se já é o texto dela", () => {
        expect(clashes({ a: "1", b: "1" }, { a: "2", b: "1" }, { a: "3" })).toEqual(["a"])
        expect(clashes({ a: "1" }, { a: "3" }, { a: "3" })).toEqual([])
        expect(clashes({ a: "1", b: "1" }, { a: "1", b: "2" }, { a: "3" })).toEqual([])
    })
    it("desfazer só volta sozinho o campo que ninguém mexeu depois", () => {
        expect(rollback({ a: "1", b: "1", c: "1", d: "1" }, { a: "2", b: "2", c: "2", d: "2" }, { a: "2", b: "9", c: "1" })).toEqual({ back: { a: "1" }, edited: ["b"] })
    })
    it("a IA vê códigos no lugar dos links, e um inventado vira texto", () => {
        const known: string[] = []
        const target = `#diario:npc:${BRAKKA}`
        expect(hideLinks(`Fale com [Brakka](${target}).`, known)).toBe("Fale com [Brakka](L1).")
        expect(showLinks("[Brakka](L1) e [Outro](L7), [Falso](#diario:npc:x)", known)).toBe(`[Brakka](${target}) e Outro, Falso`)
        expect(showLinks(`solto ${target}`, known)).not.toContain("#diario")
    })
})

describe("arquivar e reaproveitar uma cena", () => {
    const content = story(connect("vila", "paz"), add("marco", "milestone", "C1", { milestone: { conditions: [], choices: [{ id: P("escolha"), text: "Ir", entryIds: [], targetId: P("vila") }], consequences: [] } }), add("depois", "scene", "S2", { requires: [all("vila", "paz")] }))
    const alive = { entries: new Set([BRAKKA]), resources: new Set<string>() }

    it("ao voltar, tudo o que apontava para ela volta junto, no mesmo lugar", () => {
        const links = cutLinks(content, new Set([P("vila")]))
        const without = applyPlan(content, [{ type: "remove", id: P("vila") }])
        expect(archiveEffects(content, P("vila"))).toEqual(["“depois” deixa de depender desta cena.", "O caminho de “vila” para “paz” sai do plano.", "Uma escolha de “marco” fica sem destino."])
        const byId = (value: PlanContent) => ({ ...value, nodes: [...value.nodes].sort((a, b) => a.id.localeCompare(b.id)) })
        expect(byId(applyPlan(without, restoreCommands(without, [node(content, "vila")], links, alive)))).toEqual(byId(content))
    })

    it("duas cenas da mesma dependência, arquivadas juntas, devolvem a dependência inteira", () => {
        const gone = new Set([P("vila"), P("paz")])
        const without = applyPlan(content, [{ type: "remove", id: P("vila") }, { type: "remove", id: P("paz") }])
        const links = joinLinks([...gone].map((id) => cutLinks(content, new Set([id]), gone)))
        const saved = [node(content, "vila"), node(content, "paz")]
        const back = applyPlan(without, restoreCommands(without, saved, links, alive))
        for (const title of ["vila", "paz", "depois", "marco"]) expect(node(back, title)).toEqual(node(content, title))
        expect(back.paths).toEqual(content.paths)
        const all_ = new Set(back.nodes.map((row) => row.id))
        expect(changedRequires(without, links, all_)).toEqual([])
        const edited = applyPlan(without, [{ type: "update", id: P("depois"), changes: { requires: [all("luta")] } }])
        expect(changedRequires(edited, links, all_)).toMatchObject([{ node: { title: "depois" }, before: [all("vila", "paz")], after: [] }])
        expect(node(applyPlan(edited, restoreCommands(edited, saved, links, alive)), "depois").requires).toEqual([all("luta")])
        expect(node(applyPlan(edited, restoreCommands(edited, saved, links, alive, new Set([P("depois")]))), "depois").requires).toEqual([all("vila", "paz")])
    })

    it("o que o mestre ligou de outro jeito depois fica como está", () => {
        const links = cutLinks(content, new Set([P("vila")]))
        const without = applyPlan(content, [{ type: "remove", id: P("vila") }, { type: "update", id: P("depois"), changes: { requires: [all("luta")] } }])
        const back = applyPlan(without, restoreCommands(without, [node(content, "vila")], links, alive))
        expect(node(back, "depois").requires).toEqual([all("luta")])
        expect(node(back, "vila").involved).toEqual([BRAKKA])
    })

    it("a cópia tem ids novos, sem as dependências do lugar de origem", () => {
        const next = applyPlan(content, copyCommands(content, [node(content, "paz")], P("S3"), 0, new Map([[P("paz"), P("paz 2")]]), alive))
        expect(node(next, "paz 2")).toMatchObject({ title: "paz", parentId: P("S3"), requires: [], status: "prepared" })
        expect(node(next, "paz")).toEqual(node(content, "paz"))
    })
})

it("depois de aplicar uma parte, diz o que ficou pendente e por quê", () => {
    expect(relatedTo([{ id: "a", marks: ["m1"] }], [{ id: "a", causes: [], links: [] }, { id: "b", causes: [{ mark: "m2" }], links: ["a"] }, { id: "c", causes: [{ mark: "m1" }], links: [] }, { id: "d", causes: [{ mark: "m3" }], links: [] }])).toEqual([{ id: "b", why: "link" }, { id: "c", why: "cause" }])
})
