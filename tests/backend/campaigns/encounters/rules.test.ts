import { randomUUID } from "node:crypto"
import { describe, expect, it } from "vitest"
import { spatialIndex } from "@/features/campaigns/barriers/collision"
import { assess, partyBudget, rate, suggest } from "@/features/campaigns/encounters/difficulty"
import { dueWaves, editPlan, emptyPlan, entered, formation, inWave, stageOf, type EditContext } from "@/features/campaigns/encounters/lineup"
import { checkPlacement, clearLine, footprint, isProblem, landings, spread, type Piece } from "@/features/campaigns/encounters/placement"
import type { Area } from "@/features/campaigns/encounters/schema"
import type { Hero, Unit } from "@/features/campaigns/encounters/types"
import { initialGrid } from "@/features/campaigns/maps/schema"

const hero = (level: number | null, over: Partial<Hero> = {}): Hero => ({ characterId: "a".repeat(24), name: "Lia", owner: "Ana", level, out: false, hp: { current: 10, max: 10 }, exhaustion: 0, conditions: [], position: null, size: 1, tokenId: null, draftId: null, elsewhere: false, ...over })
const CAST = "11111111-1111-4111-8111-111111111111"
const unit = (slot: number, xp: number | null = 50, over: Partial<Unit> = {}): Unit => ({ key: `${CAST}:${slot}`, castId: CAST, slot, name: "Goblin", npcId: String(slot).padStart(24, "b"), listed: true, out: false, waveId: null, side: "enemy", hidden: false, position: null, size: 1, kin: "monster:goblin", cr: xp === null ? null : "1/4", xp, hp: { current: 7, max: 7 }, conditions: [], lit: false, tokenId: null, draftId: null, veiled: false, elsewhere: false, ...over })
const units = (count: number, xp = 50, over: Partial<Unit> = {}) => Array.from({ length: count }, (_, i) => unit(i + 1, xp, over))

describe("dificuldade (SRD 5.2.1)", () => {
    it("reproduz os exemplos da regra", () => {
        expect(partyBudget([1, 1, 1, 1])).toEqual({ low: 200, moderate: 300, high: 400 })
        expect(partyBudget([3, 3, 3, 3, 3]).moderate).toBe(1125)
        expect(partyBudget([20])).toEqual({ low: 6400, moderate: 13200, high: 22000 })
    })
    it.each([[99, "below"], [100, "low"], [200, "low"], [201, "moderate"], [300, "moderate"], [301, "high"], [400, "high"], [401, "above"]] as const)("com 4 personagens de nível 1, %i XP é %s", (xp, rating) => {
        expect(rate(xp, partyBudget([1, 1, 1, 1]))).toBe(rating)
    })
    it("não conta aliado, neutro, quem ficou fora nem quem saiu do roteiro", () => {
        const rows = [unit(1), unit(2, 50, { side: "ally" }), unit(3, 50, { side: "neutral" }), unit(4, 50, { out: true }), unit(5, 50, { listed: false })]
        const { stages, counted } = assess(rows, [hero(1)], [], "neutral")
        expect(stages).toMatchObject([{ xp: 50, enemies: 1, rating: "low" }])
        expect(counted.outside.map((row) => row.slot)).toEqual([2, 3])
    })
    it("soma os reforços na ordem em que entram", () => {
        const wave = randomUUID()
        const { stages } = assess([...units(4), unit(5, 200, { waveId: wave })], [1, 1, 1, 1].map((level) => hero(level)), [{ id: wave }], "neutral")
        expect(stages.map((row) => [row.waveId, row.xp, row.rating])).toEqual([[null, 200, "low"], [wave, 400, "high"]])
    })
    it("o terreno muda a leitura em um grau, sem mudar a conta", () => {
        const party = [1, 1, 1, 1].map((level) => hero(level))
        const at = (terrain: "party" | "neutral" | "enemies") => assess(units(6), party, [], terrain).stages[0]!
        expect([at("party"), at("neutral"), at("enemies")].map((row) => [row.rating, row.adjusted])).toEqual([["moderate", "low"], ["moderate", "moderate"], ["moderate", "high"]])
    })
    it("a ficha citada em duas linhas conta uma vez, no primeiro momento em que entra", () => {
        const npcId = "c".repeat(24), wave = randomUUID()
        const twice = [unit(1, 50, { npcId }), unit(2, 50, { npcId })]
        const { stages, counted } = assess(twice, [hero(1)], [], "neutral")
        expect(stages).toMatchObject([{ xp: 50, enemies: 1, rating: "low" }])
        expect(counted.repeated).toEqual(["Goblin"])
        // O reforço repetido não soma de novo: ele já está na mesa desde o início.
        const later = [unit(1, 50, { npcId, waveId: wave }), unit(2, 50, { npcId })]
        expect(assess(later, [hero(1)], [{ id: wave }], "neutral").stages.map((row) => row.xp)).toEqual([50, 50])
        expect([formation(later, [{ id: wave }]).map((row) => row.slot), inWave(later, [{ id: wave }], wave)]).toEqual([[2], []])
        // Sem ficha ainda não dá para saber se é a mesma: cada uma conta.
        expect(assess([unit(1, null, { npcId: null }), unit(2, null, { npcId: null })], [hero(1)], [], "neutral").stages[0]!.enemies).toBe(2)
        // Tirar a repetida tira as duas linhas; sobra o que a sugestão anuncia.
        const three = [...twice, unit(3), unit(4)]
        const plan = suggest(three, assess(three, [hero(1)], [], "neutral"), "high")!
        expect(plan).toMatchObject({ kind: "out", xp: 100, rating: "high" })
        const after = three.map((row) => (plan.keys.includes(row.key) ? { ...row, out: true } : row))
        expect(assess(after, [hero(1)], [], "neutral").stages[0]).toMatchObject({ xp: 100, adjusted: "high" })
    })
    it("a sugestão usa a faixa que a tela mostra, com o terreno", () => {
        const read = (rows: Unit[], terrain: "party" | "enemies") => assess(rows, [hero(1)], [], terrain)
        // 100 XP para um personagem de nível 1 é Alta; com o terreno a favor do grupo, já é a Moderada pedida.
        expect(read(units(2), "party").stages[0]!.adjusted).toBe("moderate")
        expect(suggest(units(2), read(units(2), "party"), "moderate")).toBeNull()
        // Contra o grupo, 50 XP já é Moderada: para Moderada sai um, e não nenhum.
        const plan = suggest(units(2), read(units(2), "enemies"), "moderate")!
        expect(plan).toMatchObject({ kind: "out", xp: 50, rating: "moderate" })
        expect(read(units(1), "enemies").stages[0]!.adjusted).toBe(plan.rating)
        // Para subir, traz quantos a leitura ajustada pede.
        const few = [unit(1), unit(2, 50, { out: true })]
        expect(suggest(few, read(few, "party"), "moderate")).toMatchObject({ kind: "in", keys: [`${CAST}:2`], xp: 100, rating: "moderate" })
    })
    it("sem um dado, diz o que falta e trata a conta como mínimo", () => {
        const { stages, gaps, budget } = assess([unit(1), unit(2, null), unit(3, null, { npcId: null, name: "Chefe" })], [hero(1), hero(null, { name: "Bruna" })], [], "neutral")
        expect(stages[0]).toMatchObject({ xp: 50, rating: null, partial: true })
        expect(gaps).toEqual([{ kind: "level", names: ["Bruna"] }, { kind: "sheet", names: ["Chefe"] }, { kind: "cr", names: ["Goblin"] }])
        expect(budget).toMatchObject({ low: 50 })
        expect(assess(units(1), [], [], "neutral")).toMatchObject({ budget: null, gaps: [{ kind: "party" }] })
    })
    it("avisa só do outro lado de cada limite da regra", () => {
        const kinds = (rows: Unit[], party: Hero[]) => assess(rows, party, [], "neutral").warnings.map((row) => row.kind)
        expect(kinds(units(2), [hero(1)])).toEqual([])
        expect(kinds(units(3), [hero(1)])).toEqual(["crowd"])
        expect(kinds([unit(1, 200, { cr: "1" })], [hero(1)])).toEqual([])
        expect(kinds([unit(1, 450, { cr: "2" })], [hero(1)])).toEqual(["strong"])
        const mixed = (count: number) => Array.from({ length: count }, (_, i) => unit(i + 1, 50, { kin: `monster:${i}` }))
        expect(kinds(mixed(3), [hero(1), hero(1)])).toEqual([])
        expect(kinds(mixed(4), [hero(1), hero(1)])).toEqual(["variety"])
        expect(kinds([unit(1)], [hero(1, { hp: { current: 5, max: 10 }, exhaustion: 1, conditions: ["poisoned"] })])).toEqual(["hurt", "tired", "afflicted"])
        expect(kinds([unit(1)], [hero(1, { hp: { current: 6, max: 10 } })])).toEqual([])
        expect(kinds([unit(1)], [hero(1, { hp: { current: 0, max: 10 } })])).toEqual(["down"])
    })
    it("sugere o menor ajuste, sem mexer em nada", () => {
        const party = [1, 1, 1, 1].map((level) => hero(level))
        const rows = units(7)
        const frozen = structuredClone(rows)
        const plan = suggest(rows, assess(rows, party, [], "neutral"), "moderate")
        expect(plan).toMatchObject({ kind: "out", names: [{ name: "Goblin", count: 1 }], xp: 300, rating: "moderate" })
        expect(rows).toEqual(frozen)
        // Para subir, só traz de volta quem o mestre deixou fora.
        const few = [...units(4), unit(5, 50, { out: true }), unit(6, 50, { out: true })]
        expect(suggest(few, assess(few, party, [], "neutral"), "moderate")).toMatchObject({ kind: "in", keys: [`${CAST}:6`], rating: "moderate" })
        expect(suggest(units(4), assess(units(4), party, [], "neutral"), "low")).toBeNull()
        expect(suggest(units(4), assess(units(4), [hero(null)], [], "neutral"), "low")).toBeNull()
    })
})

describe("posições", () => {
    const grid = { ...initialGrid, size: 50 }
    const map = { width: 500, height: 500, grid }
    const piece = (key: string, x: number, y: number, over: Partial<Piece> = {}): Piece => ({ key, name: key, position: { x, y }, size: 1, hero: false, hidden: false, lit: false, ...over })
    const area = (kind: Area["kind"], x: number, y: number): Area => ({ id: randomUUID(), kind, name: "Área", note: "", at: { x, y }, width: 100, height: 100 })
    const wall = (x1: number, y1: number, x2: number, y2: number) => spatialIndex([{ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } }] as never)
    const kinds = (pieces: Piece[], areas: Area[] = [], walls: ReturnType<typeof wall> | null = null) => checkPlacement({ pieces, areas, map, walls }).map((row) => `${row.key}:${row.kind}`)

    it("a primeira e a última casa valem; meia casa para fora, não", () => {
        expect(kinds([piece("a", 25, 25), piece("b", 475, 475)])).toEqual([])
        expect(kinds([piece("a", 0, 25), piece("b", 475, 500)])).toEqual(["a:outside", "a:offgrid", "b:outside", "b:offgrid"])
        expect(kinds([piece("a", -25, 25)])).toEqual(["a:outside"])
        expect(kinds([piece("ogro", 475, 100, { size: 2 })])).toContain("ogro:outside")
        expect(kinds([piece("ogro", 100, 100, { size: 2 })])).toEqual([])
    })
    it("vizinhas não se sobrepõem; na mesma casa ou por cima da grande, sim", () => {
        expect(kinds([piece("a", 25, 25), piece("b", 75, 25), piece("c", 75, 75)])).toEqual([])
        expect(kinds([piece("a", 25, 25), piece("b", 25, 25)])).toEqual(["b:overlap"])
        expect(kinds([piece("ogro", 100, 100, { size: 2 }), piece("a", 75, 75)])).toEqual(["a:overlap"])
    })
    it("o token que já existe ocupa o que mede, com a rotação dele", () => {
        const shape = (width: number, height: number, rotation = 0, circle = false) => ({ size: { width, height }, rotation, circle })
        expect(footprint(shape(1, 3), grid)).toEqual({ width: 1, height: 3 })
        expect(footprint(shape(1, 3, 90), grid)).toEqual({ width: 3, height: 1 })
        expect(footprint(shape(1, 3, 90), { rotation: 90 })).toEqual({ width: 1, height: 3 })
        expect(footprint(shape(2, 2, 45, true), grid)).toEqual({ width: 2, height: 2 })
        const long = (rotation: number) => piece("lança", 125, 125, { size: 3, shape: shape(1, 3, rotation) })
        // Em pé, a lança cobre a casa de cima, e não a do lado; deitada, o contrário.
        expect(kinds([long(0), piece("a", 125, 75), piece("b", 75, 125)])).toEqual(["a:overlap"])
        expect(kinds([long(90), piece("a", 125, 75), piece("b", 75, 125)])).toEqual(["b:overlap"])
        // Girar um token grande no lugar dele não o tira da casa.
        expect(kinds([piece("ogro", 200, 200, { size: 3, shape: shape(2, 2, 45) })])).toEqual([])
    })
    it("a parede é conferida com a elipse do token girado, e não com o círculo que a contém", () => {
        const tilted = (rotation: number, walls: ReturnType<typeof wall>, circle = true) => kinds([piece("lança", 125, 125, { size: 3, shape: { size: { width: 1, height: 3 }, rotation, circle } })], [], walls)
        // Giro de 45°: as pontas ficam em (178, 72) e (72, 178); o lado de (160, 160) está vazio.
        expect(tilted(45, wall(160, 160, 165, 160))).toEqual([])
        expect(tilted(45, wall(170, 70, 175, 85))).toEqual(["lança:wall"])
        expect(tilted(-45, wall(160, 160, 165, 160))).toEqual(["lança:wall"])
        // O canto que só existe na caixa não conta para a elipse.
        expect(tilted(0, wall(145, 60, 155, 60))).toEqual([])
        expect(tilted(0, wall(145, 60, 155, 60), false)).toEqual(["lança:wall"])
    })
    it("encostar na parede vale; ficar em cima dela, não", () => {
        const walls = wall(100, 0, 100, 500)
        expect(kinds([piece("a", 75, 25)], [], walls)).toEqual([])
        expect(kinds([piece("ogro", 100, 100, { size: 2 })], [], walls)).toEqual(["ogro:wall"])
    })
    it("aponta quem está à vista, escondido atrás de parede ou com luz", () => {
        const walls = wall(250, 0, 250, 500)
        const lia = piece("lia", 25, 225, { hero: true })
        expect(kinds([lia, piece("a", 125, 225, { hidden: true })], [], walls)).toEqual(["a:exposed"])
        expect(kinds([lia, piece("a", 425, 225, { hidden: true })], [], walls)).toEqual([])
        expect(kinds([lia, piece("a", 425, 225, { hidden: true, lit: true })], [], walls)).toEqual(["a:lit"])
        expect(kinds([lia, piece("a", 425, 225)], [], walls)).toEqual(["a:blocked"])
        // Sem personagem no mapa, vale a entrada do grupo; sem nenhum dos dois, não há de onde olhar.
        expect(kinds([piece("a", 425, 225)], [area("party", 0, 200)], walls)).toEqual(["a:blocked"])
        expect(kinds([piece("a", 425, 225)], [], walls)).toEqual([])
        expect(clearLine({ x: 0, y: 0 }, { x: 10, y: 0 }, null)).toBe(true)
    })
    it("obstáculo e área de risco são avisos, não problemas", () => {
        const issues = checkPlacement({ pieces: [piece("a", 25, 25)], areas: [area("obstacle", 0, 0), area("hazard", 0, 0)], map, walls: null })
        expect(issues.map((row) => row.kind)).toEqual(["obstacle", "hazard"])
        expect(issues.some(isProblem)).toBe(false)
    })
    it("reúne quem não tem lugar dentro do mapa e sem sobrepor", () => {
        const spots = spread([1, 1, 2, 1], map, { x: 250, y: 250 })
        expect(kinds(spots.map((position, i) => piece(String(i), position.x, position.y, { size: [1, 1, 2, 1][i]! })))).toEqual([])
        expect(spread([1], map, { x: 0, y: 0 })[0]).toEqual({ x: 25, y: 25 })
        expect(spread([], map, { x: 0, y: 0 })).toEqual([])
    })
})

describe("lugar de chegada", () => {
    const grid = { ...initialGrid, size: 50 }
    const map = { width: 500, height: 500, grid }
    const party: Area = { id: randomUUID(), kind: "party", name: "", note: "", at: { x: 0, y: 0 }, width: 100, height: 100 }
    const row = (key: string, position: Unit["position"] = null) => ({ key, size: 1, position })
    it("quem tem lugar fica nele; os outros vão para a entrada deles, sem se sobrepor", () => {
        const spots = landings({ heroes: [row("lia")], foes: [row("a", { x: 425, y: 425 }), row("b")], map, party, entry: null })
        expect(spots.get("a")).toEqual({ x: 425, y: 425 })
        expect(Math.hypot(spots.get("lia")!.x - 50, spots.get("lia")!.y - 50)).toBeLessThan(75)
        expect(Math.hypot(spots.get("b")!.x - 250, spots.get("b")!.y - 250)).toBeLessThan(75)
        const wave = landings({ heroes: [], foes: [row("c"), row("d")], map, party, entry: { x: 400, y: 100 } })
        expect(new Set([...wave.values()].map((spot) => JSON.stringify(spot))).size).toBe(2)
        for (const spot of wave.values()) expect(Math.hypot(spot.x - 400, spot.y - 100)).toBeLessThan(100)
    })
})

describe("plano", () => {
    const [K1, K2] = [`${CAST}:1`, `${CAST}:2`]
    const H = "a".repeat(24)
    const context: EditContext = { names: new Map([[K1, "Goblin 1"], [K2, "Goblin 2"]]), heroes: new Set([H]), mapKey: "mapa-1" }
    const wave = { id: randomUUID(), name: "Guardas", trigger: "O alarme toca.", round: 3, entryId: null }
    const area = (kind: Area["kind"]): Area => ({ id: randomUUID(), kind, name: "", note: "", at: { x: 0, y: 0 }, width: 10, height: 10 })
    const edit = (...commands: Parameters<typeof editPlan>[1][]) => commands.reduce((plan, command) => editPlan(plan, command, context), emptyPlan("cena"))

    it("não altera o plano recebido e recusa quem não é do encontro", () => {
        const before = emptyPlan("cena")
        editPlan(before, { type: "units", keys: [K1], patch: { out: true } }, context)
        expect(before).toEqual(emptyPlan("cena"))
        expect(() => edit({ type: "units", keys: [`${CAST}:9`], patch: { out: true } })).toThrow("não está mais no encontro")
        expect(() => edit({ type: "party", characterId: "c".repeat(24), out: true })).toThrow("não está mais na campanha")
        expect(() => edit({ type: "units", keys: [K1], patch: { waveId: wave.id } })).toThrow("não existe mais")
    })
    it("a primeira posição confere o mapa; trocar de mapa espera o mestre conferir", () => {
        const plan = edit({ type: "positions", items: [{ key: K1, position: { x: 1, y: 1 } }, { key: H, position: { x: 2, y: 2 } }] })
        expect(plan).toMatchObject({ mapKey: "mapa-1", units: [{ key: K1, position: { x: 1, y: 1 } }], party: [{ characterId: H, position: { x: 2, y: 2 } }] })
        const other = { ...context, mapKey: "mapa-2" }
        const moved = editPlan(plan, { type: "positions", items: [{ key: K2, position: { x: 3, y: 3 } }] }, other)
        expect(moved.mapKey).toBe("mapa-1")
        expect(editPlan(moved, { type: "checked" }, other).mapKey).toBe("mapa-2")
        expect(() => editPlan(plan, { type: "area", area: area("party") }, { ...context, mapKey: null })).toThrow("Escolha a cena")
    })
    it("remover um reforço deixa as criaturas fora, não no começo", () => {
        const plan = edit({ type: "wave", wave }, { type: "units", keys: [K1], patch: { waveId: wave.id } }, { type: "wave-remove", id: wave.id })
        expect(plan).toMatchObject({ waves: [], units: [{ key: K1, waveId: null, out: true }] })
    })
    it("reforço que já entrou não é removido nem perde criaturas", () => {
        const plan = edit({ type: "wave", wave }, { type: "units", keys: [K1], patch: { waveId: wave.id } })
        plan.waves[0]!.appliedAt = new Date()
        expect(() => editPlan(plan, { type: "wave-remove", id: wave.id }, context)).toThrow("já entrou em cena")
        expect(() => editPlan(plan, { type: "units", keys: [K1], patch: { waveId: null } }, context)).toThrow("já entrou em cena")
    })
    it("há uma só entrada do grupo, e remover a entrada solta o reforço", () => {
        const entry = area("entry"), second = area("party")
        const plan = edit({ type: "area", area: area("party") }, { type: "area", area: second }, { type: "area", area: entry }, { type: "wave", wave: { ...wave, entryId: entry.id } }, { type: "area-remove", id: entry.id })
        expect(plan.areas.map((row) => row.id)).toEqual([second.id])
        expect(plan.waves[0]!.entryId).toBeNull()
        expect(() => edit({ type: "wave", wave: { ...wave, entryId: randomUUID() } })).toThrow("não está mais no mapa")
    })
    it("quem entra em cada momento e quando o reforço é lembrado", () => {
        const rows = [unit(1), unit(2, 50, { waveId: "w" }), unit(3, 50, { waveId: "w", out: true })]
        expect(entered(rows, [{ id: "w", appliedAt: null }]).map((row) => row.slot)).toEqual([1])
        expect(entered(rows, [{ id: "w", appliedAt: new Date() }]).map((row) => row.slot)).toEqual([1, 2])
        expect(inWave(rows, [{ id: "w" }], "w").map((row) => row.slot)).toEqual([2])
        const due = (round: number) => dueWaves([{ round: 3, appliedAt: null }, { round: null, appliedAt: null }, { round: 1, appliedAt: "x" }], round).length
        expect([due(2), due(3), due(4)]).toEqual([0, 1, 1])
        expect(stageOf({ outcome: null, started: "x", combat: { mine: true } })).toBe("running")
        expect(stageOf({ outcome: null, started: "x", combat: { mine: false } })).toBe("ready")
        expect(stageOf({ outcome: {}, started: "x", combat: { mine: true } })).toBe("resolved")
    })
})
