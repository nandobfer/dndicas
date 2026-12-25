import { describe, expect, it } from "vitest"
import sharp from "sharp"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { Environment } from "@/features/campaigns/battlemaps/environment"
import { append, compilePlan, frame } from "@/features/campaigns/battlemaps/geometry"
import { layout, setup, type Draft } from "@/features/campaigns/battlemaps/schema"
import { readOpenPlan } from "@/features/campaigns/battlemaps/open-plan"
import { validate } from "@/features/campaigns/battlemaps/validation"
import { compare } from "@/features/campaigns/battlemaps/alignment"
import { describe as adjust } from "@/features/campaigns/server/battlemaps/service"
import { dimensions, normalize, reference } from "@/features/campaigns/server/battlemaps/artwork"
import { readPlan } from "@/features/campaigns/battlemaps/plan-v2"
import { imagePrompt, planInstructions, planPrompt } from "@/features/campaigns/server/battlemaps/prompts"
import { sweepToken } from "@/features/campaigns/barriers/collision"
import { resolveBlockingSegments } from "@/features/campaigns/barriers/geometry"

const S = 70
const lists = { paths: [], features: [], solids: [], rooms: [], openings: [] }
function draft(environment: Environment, columns: number, rows: number, answer: object, text = { name: "Mapa", description: "Um lugar" }): Draft {
    const plan = environment === "outdoor" || environment === "mixed" ? readOpenPlan({ ...lists, ...answer }, environment, columns, rows) : { ...layout.parse(answer), environment }
    return {
        id: "d",
        revision: 1,
        settings: { ...text, style: "", environment, columns, rows, distance: 1.5, unit: "m" },
        upload: false,
        grid: initialGrid,
        width: S * columns,
        height: S * rows,
        current: { graph: compilePlan(plan, initialGrid, columns, rows), plan, checked: false, lights: [], issues: [], rejected: [], resolved: [] },
    }
}
const cell = (x: number, y: number) => ({ x: (x + 0.5) * S, y: (y + 0.5) * S })
const blocked = (d: Draft, from: [number, number], to: [number, number]) =>
    sweepToken({ size: { width: 1, height: 1 }, circle: true, rotation: 0, position: cell(...from) }, cell(...from), cell(...to), S, resolveBlockingSegments(d.current.graph))
const pixel = async (bytes: Buffer, x: number, y: number) => [...(await sharp(bytes).removeAlpha().extract({ left: Math.round(x), top: Math.round(y), width: 1, height: 1 }).raw().toBuffer())]
/** A IA que segue a posição escrita no pedido, em porcentagem da imagem inteira. */
const placed = (prompt: string, name: string) => new RegExp(`${name} \\(([\\d.]+)% da largura, ([\\d.]+)% da altura\\)`).exec(prompt)!.slice(1).map((value) => Number(value) / 100)
const GREEN = [0x7f, 0x9a, 0x5b],
    OCHRE = [0xc3, 0x9a, 0x5f]

const square = {
    paths: [{ name: "rua da vila", width: 2, points: [{ x: 0, y: 8 }, { x: 14, y: 8 }] }],
    features: [{ name: "quadro de avisos", kind: "object", x: 6, y: 3, w: 2, h: 1 }],
}
const road = {
    paths: [{ name: "estrada de terra", width: 2, points: [{ x: 0, y: 3.5 }, { x: 8, y: 2 }, { x: 15, y: 2 }] }],
    // A cervejaria desenhada em cima da estrada: o caminho abre passagem.
    solids: [{ name: "fachada da cervejaria", kind: "building", x: 12, y: 0, w: 3, h: 3 }],
}
const yard = {
    rooms: [{ name: "estábulo", x: 6, y: 1, w: 4, h: 4 }],
    openings: [{ axis: "x", x: 7, y: 5, width: 2, kind: "door" }],
}

describe("praça", () => {
    const d = draft("outdoor", 14, 10, square)
    it("mantém o quadro de avisos e não cria parede nem porta", () => {
        expect(d.current.plan?.features).toMatchObject([{ name: "quadro de avisos", x: 6, y: 3 }])
        expect(d.current.graph).toMatchObject({ walls: [], doors: [] })
        expect(validate(d, d.current)).toBeUndefined()
        expect(blocked(d, [0, 3], [13, 3])).toBe(false)
    })
    it("descarta salas e portas que a IA insistir em devolver, sem perder a geração", () => {
        const insisted = draft("outdoor", 14, 10, { ...square, ...yard })
        expect(insisted.current.plan).toMatchObject({ rooms: [], openings: [] })
        expect(insisted.current.graph.walls).toEqual([])
    })
    it.each(["outdoor", "mixed"] as const)("%s: exige as listas da planta, mas aceita todas vazias", (environment) => {
        expect(() => readOpenPlan({ error: "não consegui montar a planta" }, environment, 14, 10)).toThrow()
        for (const missing of environment === "mixed" ? Object.keys(lists) : ["paths", "features", "solids"]) expect(() => readOpenPlan({ ...lists, [missing]: undefined }, environment, 14, 10), missing).toThrow()
        expect(readOpenPlan(lists, environment, 14, 10)).toMatchObject({ ...lists, environment })
    })
    it("não vira pendência por não haver paredes; o porão, sim", () => {
        const none = { grid: false, walls: [] }
        expect(compare(d, none, () => true)).toEqual([])
        const cellar = draft("underground", 14, 10, { rooms: [{ name: "porão", x: 0, y: 0, w: 14, h: 10 }], openings: [{ axis: "x", x: 0, y: 0, width: 2, kind: "entry" }], lights: [] })
        cellar.current.graph = { ...cellar.current.graph, walls: [], doors: [], vertices: [] }
        expect(compare(cellar, none, () => true).map((i) => i.key)).toEqual(["empty"])
    })
    it("a referência é terreno até a borda, com rua e quadro", async () => {
        const image = await reference(d, "1:1")
        const { width = 0, height = 0 } = await sharp(image).metadata()
        for (const [x, y] of [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]] as const) expect(await pixel(image, x, y)).toEqual(GREEN)
        const own = await reference(d)
        expect(await pixel(own, 1 * S, 8 * S)).toEqual(OCHRE)
        expect(await pixel(own, 7 * S, 3.5 * S)).toEqual([0x8a, 0x5a, 0x2b])
    })
    it("o reforço de paredes não muda uma arte sem paredes", async () => {
        const bytes = await reference(d, "1:1")
        const plain = await normalize(d, "1:1", bytes)
        expect(Buffer.compare(plain, await normalize({ ...d, settings: { ...d.settings, controlled: true } }, "1:1", bytes))).toBe(0)
    })
})

describe("estrada de 15 × 5", () => {
    const d = draft("outdoor", 15, 5, road)
    it("um token percorre o caminho de ponta a ponta, mesmo com a construção desenhada sobre ele", () => {
        const steps: [number, number][] = [[0, 3], [4, 2], [7, 1], [14, 1]]
        for (const [i, to] of steps.entries()) if (i) expect(blocked(d, steps[i - 1], to), String(to)).toBe(false)
        expect(validate(d, d.current)).toBeUndefined()
    })
    it("só o que sobra da construção bloqueia, e a borda do mapa não vira parede", () => {
        expect(d.current.graph.doors).toEqual([])
        expect(d.current.graph.walls.length).toBeGreaterThan(0)
        for (const v of d.current.graph.vertices) expect(v.x).toBeGreaterThanOrEqual(12 * S)
        const on = Object.fromEntries(d.current.graph.vertices.map((v) => [v.id, v]))
        for (const w of d.current.graph.walls) for (const [axis, end] of [["x", 15 * S], ["y", 0]] as const) expect(on[w.a][axis] === end && on[w.b][axis] === end).toBe(false)
    })
    it("um caminho que termina na fachada não abre a construção", () => {
        const closed = draft("outdoor", 15, 5, { paths: [{ name: "trilha", width: 1, points: [{ x: 0, y: 2.5 }, { x: 12, y: 2.5 }] }], solids: [{ name: "cervejaria", kind: "building", x: 12, y: 0, w: 3, h: 5 }] })
        expect(blocked(closed, [11, 2], [13, 2])).toBe(true)
        expect(blocked(closed, [0, 2], [11, 2])).toBe(false)
    })
    it("sólidos vizinhos formam um bloco só e o rochedo não é desenhado como alvenaria", async () => {
        const pair = draft("outdoor", 15, 5, { solids: [{ name: "a", kind: "building", x: 2, y: 1, w: 2, h: 2 }, { name: "b", kind: "wall", x: 4, y: 1, w: 2, h: 2 }] })
        expect(pair.current.graph.walls).toHaveLength(4)
        const rock = draft("outdoor", 15, 5, { solids: [{ name: "rochedo", kind: "rock", x: 2, y: 1, w: 2, h: 2 }] })
        expect(rock.current.graph.walls).toHaveLength(4)
        expect(blocked(rock, [0, 1], [5, 1])).toBe(true)
        const masonry = [0x17, 0x14, 0x13]
        expect(await pixel(await reference(pair), 2 * S, 2 * S)).toEqual(masonry)
        expect(await pixel(await reference(rock), 2 * S - 2, 2 * S)).toEqual(GREEN)
    })
    it("referência, pedido e recorte concordam sobre a faixa jogável da imagem 3:2", async () => {
        const board = draft("outdoor", 15, 5, { features: [{ name: "quadro", kind: "object", x: 3, y: 0, w: 1, h: 1 }], solids: [{ name: "rochedo", kind: "rock", x: 10, y: 4, w: 1, h: 1 }] })
        const { width, height } = dimensions("3:2"),
            prompt = imagePrompt(board, "3:2"),
            sent = await reference(board, "3:2")
        expect([width, height]).toEqual([1536, 1024])
        // A grade ocupa 1530 × 510 no meio da imagem.
        expect(prompt).toContain("de 0.195% a 99.805% da largura e de 25.098% a 74.902% da altura da imagem inteira")
        const at = Object.fromEntries(["quadro", "rochedo"].map((name) => [name, placed(prompt, name)]))
        expect(await pixel(sent, at.quadro[0] * width, at.quadro[1] * height)).toEqual([0x8a, 0x5a, 0x2b])
        expect(await pixel(sent, at.rochedo[0] * width, at.rochedo[1] * height)).toEqual([0x77, 0x73, 0x6c])
        // Uma arte pintada exatamente onde o pedido mandou fica na casa certa depois do recorte.
        const marks = Object.values(at).map(([x, y]) => `<circle cx="${x * width}" cy="${y * height}" r="25" fill="#ff0000"/>`)
        const art = await normalize(board, "3:2", await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#00ff00"/>${marks.join("")}</svg>`)).png().toBuffer())
        for (const [x, y] of [[3, 0], [10, 4]] as const) {
            const [red, green] = await pixel(art, cell(x, y).x, cell(x, y).y)
            expect(red).toBeGreaterThan(200)
            expect(green).toBeLessThan(60)
        }
    })
    it.each([
        [120, 2],
        [2, 120],
    ])("grade de %i × %i: elementos em células vizinhas têm posições próprias, cada uma na sua célula", async (columns, rows) => {
        const along = (i: number) => (columns > rows ? { x: i, y: 0 } : { x: 0, y: i })
        const board = draft("outdoor", columns, rows, { features: Array.from({ length: 20 }, (_, i) => ({ name: `marco ${i}`, kind: "object", ...along(i), w: 1, h: 1 })) })
        const { width, height } = dimensions("3:2"),
            prompt = imagePrompt(board, "3:2"),
            { left, top, size } = frame(columns, rows, { width, height })
        for (let i = 0; i < 20; i++) {
            const [x, y] = placed(prompt, `marco ${i}`)
            expect([Math.floor((x * width - left) / size), Math.floor((y * height - top) / size)]).toEqual(Object.values(along(i)))
        }
    })
    // Distância de cada centro à divisa, em células. 0,0005 é o menor passo que a referência desenha.
    it.each(([[120, 2], [2, 120], [120, 120]] as const).flatMap(([columns, rows]) => (["3:2", "1:1", "9:16"] as const).flatMap((ratio) => [0.05, 0.006, 0.0005].map((gap) => [columns, rows, ratio, gap] as const))))(
        "grade de %i × %i em %s: elementos fracionários a %f célula de uma divisa, um de cada lado, não caem no mesmo ponto",
        (columns, rows, ratio, gap) => {
            const wide = columns > rows,
                { width, height } = dimensions(ratio),
                { left, top, size } = frame(columns, rows, { width, height })
            // Cada marco encosta na divisa ou quase, sem atravessá-la.
            const half = gap === 0.006 ? 0.005 : gap
            const marks = Array.from({ length: 90 }, (_, i) => i + 1).flatMap((edge) => [edge - gap, edge + gap].map((center, side) => ({ name: `marco ${edge}${"ab"[side]}`, center, cell: edge - 1 + side })))
            const board = draft("outdoor", columns, rows, { features: marks.map(({ name, center }) => ({ name, kind: "object", ...(wide ? { x: center - half, y: 0.4 } : { x: 0.4, y: center - half }), w: 2 * half, h: 2 * half })) })
            const prompt = imagePrompt(board, ratio)
            for (const { name, cell: own } of marks) {
                const [x, y] = placed(prompt, name)
                expect(Math.floor(wide ? (x * width - left) / size : (y * height - top) / size), name).toBe(own)
            }
        },
    )
    it("recorta o que sai do mapa em vez de perder a planta", () => {
        const cut = draft("outdoor", 15, 5, { solids: [{ name: "celeiro", kind: "celeiro", x: 13.4, y: -2, w: 9, h: 4 }, { name: "longe", kind: "building", x: 40, y: 0, w: 2, h: 2 }], lights: [{ x: 90, y: 1, range: 3, description: "farol" }, { x: 1 }] })
        expect(cut.current.plan?.solids).toEqual([{ name: "celeiro", kind: "building", x: 13, y: 0, w: 2, h: 2 }])
        expect(cut.current.plan?.lights).toEqual([])
    })
})

describe("pátio misto", () => {
    it("só a construção gera paredes, e a porta liga ao terreno", () => {
        const d = draft("mixed", 14, 10, yard)
        expect(validate(d, d.current)).toBeUndefined()
        expect(d.current.graph.doors).toHaveLength(1)
        for (const { x, y } of d.current.graph.vertices) expect([x >= 6 * S, x <= 10 * S, y >= S, y <= 5 * S]).toEqual([true, true, true, true])
        expect(blocked(d, [0, 7], [13, 7])).toBe(false)
        expect(blocked(d, [7, 7], [7, 3])).toBe(true)
        d.current.graph.doors[0].open = true
        expect(blocked(d, [7, 7], [7, 3])).toBe(false)
    })
    it("recusa construção sem acesso e porta fechada à mão", () => {
        const sealed = draft("mixed", 14, 10, { rooms: yard.rooms })
        expect(validate(sealed, sealed.current)).toMatch(/a partir do terreno/)
        const d = draft("mixed", 14, 10, yard)
        d.current.graph.doors = []
        expect(validate(d, d.current)).toMatch(/a partir do terreno/)
    })
    it("recusa salas sobrepostas e porta no meio do terreno", () => {
        expect(() => draft("mixed", 14, 10, { ...yard, rooms: [...yard.rooms, yard.rooms[0]] })).toThrow()
        expect(() => draft("mixed", 14, 10, { ...yard, openings: [{ axis: "x", x: 1, y: 8, width: 1, kind: "door" }] })).toThrow()
    })
})

it("porão continua com salas, paredes e portas editáveis", () => {
    const answer = {
        rooms: [{ name: "porão", x: 0, y: 0, w: 8, h: 6 }, { name: "adega", x: 8, y: 0, w: 4, h: 6 }],
        openings: [{ axis: "x", x: 2, y: 0, width: 2, kind: "entry" }, { axis: "y", x: 8, y: 2, width: 2, kind: "door" }],
        lights: [],
    }
    const d = draft("underground", 12, 6, answer)
    expect(validate(d, d.current)).toBeUndefined()
    const shape = (g: Draft["current"]["graph"]) => [g.walls.length, g.doors.length, g.vertices.map(({ x, y }) => [x, y])]
    expect(shape(d.current.graph)).toEqual(shape(compilePlan(layout.parse(answer), initialGrid, 12, 6)))
    append(d.current.graph, { a: { x: 2 * S, y: 3 * S }, b: { x: 4 * S, y: 3 * S } })
    expect(validate(d, d.current)).toBeUndefined()
})

describe("pedidos à IA", () => {
    const text = { name: "A estrada até a cervejaria", description: "Estrada de terra por uma colina baixa" }
    it.each([
        ["outdoor", 15, 5, road, "Exterior"],
        ["mixed", 14, 10, yard, "Misto"],
    ] as const)("%s: ambiente e texto confirmados vão nas duas gerações, sem o nome do mapa", (environment, columns, rows, answer, label) => {
        const d = draft(environment, columns, rows, answer, text)
        expect(planPrompt(d)).toContain(text.description)
        expect(planPrompt(d)).toContain(label)
        expect(planPrompt(d)).not.toContain("cervejaria")
        expect(planPrompt(d)).not.toContain("Todos os ambientes devem conectar")
        expect(planInstructions(d)).toContain(`${label} e prevalece`)
        const image = imagePrompt(d, "3:2")
        expect(image).toContain(text.description)
        expect(image).toContain("até a borda")
        expect(image).not.toContain("Preserve exatamente as margens, pisos, paredes")
    })
    it("exterior proíbe salas e paredes de contorno e situa cada elemento", () => {
        const prompt = imagePrompt(draft("outdoor", 14, 10, square), "3:2")
        expect(prompt).toContain("não desenhe salas, interiores, porões")
        expect(prompt).toContain("quadro de avisos (50% da largura, 35.059% da altura)")
    })
    it.each(["outdoor", "mixed"] as const)("%s: a arte cobre o telhado e deixa a ruína aberta (DND-162)", (environment) => {
        const d = draft("outdoor", 14, 10, square)
        const pedido = (...solids: object[]) => {
            const lists = { paths: [], features: [], solids, ...(environment === "mixed" ? { floors: [{ shape: "rect", name: "Estábulo", x: 1, y: 6, w: 3, h: 3 }], accesses: [{ kind: "door", x: 2.5, y: 6, width: 1 }] } : {}) }
            d.settings.environment = environment
            d.current.plan = readPlan(lists, environment, 14, 10)
            return imagePrompt(d, "3:2")
        }
        const barn = { shape: "rect", kind: "building", name: "Celeiro", x: 1, y: 1, w: 3, h: 3 },
            ruin = { ...barn, name: "Ruína", x: 6, seeThrough: false },
            rock = { ...barn, name: "Rochedo", kind: "rock", x: 11, w: 2 }
        const list = (prompt: string, title: string) => prompt.split(". ").find((row) => row.startsWith(title)) ?? ""
        const both = pedido(barn, ruin, rock)
        expect(both).toContain("com telhado, exceto as listadas como sem telhado.")
        for (const [title, name] of [["Construções vistas pelo telhado", "Celeiro"], ["Construções sem telhado", "Ruína"], ["Obstáculos sólidos", "Rochedo"]] as const)
            expect(["Celeiro", "Ruína", "Rochedo"].filter((row) => list(both, title).includes(row)), title).toEqual([name])
        expect(list(both, "Construções sem telhado")).toContain("nunca as cubra")
        const roofs = pedido(barn, rock)
        expect(roofs).toContain("com telhado.")
        expect(roofs).not.toMatch(/Construções sem telhado|exceto/)
    })
    it("subterrâneo aceita piso contínuo e formas naturais, e interior continua com salas retas por padrão", () => {
        const d = draft("outdoor", 14, 10, square)
        d.settings.environment = "underground"
        expect(planPrompt(d)).toContain("piso contínuo no mesmo group, sem paredes internas nem portas inventadas")
        expect(planPrompt(d)).toContain("Todo piso se liga a pelo menos um acesso")
        delete d.settings.environment
        expect(planPrompt(d)).toContain("Interior")
        expect(planPrompt(d)).toContain("Salas retas são o normal")
        for (const environment of ["indoor", "underground", "mixed", "outdoor"] as const) {
            d.settings.environment = environment
            expect(planPrompt(d)).not.toMatch(/células inteiras|"rooms"|"openings"/)
        }
    })
})

it("ajustar o pedido guarda o que gerou a planta e não toca no resto", () => {
    const d = draft("outdoor", 14, 10, square),
        before = structuredClone(d.current)
    adjust(d, { description: "Praça com chafariz", style: "chuva", environment: "mixed" })
    expect(d.settings).toMatchObject({ name: "Mapa", description: "Praça com chafariz", style: "chuva", environment: "mixed", columns: 14 })
    adjust(d, { description: "Outra", style: "", environment: "mixed" })
    expect(d.planned).toEqual({ description: "Um lugar", style: "" })
    expect(d.current).toEqual(before)
    expect(() => adjust(d, { description: "", style: "", environment: "mixed" })).toThrow()
    expect(() => adjust({ ...d, upload: true }, { description: "x", style: "", environment: "indoor" })).toThrow()
    // Rascunhos anteriores não têm ambiente.
    expect(setup.safeParse({ name: "a", description: "b", style: "", columns: 8, rows: 8, distance: 1.5, unit: "m" }).success).toBe(true)
})
