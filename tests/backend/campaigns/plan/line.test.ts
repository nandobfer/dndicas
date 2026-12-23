import { describe, expect, it } from "vitest"
import type { PlanKind } from "@/features/campaigns/plan/constants"
import { applyPlan } from "@/features/campaigns/plan/commands"
import { campaignLine, type CampaignLine } from "@/features/campaigns/plan/line"
import { clampLine, fitLine, followLine, frameLine, lineExtent, LINE_PAD, linePlace, lineSizes, resizeLine, revealLine, zoomLine, type LineFrame, type LineViewport } from "@/features/campaigns/plan/line-camera"
import { describeMark, LABEL_HEIGHT, LANE, lineDetail, lineLabels, lineMarks, LINE_GAP, linkStages, markOf, neighborMark, previewOf, trackPath, type LineFocus } from "@/features/campaigns/plan/line-view"
import { stageOf } from "@/features/campaigns/plan/view"
import { planTree } from "@/features/campaigns/plan/tree"
import type { PlanContent, PlanNode } from "@/features/campaigns/plan/types"
import { add, connect, nameOf, P, plan } from "./build"

/** Vila → ponte ou floresta → castelo, em três capítulos, e uma caverna que não volta. */
const castle = () =>
    plan(
        add("Partida", "chapter"),
        add("Vila", "session", "Partida"),
        add("Travessia", "chapter"),
        add("Ponte", "session", "Travessia"),
        add("Floresta", "session", "Travessia"),
        add("Caverna", "session", "Travessia"),
        add("Chegada", "chapter"),
        add("Castelo", "session", "Chegada"),
        add("Trono", "session", "Chegada"),
        connect("Vila", "Ponte", "Pela ponte"),
        connect("Vila", "Floresta", "Pela floresta"),
        connect("Vila", "Caverna", "Pela caverna"),
        connect("Ponte", "Castelo"),
        connect("Floresta", "Castelo"),
    )
/** Uma decisão com dez rotas que se reencontram. */
const tenRoutes = () => {
    const names = Array.from({ length: 10 }, (_, i) => `r${i}`)
    return plan(add("cap", "chapter"), ...["início", ...names, "fim"].map((name) => add(name, "session", "cap")), ...names.flatMap((name) => [connect("início", name), connect(name, "fim")]))
}
const at = (line: CampaignLine, name: string) => line.points.get(P(name))!
const links = (line: CampaignLine) => line.links.map((link) => `${nameOf(link.from)}>${nameOf(link.to)}`).sort()

/** Gerador com semente: o mesmo plano sempre, sem depender de acaso. */
function randomPlan(seed: number, size: number): PlanContent {
    let state = seed
    const pick = (max: number) => {
        state = (state * 1103515245 + 12345) % 2147483648
        return Math.floor((state / 2147483648) * max)
    }
    const nodes: PlanNode[] = []
    const orders = new Map<string | null, number>()
    const put = (kind: PlanKind, parentId: string | null) => {
        const id = P(`r${nodes.length}`)
        const order = orders.get(parentId) ?? 0
        orders.set(parentId, order + 1)
        nodes.push({ id, kind, parentId, order, title: id, summary: "", status: "suggested", arcIds: [], involved: [], sceneId: null, imageId: null, entryId: null, requires: [], milestone: null, levels: null, brief: [], session: null })
        return id
    }
    let [chapter, session, scene] = [put("chapter", null), "", ""]
    while (nodes.length < size) {
        const dice = pick(20)
        if (dice === 0) [chapter, session, scene] = [put("chapter", null), "", ""]
        else if (dice < 8 || !session) [session, scene] = [put("session", chapter), ""]
        else if (dice < 9) put("milestone", chapter)
        else if (dice < 15 || !scene) scene = put("scene", session)
        else put("event", scene)
    }
    const tree = planTree({ nodes })
    const paths = Array.from({ length: Math.floor(size / 3) }, () => {
        const from = pick(size)
        return { from: tree.sequence[from]!.id, to: tree.sequence[Math.min(size - 1, Math.max(0, from + pick(14) - 2))]!.id }
    })
        .filter(({ from, to }, i, list) => from !== to && !tree.ancestorsOf(from).some((node) => node.id === to) && !tree.ancestorsOf(to).some((node) => node.id === from) && list.findIndex((other) => other.from === from && other.to === to) === i)
        .map((path) => ({ ...path, id: P(`${path.from}>${path.to}`), label: "" }))
    return { nodes, paths, arcs: [], currentNodeId: null, story: null }
}

/** Altura do traçado em cada casa, com a mesma curva que a tela desenha. */
const smooth = (t: number) => {
    // Bézier cúbica com as alças na metade: x(s) = 1,5s − 1,5s² + s³, y(s) = 3s² − 2s³.
    let [low, high] = [0, 1]
    for (let i = 0; i < 30; i++) {
        const s = (low + high) / 2
        if (1.5 * s - 1.5 * s * s + s * s * s < t) low = s
        else high = s
    }
    return 3 * low * low - 2 * low * low * low
}
function hits(line: CampaignLine) {
    const found: string[] = []
    for (const link of line.links) {
        if (link.back) continue
        const [from, to] = [line.points.get(link.from)!, line.points.get(link.to)!]
        for (const point of line.points.values()) {
            if (point.x <= from.x || point.x >= to.x) continue
            const lane = point.x < from.x + link.leave ? from.lane + (link.lane - from.lane) * smooth((point.x - from.x) / link.leave) : point.x > to.x - link.arrive ? link.lane + (to.lane - link.lane) * smooth((point.x - to.x + link.arrive) / link.arrive) : link.lane
            if (Math.abs(lane - point.lane) < 0.2) found.push(`${nameOf(link.from)}>${nameOf(link.to)} em ${nameOf(point.id)}`)
        }
    }
    return found
}

describe("Linha da campanha", () => {
    it("vila → ponte ou floresta → castelo: um castelo só, no eixo, e a terceira rota termina no destino dela", () => {
        const line = campaignLine(castle())
        expect(links(line)).toEqual(["Castelo>Trono", "Floresta>Castelo", "Ponte>Castelo", "Vila>Caverna", "Vila>Floresta", "Vila>Ponte"])
        expect([...line.points.keys()].filter((id) => id === P("Castelo"))).toHaveLength(1)
        expect(at(line, "Castelo").lane).toBe(at(line, "Vila").lane)
        expect(at(line, "Trono").lane).toBe(at(line, "Vila").lane)
        expect(new Set(["Ponte", "Floresta", "Caverna"].map((name) => at(line, name).lane)).size).toBe(3)
        expect(at(line, "Caverna")).toMatchObject({ next: [] })
        expect(line.links.map((link) => link.label).filter(Boolean)).toEqual(["Pela ponte", "Pela floresta", "Pela caverna"])
        expect(line.forks).toEqual([
            { from: P("Vila"), to: P("Castelo"), inside: [P("Ponte"), P("Floresta")], routes: 2, end: at(line, "Castelo").x },
            { from: P("Vila"), to: null, inside: [P("Caverna")], routes: 1, end: at(line, "Caverna").x },
        ])
    })

    it("o reencontro vem depois da rota mais longa", () => {
        const content = applyPlan(castle(), [add("Clareira", "session", "Travessia", {}, 2), connect("Floresta", "Clareira"), { type: "disconnect", id: P("Floresta>Castelo") }, connect("Clareira", "Castelo")])
        const line = campaignLine(content)
        expect(at(line, "Castelo").x).toBeGreaterThan(at(line, "Clareira").x)
        expect(at(line, "Clareira").lane).toBe(at(line, "Floresta").lane)
    })

    /** O mesmo castelo, com cada rota num capítulo só dela. */
    const apart = (...rest: Parameters<typeof plan>) =>
        plan(
            add("Partida", "chapter"),
            add("Vila", "session", "Partida"),
            ...["Ponte", "Floresta", "Caverna"].flatMap((name) => [add(`cap ${name}`, "chapter"), add(name, "session", `cap ${name}`)]),
            add("Chegada", "chapter"),
            add("Castelo", "session", "Chegada"),
            ...rest,
        )
    const three = () => ["Ponte", "Floresta", "Caverna"].map((name) => connect("Vila", name))

    it("alternativas em capítulos diferentes não se ligam pela ordem dos capítulos, e a terceira continua independente", () => {
        const line = campaignLine(apart(...three(), connect("Ponte", "Castelo"), connect("Floresta", "Castelo")))
        expect(links(line)).toEqual(["Floresta>Castelo", "Ponte>Castelo", "Vila>Caverna", "Vila>Floresta", "Vila>Ponte"])
        expect(new Set(["Ponte", "Floresta", "Caverna"].map((name) => at(line, name).x)).size).toBe(1)
        expect(new Set(["Ponte", "Floresta", "Caverna"].map((name) => at(line, name).lane)).size).toBe(3)
        expect(at(line, "Caverna").next).toEqual([])
        expect(at(line, "Castelo").lane).toBe(at(line, "Vila").lane)
        expect(hits(line)).toEqual([])
    })

    it("alternativas em capítulos diferentes, sem reencontro desenhado, se unem no próximo capítulo", () => {
        expect(links(campaignLine(apart(...three())))).toEqual(["Caverna>Castelo", "Floresta>Castelo", "Ponte>Castelo", "Vila>Caverna", "Vila>Floresta", "Vila>Ponte"])
    })

    it("a continuação desenhada de uma alternativa em outro capítulo não é a das outras", () => {
        const line = campaignLine(apart(...three(), add("Clareira", "session", "cap Floresta"), connect("Floresta", "Clareira")))
        expect(links(line)).toEqual(["Caverna>Castelo", "Clareira>Castelo", "Floresta>Clareira", "Ponte>Castelo", "Vila>Caverna", "Vila>Floresta", "Vila>Ponte"])
    })

    it("uma alternativa no mesmo capítulo e outra que abre o seguinte também não se ligam, e as duas se unem adiante", () => {
        const nodes = [add("Partida", "chapter"), add("Vila", "session", "Partida"), add("Ponte", "session", "Partida"), add("Mata", "chapter"), add("Floresta", "session", "Mata"), add("Chegada", "chapter"), add("Castelo", "session", "Chegada")]
        const fork = [connect("Vila", "Ponte"), connect("Vila", "Floresta")]
        const joined = ["Floresta>Castelo", "Ponte>Castelo", "Vila>Floresta", "Vila>Ponte"]
        expect(links(campaignLine(plan(...nodes, ...fork)))).toEqual(joined)
        expect(links(campaignLine(plan(...nodes, ...fork, connect("Ponte", "Castelo"), connect("Floresta", "Castelo"))))).toEqual(joined)
        expect(links(campaignLine(plan(...nodes, connect("Vila", "Floresta")))), "um atalho não desfaz a ordem que ninguém desenhou").toEqual(["Floresta>Castelo", "Ponte>Floresta", "Vila>Floresta", "Vila>Ponte"])
    })

    it("as alternativas de um marco também abrem capítulos independentes", () => {
        const choices = ["Ponte", "Floresta"].map((name) => ({ id: P(`op ${name}`), text: name, entryIds: [], targetId: P(name) }))
        const line = campaignLine(applyPlan(apart(), [{ type: "add", id: P("Escolha"), kind: "milestone", parentId: P("Partida"), index: 1, changes: { title: "Escolha", milestone: { conditions: [], choices, consequences: [] } } }]))
        expect(links(line)).not.toContain("Ponte>Floresta")
        expect(links(line)).toEqual(expect.arrayContaining(["Escolha>Floresta", "Escolha>Ponte", "Vila>Escolha"]))
    })

    it("sem reencontro desenhado, as rotas se unem no próximo item", () => {
        const content = applyPlan(castle(), [{ type: "disconnect", id: P("Ponte>Castelo") }, { type: "disconnect", id: P("Floresta>Castelo") }])
        expect(at(campaignLine(content), "Castelo").prev.map(nameOf)).toEqual(["Ponte", "Floresta", "Caverna"])
    })

    it("campanha linear, cenas em sequência e um marco só ficam numa faixa, sem bifurcação", () => {
        const line = campaignLine(plan(add("Um", "chapter"), add("S", "session", "Um"), add("a", "scene", "S"), add("b", "scene", "S"), add("c", "scene", "S"), add("Dois", "chapter"), add("T", "session", "Dois")))
        expect(line.lanes).toBe(0)
        expect(line.forks).toEqual([])
        expect(links(line)).toEqual(["S>a", "a>b", "b>c", "c>T"])
        expect(line.chapters.map(({ start, end }) => [start, end])).toEqual([[at(line, "S").x, at(line, "c").x], [at(line, "T").x, at(line, "T").x]])
        const single = campaignLine(plan(add("Só", "chapter"), add("Marco", "milestone", "Só")))
        expect([single.points.size, single.links.length, single.lanes]).toEqual([1, 0, 0])
        expect(campaignLine(plan()).points.size).toBe(0)
    })

    it("um capítulo vazio vira um ponto; com algo dentro, o ponto é o primeiro item", () => {
        const line = campaignLine(plan(add("Vazio", "chapter"), add("Cheio", "chapter"), add("Dentro", "session", "Cheio")))
        expect([...line.points.keys()].map(nameOf)).toEqual(["Vazio", "Dentro"])
        expect(line.pointOf(P("Cheio"))).toBe(P("Dentro"))
        expect(line.pointOf(P("Vazio"))).toBe(P("Vazio"))
        expect(line.pointOf("nada")).toBeNull()
    })

    it("bifurcação dentro de bifurcação mantém as duas, e o reencontro de dentro não encerra a de fora", () => {
        const content = plan(
            add("cap", "chapter"),
            ...["início", "norte", "n1", "n2", "torre", "sul", "fim"].map((name) => add(name, "session", "cap")),
            connect("início", "norte"),
            connect("início", "sul"),
            connect("norte", "n1"),
            connect("norte", "n2"),
            connect("n1", "torre"),
            connect("n2", "torre"),
            connect("torre", "fim"),
            connect("sul", "fim"),
        )
        const line = campaignLine(content)
        expect(line.forks.map((fork) => [nameOf(fork.from), nameOf(fork.to!), fork.routes])).toEqual(expect.arrayContaining([["início", "fim", 2], ["norte", "torre", 2]]))
        expect(at(line, "torre").lane).toBe(at(line, "norte").lane)
        expect(at(line, "fim").prev.map(nameOf).sort()).toEqual(["sul", "torre"])
        expect(hits(line)).toEqual([])
    })

    it("um salto ganha faixa própria e uma volta não muda posições", () => {
        const base = [add("cap", "chapter"), ...["a", "b", "c", "d"].map((name) => add(name, "session", "cap"))]
        const sequence = [connect("a", "b"), connect("b", "c"), connect("c", "d")]
        const jump = campaignLine(plan(...base, ...sequence, connect("a", "d")))
        const over = jump.links.find((link) => link.from === P("a") && link.to === P("d"))!
        expect([over.lane === at(jump, "b").lane, hits(jump)]).toEqual([false, []])
        const plain = campaignLine(plan(...base))
        const back = campaignLine(plan(...base, connect("d", "b")))
        expect([...back.points.values()]).toEqual([...plain.points.values()])
        expect(back.links.filter((link) => link.back).map((link) => [nameOf(link.from), nameOf(link.to)])).toEqual([["d", "b"]])
    })

    it("um caminho entre cenas de capítulos diferentes sai e chega nelas", () => {
        const line = campaignLine(plan(add("x", "chapter"), add("xs", "session", "x"), add("x1", "scene", "xs"), add("x2", "scene", "xs"), add("y", "chapter"), add("ys", "session", "y"), add("y1", "scene", "ys"), add("y2", "scene", "ys"), connect("x1", "y2")))
        expect(links(line)).toEqual(["x1>x2", "x1>y2", "x2>ys", "xs>x1", "y1>y2", "ys>y1"])
        expect(hits(line)).toEqual([])
    })

    it("planos grandes e embaralhados: nenhum ponto sobreposto, nenhuma linha sobre ponto alheio, e o mesmo desenho em qualquer ordem de gravação", () => {
        for (const [seed, size] of [...Array.from({ length: 60 }, (_, i) => [i + 1, 14 + i] as const), [77, 600] as const]) {
            const content = randomPlan(seed, size)
            const line = campaignLine(content)
            const places = [...line.points.values()].map((point) => `${point.x}:${point.lane}`)
            expect(new Set(places).size, `sobreposição no plano ${seed}`).toBe(places.length)
            for (const link of line.links) if (!link.back) expect(line.points.get(link.to)!.x).toBeGreaterThan(line.points.get(link.from)!.x)
            expect(hits(line), `linha sobre ponto no plano ${seed}`).toEqual([])
            const shuffled = campaignLine({ ...content, nodes: [...content.nodes].reverse(), paths: [...content.paths].reverse() })
            expect([...shuffled.points.values()].map(({ id, x, lane }) => [id, x, lane]), `ordem no plano ${seed}`).toEqual([...line.points.values()].map(({ id, x, lane }) => [id, x, lane]))
        }
    })
})

const NOBODY: LineFocus = { current: null, selected: null }
function viewOf(content: PlanContent, scale: number, focus: LineFocus = NOBODY, gap: number = LINE_GAP.fine, lane = LANE) {
    const line = campaignLine(content)
    const tree = planTree(content)
    const marks = lineMarks(line, content, { scale, gap, detail: lineDetail(scale, gap), lane, ...focus })
    return { line, tree, marks, labels: lineLabels(marks, line, tree, { scale, lane, ...focus }), mark: (name: string) => marks.find((mark) => mark.items.includes(P(name)))! }
}
const five = () => plan(add("cap", "chapter"), add("Sessão", "session", "cap"), ...[1, 2, 3, 4, 5].map((n) => add(`Cena ${n}`, "scene", "Sessão")), add("Depois", "session", "cap"))

describe("Linha: densidade e rótulos", () => {
    it("aproximar revela sessões, cenas e acontecimentos aos poucos, sem piscar no limite", () => {
        const content = applyPlan(five(), [add("Trovão", "event", "Cena 1")])
        const names = (scale: number) => viewOf(content, scale).marks.map((mark) => nameOf(mark.id))
        expect(names(8)).toEqual(["Sessão", "Depois"])
        expect(names(16)).toEqual(["Sessão", "Cena 1", "Cena 2", "Cena 3", "Cena 4", "Cena 5", "Depois"])
        expect(names(30)).toContain("Trovão")
        expect([lineDetail(13.5, 28, 1), lineDetail(13.5, 28), lineDetail(14.2, 28, 0), lineDetail(16, 28, 0), lineDetail(10, 28, 2)]).toEqual([1, 0, 0, 1, 0])
    })

    it("a cena oculta pelo zoom é representada pela sessão; aberta ou como momento atual, ela aparece", () => {
        const { marks, line, tree } = viewOf(five(), 8)
        expect(markOf(marks, line, tree)(P("Cena 3"))).toBe(P("Sessão"))
        expect(viewOf(five(), 8, { current: null, selected: P("Cena 5") }).mark("Cena 5").id).toBe(P("Cena 5"))
        expect(viewOf(five(), 1, { current: P("Cena 3"), selected: null }).marks.map((mark) => nameOf(mark.id))).toEqual(["Cena 3"])
    })

    it("uma bifurcação estreita vira um ponto com a conta das rotas, e a terceira rota continua contada", () => {
        const { mark, labels } = viewOf(castle(), 2)
        expect(mark("Ponte")).toMatchObject({ id: P("Vila"), routes: 3 })
        expect(labels.map((label) => label.text)).toContain("3 rotas")
        expect(viewOf(castle(), 12).marks).toHaveLength(6)
        expect(viewOf(castle(), 2, { current: P("Floresta"), selected: null }).mark("Floresta").id).toBe(P("Floresta"))
    })

    it("em qualquer zoom e largura de toque, pontos e rótulos não se encostam e decisões e Agora estão representados", () => {
        for (const [seed, size] of [[3, 60], [9, 140], [21, 260], [77, 600]] as const) {
            const content = randomPlan(seed, size)
            const line = campaignLine(content)
            const current = [...line.points.keys()][Math.floor(line.points.size / 2)]!
            for (const gap of [LINE_GAP.fine, LINE_GAP.coarse]) {
                for (const scale of [0.6, 1.5, 4, 9, 16, 30, 60]) {
                    const { marks, labels } = viewOf(content, scale, { current, selected: null }, gap)
                    const close = marks.flatMap((a, i) => marks.slice(i + 1).filter((b) => a.lane === b.lane && Math.abs(a.x - b.x) * scale < gap).map((b) => `${nameOf(a.id)} × ${nameOf(b.id)}`))
                    const over = labels.flatMap((a, i) => labels.slice(i + 1).filter((b) => a.x + a.width > b.x && b.x + b.width > a.x && a.y + LABEL_HEIGHT > b.y && b.y + LABEL_HEIGHT > a.y).map((b) => `${a.text} × ${b.text}`))
                    expect([close, over], `plano ${seed}, zoom ${scale}`).toEqual([[], []])
                    const items = marks.flatMap((mark) => mark.items)
                    expect(new Set(items).size).toBe(items.length)
                    expect(marks.some((mark) => mark.id === current)).toBe(true)
                    for (const point of line.points.values()) if (point.next.length > 1 || point.prev.length > 1) expect(items).toContain(point.id)
                }
            }
        }
    })

    it("faixas apertadas demais para o toque se recolhem no ponto de onde saem, com a conta das rotas", () => {
        const wide = viewOf(tenRoutes(), 28, NOBODY, LINE_GAP.fine, 50)
        expect([wide.marks.length, wide.mark("r5").id]).toEqual([12, P("r5")])
        const tight = viewOf(tenRoutes(), 28, NOBODY, LINE_GAP.fine, 20)
        expect(tight.mark("r5")).toMatchObject({ id: P("início"), routes: 10 })
        expect(tight.labels.map((label) => label.text)).toContain("10 rotas")
    })

    it("uma rota curta não se recolhe sozinha: as rotas de uma escolha ficam todas abertas ou todas fechadas", () => {
        const content = applyPlan(castle(), ["r1", "r2", "r3"].map((name, i) => add(name, "session", "Travessia", {}, 2 + i)).concat(connect("Floresta", "r1"), connect("r1", "r2"), connect("r2", "r3"), connect("r3", "Castelo"), { type: "disconnect", id: P("Floresta>Castelo") }))
        const line = campaignLine(content)
        const long = at(line, "Castelo").x - at(line, "Vila").x
        const short = at(line, "Caverna").x - at(line, "Vila").x
        const { marks } = viewOf(content, (LINE_GAP.fine * 2 * 1.05) / long)
        expect(short).toBeLessThan(long / 1.05)
        expect(marks.map((mark) => mark.id)).toContain(P("Caverna"))
        expect(marks.every((mark) => mark.routes === null)).toBe(true)
    })

    it("a volta passa por baixo de todas as faixas e leva o nome dela", () => {
        const content = applyPlan(castle(), [connect("Trono", "Vila", "Recomeçar")])
        const { line, labels } = viewOf(content, 16)
        const low = Math.max(...[...line.points.values()].map((point) => point.lane)) * LANE
        expect(labels.find((label) => label.text === "Recomeçar")!.y).toBeGreaterThan(low + LABEL_HEIGHT)
        const path = trackPath(line.links.find((link) => link.back)!, line, 16)
        expect(Number(/L[\d.]+ ([\d.]+)C/.exec(path)![1])).toBeGreaterThan(low + LABEL_HEIGHT)
    })

    it("num espaço apertado o Agora se encolhe em vez de sumir", () => {
        const content = castle()
        const focus = { current: P("Castelo"), selected: null }
        for (const scale of [1, 2, 3, 5, 8]) expect(viewOf(content, scale, focus, LINE_GAP.coarse).labels.map((label) => label.id), `zoom ${scale}`).toContain(P("Castelo"))
    })

    it("as opções têm nome quando há espaço", () => {
        expect(viewOf(castle(), 24).labels.filter((label) => label.option).map((label) => label.text)).toEqual(["Pela ponte", "Pela floresta", "Pela caverna"])
    })
})

describe("Linha: caminho percorrido", () => {
    const drawn = (content: PlanContent, facts: string[]) => {
        const lived = applyPlan(content, facts.map((name) => ({ type: "update" as const, id: P(name), changes: { entryId: P(name).replaceAll("-", "").slice(-24) } })))
        const line = campaignLine(lived)
        const published = new Set(lived.nodes.flatMap((node) => node.entryId ?? []))
        const stages = linkStages(line, planTree(lived), new Map(lived.nodes.map((node) => [node.id, stageOf(node, published)])), lived.currentNodeId)
        return line.links.filter((link) => stages.get(link.id) === "lived").map((link) => `${nameOf(link.from)}>${nameOf(link.to)}`)
    }
    it("só a rota com fato publicado é destacada", () => {
        expect(drawn(castle(), ["Vila", "Ponte", "Castelo"])).toEqual(["Vila>Ponte", "Ponte>Castelo"])
        expect(drawn(castle(), ["Vila"])).toEqual([])
    })
    it("as cenas de uma sessão vivida contam, mesmo ela estando numa rota; as de uma escolha dentro dela, não", () => {
        const inRoute = applyPlan(castle(), [add("Emboscada", "scene", "Ponte")])
        expect(drawn(applyPlan(inRoute, [{ type: "set-current", id: P("Castelo") }]), ["Vila", "Ponte"]).sort()).toEqual(["Emboscada>Castelo", "Ponte>Emboscada", "Vila>Ponte"])
        const inner = applyPlan(five(), [connect("Cena 1", "Cena 2"), connect("Cena 1", "Cena 3"), connect("Cena 2", "Cena 4"), connect("Cena 3", "Cena 4")])
        expect(drawn(inner, ["Sessão"])).toEqual(["Sessão>Cena 1", "Cena 4>Cena 5"])
    })
    it("sem saber por qual rota o grupo passou, nenhuma é destacada", () => {
        expect(drawn(castle(), ["Vila", "Castelo"])).toEqual([])
        expect(drawn(applyPlan(castle(), [connect("Vila", "Castelo")]), ["Vila", "Castelo"])).toEqual([])
    })
    it("vai do último item vivido até o Agora, e a sequência de uma sessão vivida conta", () => {
        expect(drawn(applyPlan(five(), [{ type: "set-current", id: P("Depois") }]), ["Sessão"])).toEqual(["Sessão>Cena 1", "Cena 1>Cena 2", "Cena 2>Cena 3", "Cena 3>Cena 4", "Cena 4>Cena 5", "Cena 5>Depois"])
    })
})

describe("Linha: prévia e vizinhos", () => {
    it("a sessão mostra o que há dentro, em sequência, sem inventar opções", () => {
        const { mark, line, tree } = viewOf(five(), 8)
        expect(previewOf(mark("Sessão"), line, tree)).toMatchObject({ kind: "item", sequence: [1, 2, 3, 4, 5].map((n) => P(`Cena ${n}`)), follows: new Set([2, 3, 4, 5].map((n) => P(`Cena ${n}`))), options: [] })
        const split = viewOf(applyPlan(five(), [connect("Cena 1", "Cena 2"), connect("Cena 1", "Cena 3"), connect("Cena 2", "Cena 4"), connect("Cena 3", "Cena 4")]), 30)
        expect([...previewOf(split.mark("Sessão"), split.line, split.tree).follows].map(nameOf), "a cena 3 é a alternativa da 2").toEqual(["Cena 2", "Cena 4", "Cena 5"])
    })
    it("a decisão mostra cada opção, o destino e o passo seguinte, e realça só o caminho dela", () => {
        const { mark, line, tree } = viewOf(castle(), 16)
        const { options } = previewOf(mark("Vila"), line, tree)
        expect(options.map((option) => [option.label, nameOf(option.target!), option.then && nameOf(option.then)])).toEqual([["Pela ponte", "Ponte", "Castelo"], ["Pela floresta", "Floresta", "Castelo"], ["Pela caverna", "Caverna", null]])
        expect(options[0]!.links).toEqual([`${P("Vila")}>${P("Ponte")}`, `${P("Ponte")}>${P("Castelo")}`])
    })
    it("a sessão que também se divide mostra as duas coisas, e a alternativa sem destino é dita", () => {
        const divided = applyPlan(castle(), [add("Praça", "scene", "Vila"), add("Portão", "scene", "Vila")])
        const { mark, line, tree } = viewOf(divided, 8)
        const preview = previewOf(mark("Vila"), line, tree)
        expect([preview.sequence.map(nameOf), preview.options.length]).toEqual([["Praça", "Portão"], 3])
        const open = plan(add("cap", "chapter"), add("Marco", "milestone", "cap", { milestone: { conditions: [], choices: [{ id: P("fugir"), text: "Fugir", entryIds: [], targetId: null }], consequences: [] } }))
        const alone = viewOf(open, 16)
        expect(previewOf(alone.mark("Marco"), alone.line, alone.tree).options).toMatchObject([{ label: "Fugir", target: null, then: null, links: [] }])
    })
    it("um grupo lista os itens que reúne", () => {
        const content = plan(add("cap", "chapter"), ...[1, 2, 3, 4].map((n) => add(`S${n}`, "session", "cap")))
        const { marks, line, tree } = viewOf(content, 1)
        expect(marks).toHaveLength(1)
        expect(previewOf(marks[0]!, line, tree)).toMatchObject({ kind: "group", sequence: [1, 2, 3, 4].map((n) => P(`S${n}`)) })
    })
    it("as setas seguem a rota e passam para a do lado", () => {
        const { marks, line } = viewOf(castle(), 16)
        const go = (from: string, to: "left" | "right" | "up" | "down") => {
            const next = neighborMark(marks, line, P(from), to, 16)
            return next && nameOf(next)
        }
        expect([go("Ponte", "right"), go("Ponte", "left"), go("Ponte", "down"), go("Floresta", "up"), go("Castelo", "right"), go("Caverna", "right"), go("Vila", "left")]).toEqual(["Castelo", "Vila", "Floresta", "Ponte", "Trono", null, null])
    })
    it("a frase do ponto diz o estado, o momento atual e o nome das rotas", () => {
        const { mark, line, tree } = viewOf(castle(), 16)
        const stages = new Map([...tree.byId.keys()].map((id) => [id, "prepared" as const]))
        expect(describeMark(mark("Vila"), line, tree, stages, { current: P("Vila"), issues: () => 0 })).toBe("Sessão Vila, em Partida, Preparado, momento atual, 3 rotas: Pela ponte; Pela floresta; Pela caverna")
    })
})

describe("Linha: câmera", () => {
    const frame: LineFrame = { width: 1000, height: 400, right: 0 }
    const extent = { width: 200, lanes: 1, rows: 1 }
    it("ajustar mostra a campanha inteira e uma curta fica no centro", () => {
        const view = fitLine(extent, frame)
        expect(view.x).toBeCloseTo(LINE_PAD)
        expect(view.x + extent.width * view.scale).toBeCloseTo(1000 - LINE_PAD)
        expect(view.y).toBe((400 - lineSizes(extent, frame, view.scale).height) / 2)
        const small = fitLine({ width: 6, lanes: 1, rows: 1 }, frame)
        expect(small.x + 3 * small.scale).toBe(500)
        expect(fitLine({ width: 0, lanes: 1, rows: 1 }, frame).x).toBeCloseTo(500)
    })
    it("aproximar mantém parado o que está sob o ponteiro, e afastar para na campanha inteira", () => {
        const fit = fitLine(extent, frame)
        const near = zoomLine(fit, 4, { x: 400, y: 200 }, extent, frame)
        expect((400 - near.x) / near.scale).toBeCloseTo((400 - fit.x) / fit.scale)
        const away = zoomLine(near, 0.01, { x: 10, y: 200 }, extent, frame)
        expect(away.x).toBeCloseTo(fit.x)
        expect(away.scale).toBeCloseTo(fit.scale)
    })
    it("mostrar um ponto anda o mínimo, e nada se ele já aparece", () => {
        const view = zoomLine(fitLine(extent, frame), 4, { x: 0, y: 200 }, extent, frame)
        expect(revealLine(view, { x: 20, lane: 0 }, extent, frame)).toBe(view)
        const far = revealLine(view, { x: 100, lane: 0 }, extent, frame)
        expect(far.x + 100 * far.scale).toBeCloseTo(1000 - LINE_PAD)
        expect(far.scale).toBe(view.scale)
        const covered = { ...frame, right: 400 }
        const fit = fitLine(extent, frame)
        expect(clampLine(fit, extent, covered)).toMatchObject({ x: fit.x })
        const beside = revealLine(fit, { x: 200, lane: 0 }, extent, covered)
        expect(beside.x + 200 * beside.scale).toBeCloseTo(600 - LINE_PAD)
    })
    it("mudar de tamanho mantém a campanha inteira ou o meio da tela", () => {
        const after = { ...frame, width: 600 }
        const fit = fitLine(extent, frame)
        expect(resizeLine(fit, frame, after, extent)).toEqual(fitLine(extent, after))
        const near = zoomLine(fit, 6, { x: 500, y: 200 }, extent, frame)
        const resized = resizeLine(near, frame, after, extent)
        expect((300 - resized.x) / resized.scale).toBeCloseTo((500 - near.x) / near.scale)
    })
    it("de perto, faixas demais rolam na vertical, sem sair do desenho; aproximar enquadra o trecho", () => {
        const tall = { width: 200, lanes: 10, rows: 1 }
        const near = fitLine(tall, frame).scale * 4
        expect(lineSizes(tall, frame, near).lane).toBeCloseTo(LANE)
        expect(clampLine({ x: 0, y: -9999, scale: near }, tall, frame).y).toBeCloseTo(400 - lineSizes(tall, frame, near).height)
        const view = frameLine(40, 60, 0, extent, frame)
        expect(view.x + 50 * view.scale).toBeCloseTo(500)
        expect(view.scale).toBeGreaterThan(40)
    })
    it("um plano mais alto que a tela cabe inteiro ao ajustar, e aproximar devolve a distância das faixas sem perder o ponto", () => {
        for (const tall of [{ width: 60, lanes: 9, rows: 1 }, { width: 400, lanes: 40, rows: 1 }, { width: 30, lanes: 9, rows: 10 }, { width: 60, lanes: 0, rows: 40 }]) {
            for (const size of [{ width: 1200, height: 760, right: 0 }, { width: 390, height: 480, right: 0 }]) {
                const fit = fitLine(tall, size)
                const sizes = lineSizes(tall, size, fit.scale)
                expect(sizes.height).toBeLessThanOrEqual(size.height + 1e-6)
                expect(fit.y).toBeGreaterThanOrEqual(-1e-6)
                expect(fit.y + sizes.top + tall.lanes * sizes.lane).toBeLessThan(size.height)
                expect(lineSizes(tall, { ...size, right: 200 }, fit.scale), "o painel não mexe nas faixas").toEqual(sizes)
            }
        }
        const [tall, size] = [{ width: 60, lanes: 9, rows: 1 }, { width: 1200, height: 760, right: 0 }]
        const laneAt = (view: LineViewport, y: number) => (y - view.y - lineSizes(tall, size, view.scale).top) / lineSizes(tall, size, view.scale).lane
        const fit = fitLine(tall, size)
        const near = zoomLine(fit, 1.5, { x: 600, y: 380 }, tall, size)
        expect(laneAt(near, 380)).toBeCloseTo(laneAt(fit, 380))
        expect(lineSizes(tall, size, fit.scale * 3).lane).toBeCloseTo(LANE)
    })
    it("mostrar um ponto de outra faixa anda na vertical", () => {
        const tall = { width: 200, lanes: 10, rows: 1 }
        const view = clampLine({ x: 0, y: 0, scale: fitLine(tall, frame).scale * 4 }, tall, frame)
        const moved = revealLine(view, { x: 20, lane: 10 }, tall, frame)
        expect([moved.x, moved.y < view.y]).toEqual([view.x, true])
    })
    it("editar um plano alto mantém o item citado no lugar", () => {
        const before = campaignLine(tenRoutes())
        const after = campaignLine(applyPlan(tenRoutes(), [add("Prólogo", "session", "cap", {}, 0)]))
        const view = zoomLine(fitLine(lineExtent(before), frame), 4, { x: 500, y: 200 }, lineExtent(before), frame)
        const y = (line: CampaignLine, at: LineViewport) => at.y + lineSizes(lineExtent(line), frame, at.scale).top + linePlace(line, P("r5"))!.lane * lineSizes(lineExtent(line), frame, at.scale).lane
        expect(y(after, followLine(view, before, after, frame, [P("r5")]))).toBeCloseTo(y(before, view))
    })
})
