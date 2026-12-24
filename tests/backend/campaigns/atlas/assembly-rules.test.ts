import { describe, expect, it, vi } from "vitest"
import { decideParents, foundIn, matchLabels, placedParent, toImage, type Claim, type LabelTarget, type MapLabel } from "@/features/campaigns/atlas/assembly"
import { pagesAnswerSchema, placesAnswerSchema } from "@/features/campaigns/atlas/assembly-schema"
import { parseReading } from "@/features/campaigns/server/atlas/assembly/vision"
import { plannedStops } from "@/features/campaigns/server/atlas/assembly/itinerary"
import { add, P, plan } from "../plan/build"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)

const TEXTS = {
    baia: "Baía da Espada. Contém Phandalin.",
    phandalin: "Phandalin. Fica na Baía da Espada.",
    taverna: "Estalagem Stonehill. Fica em Phandalin.",
    caverna: "Wave Echo Cave. A um dia de viagem de Phandalin.",
    gemeas: "Twin Pools Cave. Leva a Wave Echo Cave.",
    portal: "Santuário. Destino do portal de Wave Echo Cave.",
}
const texts = new Map(Object.entries(TEXTS))
const claim = (to: string, type: Claim["type"], quote: string): Claim => ({ to, type, quote })
const decide = (claims: Record<string, Claim[]>, ...tops: string[]) => decideParents(new Map(Object.entries(claims)), texts, new Set(tops))

describe("quem contém cada lugar", () => {
    it("“fica em”, “contém” e “dentro de” aninham; caminho, distância e portal, não", () => {
        const found = decide({
            baia: [claim("phandalin", "contains", "Contém Phandalin")],
            taverna: [claim("phandalin", "inside", "Fica em Phandalin")],
            caverna: [claim("phandalin", "near", "A um dia de viagem de Phandalin")],
            gemeas: [claim("caverna", "path", "Leva a Wave Echo Cave")],
            portal: [claim("caverna", "portal", "Destino do portal de Wave Echo Cave")],
        })
        expect(Object.fromEntries([...found].map(([id, { parent }]) => [id, parent]))).toEqual({ baia: null, phandalin: "baia", taverna: "phandalin", caverna: null, gemeas: null, portal: null })
        // Ligação não é posição: sem quem o contenha, o lugar fica no topo e pede a conferência do mestre.
        for (const id of ["caverna", "gemeas", "portal"]) expect(found.get(id)!.doubt).toEqual({ reason: "unplaced", options: [] })
    })

    it("no topo, só quem o texto diz ser o nível mais alto está resolvido; sem vínculo nenhum, é dúvida", () => {
        const found = decide({ baia: [], caverna: [] }, "baia")
        expect(found.get("baia")).toEqual({ parent: null, doubt: null })
        expect(found.get("caverna")).toEqual({ parent: null, doubt: { reason: "unplaced", options: [] } })
    })

    it("um trecho que não está no texto vira dúvida, e um código inventado não vale nada", () => {
        const found = decide({ caverna: [claim("phandalin", "inside", "Fica dentro de Phandalin"), claim("nenhum", "inside", "Wave Echo Cave")] })
        expect(found.get("caverna")).toEqual({ parent: null, doubt: { reason: "uncertain", options: ["phandalin"] } })
        expect(foundIn(TEXTS.taverna, "fica em PHANDALIN")).toBe(true)
        expect(foundIn(TEXTS.taverna, "em")).toBe(false)
    })

    it("entre a cidade e a região dela, vale a cidade; dois lugares separados são ambíguos", () => {
        const inside = [claim("phandalin", "inside", "Fica em Phandalin"), claim("baia", "inside", "Estalagem Stonehill")]
        expect(decide({ phandalin: [claim("baia", "inside", "Fica na Baía da Espada")], taverna: inside }).get("taverna")).toEqual({ parent: "phandalin", doubt: null })
        expect(decide({ taverna: inside }).get("taverna")).toEqual({ parent: null, doubt: { reason: "ambiguous", options: ["phandalin", "baia"] } })
    })

    it("um círculo deixa os lugares no topo, com aviso", () => {
        const found = decide({ phandalin: [claim("baia", "inside", "Fica na Baía da Espada")], baia: [claim("phandalin", "inside", "Baía da Espada")] })
        for (const id of ["phandalin", "baia"]) expect(found.get(id)).toMatchObject({ parent: null, doubt: { reason: "cycle" } })
        const placed = new Map([...found].map(([id, row]) => [id, row]))
        expect(placedParent("phandalin", placed, () => true)).toBeNull()
    })

    it("o mapa de uma região só situa quem o texto não situa", () => {
        const seen: Claim = { to: "baia", type: "inside", quote: "", map: true }
        expect(decide({ caverna: [seen] }).get("caverna")!.parent).toBe("baia")
        expect(decide({ taverna: [claim("phandalin", "inside", "Fica em Phandalin"), seen] }).get("taverna")!.parent).toBe("phandalin")
    })

    it("sem o lugar do meio no atlas, o filho sobe para o próximo", () => {
        const found = decide({ phandalin: [claim("baia", "inside", "Fica na Baía da Espada")], taverna: [claim("phandalin", "inside", "Fica em Phandalin")] })
        expect(placedParent("taverna", found, (id) => id !== "phandalin")).toBe("baia")
    })
})

describe("nomes e números do mapa", () => {
    const label = (text: string, sure = true): MapLabel => ({ text, x: 0.5, y: 0.5, sure, exact: true })
    const target = (id: string, name: string, over: Partial<LabelTarget> = {}): LabelTarget => ({ id, names: [name], number: "", inside: false, ...over })
    const certain = (labels: MapLabel[], targets: LabelTarget[]) => Object.fromEntries([...matchLabels(labels, targets)].map(([id, match]) => [id, match.certain]))

    it("o nome inteiro uma única vez é certo; leitura duvidosa, nome repetido ou parecido, não", () => {
        expect(certain([label("PHANDALIN"), label("Neverwinter", false)], [target("a", "Phandalin"), target("b", "Neverwinter")])).toEqual({ a: true, b: false })
        expect(certain([label("Phandalin"), label("Phandalin")], [target("a", "Phandalin")])).toEqual({ a: false })
        expect(certain([label("Thundertree Ruins")], [target("a", "Vila de Thundertree")])).toEqual({ a: false })
        expect(certain([label("Cave")], [target("a", "Wave Echo Cave"), target("b", "Twin Pools Cave")])).toEqual({})
    })

    it("o número da sala só vale dentro do lugar deste mapa", () => {
        const rooms = [target("a", "Sala do trono", { number: "4", inside: true }), target("b", "Cela", { number: "4" })]
        expect(certain([label("4")], rooms)).toEqual({ a: true })
        expect(certain([label("4. Sala do trono")], [target("a", "Sala do trono")])).toEqual({ a: true })
    })

    it("o ponto acompanha o recorte e o giro, e fora da imagem não existe", () => {
        const area = { x: 0.1, y: 0.2, w: 0.5, h: 0.5 }
        expect(toImage({ x: 0.35, y: 0.45 }, { rotation: 0, area }, { width: 1000, height: 400 })).toEqual({ x: 500, y: 200 })
        expect(toImage({ x: 0.05, y: 0.45 }, { rotation: 0, area }, { width: 1000, height: 400 })).toBeNull()
        expect(toImage({ x: 0.25, y: 0 }, { rotation: 90, area: { x: 0, y: 0, w: 1, h: 1 } }, { width: 400, height: 1000 })).toEqual({ x: 400, y: 250 })
    })
})

describe("respostas da IA", () => {
    it("um item fora do formato é descartado sem perder os outros; sem a lista, é inválida", () => {
        const read = placesAnswerSchema.parse({ places: [{ code: "L1", level: "galaxia", links: [{ to: "L2", type: "talvez", quote: "x" }, 7] }, "lixo"] })
        expect(read).toEqual({ places: [{ code: "L1", level: null, number: "", top: "", links: [{ to: "L2", type: "unsure", quote: "x" }] }], scenes: [] })
        expect(placesAnswerSchema.safeParse({}).success).toBe(false)
        expect(pagesAnswerSchema.parse({ pages: [{ code: "P1" }] }).pages[0]).toMatchObject({ place: null, name: "", sure: false })
    })

    it("a leitura vira frações da página, e só o ponto que a IA apontou dentro dela é uma posição", () => {
        const read = parseReading('```json\n{"map":[900,100,100,900],"labels":[{"text":"A","area":[200,200,400,400],"point":null,"sure":true},{"text":"B","area":null,"point":null,"sure":true},{"text":"C","area":[1,2],"point":[5000,1],"sure":true},{"text":"D","area":[10,10,30,30],"point":[-20,500],"sure":true},{"text":"E","area":null,"point":[0,1000],"sure":true}]}\n```')
        expect(read.area).toEqual({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 })
        expect(read.labels).toEqual([
            { text: "A", x: 0.3, y: 0.3, sure: true, exact: false },
            { text: "B", x: -1, y: -1, sure: true, exact: false },
            { text: "C", x: -1, y: -1, sure: true, exact: false },
            { text: "D", x: 0.02, y: 0.02, sure: true, exact: false },
            { text: "E", x: 0, y: 1, sure: true, exact: true },
        ])
        expect(() => parseReading("não sei")).toThrow()
    })
})

describe("itinerário", () => {
    it("segue o roteiro, usa o palpite só na cena sem lugar e junta paradas seguidas iguais", () => {
        const content = plan(add("Capítulo", "chapter"), add("Noite", "session", "Capítulo"), add("Chegada", "scene", "Noite"), add("Briga", "scene", "Noite"), add("Fuga", "scene", "Noite"))
        const at = (name: string) => content.nodes.find((node) => node.id === P(name))!
        const guess = new Map([[at("Chegada").id, "cidade"], [at("Briga").id, "cidade"], [at("Fuga").id, "caverna"]])
        expect(plannedStops(content, () => true, guess).map((stop) => [stop.entryId, stop.reason])).toEqual([["cidade", "Chegada"], ["caverna", "Fuga"]])
        expect(plannedStops(content, (id) => id !== "cidade", guess).map((stop) => stop.entryId)).toEqual(["caverna"])
    })
})
