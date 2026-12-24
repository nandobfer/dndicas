import { describe, expect, it } from "vitest"
import { type Addition, contribute, type EntryFields, joinContributions, revise, withdraw } from "@/features/campaigns/analysis/contribution"
import { parseWiki } from "@/features/campaigns/analysis/schema"
import { EMPTY_ADDITION } from "@/features/campaigns/server/analysis/entry-fields"
import { buildGraph, evolutionOf, FIRST_BATCH, hiddenAround, linkAudience, mostLinked, NEXT_BATCH, pairKey, pathPairs, shortestPath, shownNodes, type NetworkFilters } from "@/features/campaigns/network/graph"
import { NODE_SPACE, placeNodes, type Point } from "@/features/campaigns/network/layout"
import { isNetworkStep, NETWORK_START, parseNetwork, writeNetwork, type NetworkSpot } from "@/features/campaigns/network/links"
import type { NetworkLinkDto, NetworkNodeDto } from "@/features/campaigns/network/types"

const id = (n: number) => n.toString(16).padStart(24, "0")
const node = (n: number, over: Partial<NetworkNodeDto> = {}): NetworkNodeDto => ({ id: id(n), kind: "npc", title: `N${n}`, aliases: [], status: null, portraitUrl: null, ...over })
const link = (a: number, b: number, over: Partial<NetworkLinkDto> = {}): NetworkLinkDto => ({ id: `${id(a)}:${over.key ?? b}`, key: String(b), from: id(a), to: id(b), type: "alliance", detail: null, mutual: false, label: "", context: "", doubtful: false, ended: false, since: null, until: null, ...over })
const all: NetworkFilters = { kinds: [], natures: [], ended: false }

describe("grafo", () => {
    it("junta o par numa linha, com o que vale primeiro, e aplica os filtros", () => {
        const nodes = [node(1), node(2), node(3, { kind: "clue" })]
        const links = [link(2, 1, { key: "x", ended: true, type: "rivalry" }), link(1, 2, { key: "y", type: "debt" }), link(1, 3)]
        const graph = buildGraph({ nodes, links }, all)
        expect([...graph.pairs.values()].map((pair) => pair.links.map((row) => row.type))).toEqual([["debt"]])
        expect(buildGraph({ nodes, links }, { ...all, ended: true }).pairs.get(pairKey(id(2), id(1)))!.links.map((row) => row.type)).toEqual(["debt", "rivalry"])
        expect(buildGraph({ nodes, links }, { ...all, natures: ["rivalry"] }).pairs.size).toBe(0)
        // A pista só entra quando pedida ou quando está no centro.
        expect(graph.nodes.has(id(3))).toBe(false)
        expect(buildGraph({ nodes, links }, all, [id(3)]).pairs.size).toBe(2)
        expect(buildGraph({ nodes, links }, { ...all, kinds: ["npc", "clue"] }).pairs.size).toBe(2)
    })

    it("acha o menor caminho de fatos e só usa o duvidoso quando pedem", () => {
        const nodes = [1, 2, 3, 4, 5].map((n) => node(n))
        const links = [link(1, 2), link(2, 3), link(3, 4), link(1, 4, { doubtful: true }), link(4, 5, { doubtful: true })]
        const graph = buildGraph({ nodes, links }, { ...all, ended: true })
        expect(shortestPath(graph, id(1), id(4), { doubtful: true })).toEqual({ nodes: [1, 2, 3, 4].map(id), doubtful: false })
        expect(shortestPath(graph, id(1), id(5), { doubtful: false })).toBeNull()
        expect(shortestPath(graph, id(1), id(5), { doubtful: true })).toEqual({ nodes: [1, 4, 5].map(id), doubtful: true })
        expect(shortestPath(buildGraph({ nodes, links: [link(1, 2, { ended: true })] }, { ...all, ended: true }), id(1), id(2), { doubtful: true })).toBeNull()
        expect([...pathPairs([1, 2, 3].map(id))]).toEqual([pairKey(id(1), id(2)), pairKey(id(2), id(3))])
    })

    it("abre uma rede densa em lotes e sem mover nem sobrepor ninguém", () => {
        const nodes = Array.from({ length: 700 }, (_, i) => node(i + 1))
        const links = [...Array.from({ length: 400 }, (_, i) => link(1, i + 2)), ...Array.from({ length: 1500 }, (_, i) => link(2 + (i % 699), 2 + ((i * 7 + 3) % 699), { key: `k${i}` }))]
        const graph = buildGraph({ nodes, links }, all)
        expect(mostLinked(graph, 1)[0]!.id).toBe(id(1))
        const first = shownNodes(graph, id(1), [])
        expect(first).toHaveLength(1 + FIRST_BATCH)
        const shown = new Set(first.map((row) => row.id))
        expect(hiddenAround(graph, id(1), shown)).toBe(graph.around.get(id(1))!.length - FIRST_BATCH)
        const more = shownNodes(graph, id(1), [id(1), first[1]!.id, id(1)])
        expect(more.length).toBeGreaterThan(FIRST_BATCH + 2 * NEXT_BATCH)
        expect(more.slice(0, first.length)).toEqual(first)

        const before = placeNodes(first)
        const after = placeNodes(more, before)
        for (const [key, point] of before) expect(after.get(key)).toEqual(point)
        const points = [...after.values()]
        const clash = (a: Point, b: Point) => Math.abs(a.x - b.x) < NODE_SPACE.width && Math.abs(a.y - b.y) < NODE_SPACE.height
        expect(points.some((a, i) => points.some((b, j) => i < j && clash(a, b)))).toBe(false)
        expect(placeNodes(more, before)).toEqual(after)
    })

    it.each([true, false])("nenhuma linha passa por cima de outro retrato (tela larga: %s)", (wide) => {
        const graph = buildGraph({ nodes: Array.from({ length: 40 }, (_, i) => node(i + 1)), links: Array.from({ length: 39 }, (_, i) => link(1, i + 2)) }, all)
        const first = shownNodes(graph, id(1), [])
        const points = placeNodes(shownNodes(graph, id(1), [id(1)]), placeNodes(first, undefined, wide), wide)
        const [center, ...others] = [...points.values()] as [Point, ...Point[]]
        expect(others.length).toBeGreaterThan(first.length)
        for (const end of others)
            for (const other of others) {
                if (other === end) continue
                const [dx, dy] = [end.x - center.x, end.y - center.y]
                const along = Math.min(1, Math.max(0, ((other.x - center.x) * dx + (other.y - center.y) * dy) / (dx * dx + dy * dy)))
                expect(Math.hypot(other.x - center.x - along * dx, other.y - center.y - along * dy)).toBeGreaterThan(38)
            }
    })

    it("mantém o caminho no mapa mesmo fora do primeiro lote", () => {
        const nodes = Array.from({ length: 40 }, (_, i) => node(i + 1))
        const graph = buildGraph({ nodes, links: Array.from({ length: 39 }, (_, i) => link(1, i + 2)) }, all)
        const last = graph.around.get(id(1))!.at(-1)!.id
        expect(shownNodes(graph, id(1), [], [id(1), last]).map((row) => row.id)).toContain(last)
    })

    it("ordena a evolução e calcula quem recebe o vínculo", () => {
        const at = (session: string) => ({ session, link: "" })
        const rows = [link(1, 2, { key: "c", since: at("s2") }), link(1, 2, { key: "b", since: at("s1"), until: at("s2") }), link(1, 2, { key: "a" })]
        expect(evolutionOf(rows, [{ id: "s1" }, { id: "s2" }]).map((row) => row.key)).toEqual(["a", "b", "c"])
        const members = (...memberIds: string[]) => ({ mode: "members" as const, memberIds })
        const party = { mode: "party" as const, memberIds: [] }
        expect(linkAudience(party, members("a"), false)).toEqual(members("a"))
        expect(linkAudience(members("a", "b"), members("b"), false)).toEqual(members("b"))
        expect(linkAudience(members("a"), members("b"), false).mode).toBe("master")
        expect(linkAudience(party, party, true).mode).toBe("master")
    })
})

describe("links", () => {
    it("vai e volta pela URL sem mexer no resto, e ignora o que não vale", () => {
        const spot: NetworkSpot = { focus: id(1), pair: pairKey(id(1), id(2)), to: id(3), at: "s-1", kinds: ["npc", "clue"], natures: ["debt", "none", "detail"], ended: true, doubtful: true, mode: "lista" }
        const params = writeNetwork(new URLSearchParams("area=rede&foco=velho"), spot)
        expect(params.get("area")).toBe("rede")
        expect(parseNetwork(params)).toEqual(spot)
        expect(parseNetwork(new URLSearchParams("foco=x&vinculo=y&ate=z&sessao=%24&tipos=npc,foo&naturezas=bar&modo=3d"))).toEqual({ ...NETWORK_START, kinds: ["npc"] })
        expect(isNetworkStep(spot, { ...spot, ended: false })).toBe(false)
        expect(isNetworkStep(spot, { ...spot, focus: null })).toBe(true)
    })
})

describe("natureza vinda da análise de sessão", () => {
    const entry = (relations: EntryFields["relations"]): EntryFields => ({ title: "Strahd", body: "", status: null, aliases: [], relations, attachments: [], sources: [], timeline: null, details: null, happened: true }) as unknown as EntryFields
    const add = (relations: Addition["relations"]): Addition => ({ ...EMPTY_ADDITION, relations })

    it("aceita só as naturezas conhecidas, e a falta dela não derruba a proposta", () => {
        const relations = [{ name: "Mira", label: "irmã de", type: "kinship" }, { name: "Varn", label: "deve ouro a", type: "money" }, { name: "Eva", label: "consulta" }, { name: "Ismark", label: "irmão de", type: null }]
        const parsed = parseWiki(JSON.stringify({ entries: [{ target: "new", kind: "npc", name: "Strahd", text: "Apareceu.", relations, refs: ["E1"] }] }))
        expect(JSON.stringify(parsed)).toContain('"relations":[{"name":"Mira","label":"irmã de","type":"kinship"},{"name":"Varn","label":"deve ouro a"},{"name":"Eva","label":"consulta"},{"name":"Ismark","label":"irmão de"}]')
    })

    it("aprovar soma um segundo vínculo ao par, sem repetir, e desfazer tira só o que entrou", () => {
        const old = entry([{ entryId: id(2), label: "irmã de", type: "kinship" }])
        const { entry: next, contribution } = contribute(old, add([{ entryId: id(2), label: "deve ouro a", type: "debt" }, { entryId: id(2), label: "irmã", type: "kinship" }]))
        expect(next.relations.map((row) => row.type)).toEqual(["kinship", "debt"])
        expect(withdraw(next, contribution).relations).toEqual(old.relations)
        // O que o mestre completou depois não sai com o desfazer.
        const kept = { ...next, relations: next.relations.map((row) => (row.type === "debt" ? { ...row, context: "Cem peças." } : row)) }
        expect(withdraw(kept, contribution).relations).toHaveLength(2)
    })

    it("desfazer e corrigir conservam o vínculo que o mestre mudou", () => {
        const [old, rivalry] = [entry([]), { entryId: id(2), label: "persegue", type: "rivalry" as const, since: { kind: "play" as const, playId: "p1", at: null, lineId: null } }]
        const { entry: next, contribution } = contribute(old, add([rivalry]))
        expect(withdraw(next, contribution).relations).toEqual([])
        for (const change of [{ type: "debt" as const }, { type: undefined }, { label: "caça" }, { since: { kind: "play" as const, playId: "p2", at: null, lineId: null } }]) {
            const edited = { ...next, relations: [{ ...next.relations[0]!, ...change }] }
            expect(withdraw(edited, contribution).relations).toEqual(edited.relations)
            // Corrigir a proposta não traz de volta, ao lado, o que ele mudou; e um novo desfazer continua sem tocar nele.
            const fixed = revise(edited, contribution, add([rivalry]))
            expect(fixed.entry.relations).toEqual(edited.relations)
            expect(withdraw(fixed.entry, fixed.contribution).relations).toEqual(edited.relations)
        }
        // Aprovação antiga, que só guardava a identidade: qualquer campo novo é do mestre.
        const legacy = { ...contribution, relations: [id(2)], ties: undefined }
        expect(withdraw(entry([{ entryId: id(2), label: "persegue" }]), legacy).relations).toEqual([])
        expect(withdraw(entry([{ entryId: id(2), label: "persegue", type: "debt" }]), legacy).relations).toHaveLength(1)
        const joined = joinContributions(contribution, contribute(old, add([{ entryId: id(3), label: "" }])).contribution)
        expect(joined.ties).toHaveLength(2)
    })
})
