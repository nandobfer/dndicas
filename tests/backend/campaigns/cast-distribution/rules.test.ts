import { randomUUID } from "node:crypto"
import { describe, expect, it } from "vitest"
import { spatialIndex } from "@/features/campaigns/barriers/collision"
import type { Layout } from "@/features/campaigns/battlemaps/schema"
import { arrangeScene, imprintOf, type SceneInput, type SceneToken } from "@/features/campaigns/cast/distribution/reconcile"
import { resolveOccurrences, type CastRow, type EncounterRow, type Script } from "@/features/campaigns/cast/distribution/resolve"
import { surveyTerrain, type Terrain } from "@/features/campaigns/cast/distribution/spots"
import type { Occurrence, OccurrenceRecord, Proposal } from "@/features/campaigns/cast/distribution/types"
import { apart, insideMap } from "@/features/campaigns/encounters/placement"
import { emptyUnit } from "@/features/campaigns/encounters/lineup"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken, type Token } from "@/features/campaigns/tokens/schema"

const G = initialGrid.size
const cell = (x: number, y: number) => ({ x: (x + 0.5) * G, y: (y + 0.5) * G })
const wall = (x1: number, y1: number, x2: number, y2: number) => ({ a: { x: x1 * G, y: y1 * G }, b: { x: x2 * G, y: y2 * G } }) as never
const NPC = (n: number) => String(n).padStart(24, "b")
const SCENE = "a".repeat(24), OTHER = "c".repeat(24)

const terrain = (over: Partial<Terrain> = {}): Terrain => ({ width: 10 * G, height: 10 * G, grid: initialGrid, solid: null, passable: null, plan: null, areas: [], ...over })
const survey = (over: Partial<Terrain> = {}) => surveyTerrain(terrain(over))!

const member = (id: string, over: Partial<CastRow> = {}): CastRow => ({
    _id: id,
    name: id,
    listed: true,
    places: [{ blockId: "bloco", rowId: null, sceneId: "ato", kind: "npc" }],
    slots: [{ n: 1, attempt: 1, npcId: NPC(1), state: "ready", pictured: null, base: 1 }],
    token: { name: null, side: null, hidden: true },
    sheet: { choice: { kind: "ai" }, state: "ready", failure: null, guidance: "", task: null } as CastRow["sheet"],
    ...over,
})
const slots = (count: number, from = 1) => Array.from({ length: count }, (_, i) => ({ n: i + 1, attempt: 1, npcId: NPC(from + i), state: "ready" as const, pictured: null, base: 1 }))
const fightAt = (blockId = "luta", sceneId = "ato") => [{ blockId, rowId: "linha", sceneId, kind: "encounter" as const }]
const script = (members: CastRow[], over: Partial<Script> = {}): Script => ({
    members,
    scenes: [{ id: "ato", sceneId: SCENE, kind: null }],
    encounters: [],
    sheets: new Map(Array.from({ length: 9 }, (_, i) => [NPC(i + 1), { name: `Ficha ${i + 1}`, side: 1 }])),
    maps: new Map([[SCENE, "mapa"], [OTHER, "outro"]]),
    ...over,
})
const encounter = (over: Partial<EncounterRow> = {}): EncounterRow => ({ id: "luta", sceneId: SCENE, mapKey: "mapa", units: [], areas: [], waves: [], ...over })

describe("quem entra em que cena", () => {
    it("liga pelo id da cena do roteiro, nunca pelo nome", () => {
        const [row] = resolveOccurrences(script([member("elfo")]))
        expect(row).toMatchObject({ key: "elfo:1:ato", sceneId: SCENE, npcId: NPC(1), name: "Ficha 1", held: null, speaks: true, hidden: true })
    })
    it("diz o que falta: ficha, mapa, cena, ou que é só ambientação", () => {
        const none = [{ n: 1, attempt: 1, npcId: null, state: "pending" as const, pictured: null, base: 0 }]
        const held = (row: CastRow, over: Partial<Script> = {}) => resolveOccurrences(script([row], over))[0]!.held
        expect(held(member("a", { slots: none }))).toEqual({ situation: "waiting-sheet", reason: "sheet" })
        expect(held(member("a", { slots: [], sheet: { ...member("a").sheet, choice: null } }))).toEqual({ situation: "waiting-sheet", reason: "choice" })
        expect(held(member("a", { slots: slots(1, 50) }))).toEqual({ situation: "waiting-sheet", reason: "lost" })
        expect(held(member("a"), { scenes: [{ id: "ato", sceneId: null, kind: null }] })).toEqual({ situation: "waiting-map", reason: "map" })
        expect(held(member("a"), { scenes: [{ id: "ato", sceneId: null, kind: "ambience" }] })).toEqual({ situation: "ambience", reason: "ambience" })
        expect(held(member("a", { places: [{ blockId: "b", rowId: null, sceneId: null, kind: "npc" }] }))).toEqual({ situation: "review", reason: "scene" })
        // A cena da mesa foi excluída: volta a esperar um mapa.
        expect(held(member("a"), { maps: new Map() })).toEqual({ situation: "waiting-map", reason: "map" })
    })
    it("o grupo vira uma ocorrência por vaga e a vaga removida não volta", () => {
        const pack = member("goblin", { places: fightAt(), slots: [...slots(3).slice(0, 2), { ...slots(3)[2]!, state: "gone" }], token: { name: "Vulto", side: 2, hidden: false } })
        expect(resolveOccurrences(script([pack])).map(({ name, side, hidden }) => [name, side, hidden])).toEqual([["Vulto 1", 2, false], ["Vulto 2", 2, false]])
        expect(resolveOccurrences(script([member("x", { listed: false })]))).toEqual([])
    })
    it("quem fala e também luta é um só, com as regras do encontro", () => {
        const both = member("chefe", { places: [...member("x").places, ...fightAt()], token: { name: null, side: null, hidden: false } })
        const wave = { id: "w", name: "Reforço", entryId: "porta", round: 2, appliedAt: null } as never
        const plan = encounter({ units: [{ ...emptyUnit("chefe:1", "Chefe"), waveId: "w", hidden: true }], waves: [wave], areas: [{ id: "porta", kind: "entry", name: "", note: "", at: { x: 0, y: 0 }, width: 2 * G, height: 2 * G }] })
        const rows = resolveOccurrences(script([both], { encounters: [plan] }))
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({ encounterId: "luta", waveId: "w", entry: { x: G, y: G }, hidden: true, speaks: true })
    })
    it("vale a cena que o mestre escolheu no encontro; excluída, vale a do roteiro", () => {
        const goblin = member("goblin", { places: fightAt() })
        const at = (plan: EncounterRow) => resolveOccurrences(script([goblin], { encounters: [plan] }))[0]
        expect(at(encounter({ sceneId: OTHER }))!.sceneId).toBe(OTHER)
        expect(at(encounter({ sceneId: "f".repeat(24) }))!.sceneId).toBe(SCENE)
        expect(at(encounter({ units: [{ ...emptyUnit("goblin:1", ""), out: true }] }))!.held).toEqual({ situation: "out", reason: "encounter" })
    })
    it("a posição marcada só conta como conferida no mapa de agora", () => {
        const marked = (mapKey: string) => resolveOccurrences(script([member("goblin", { places: fightAt() })], { encounters: [encounter({ mapKey, units: [{ ...emptyUnit("goblin:1", ""), position: cell(2, 2) }] })] }))[0]!.mark
        expect([marked("mapa")!.checked, marked("antigo")!.checked]).toEqual([true, false])
    })
})

describe("onde cada um cabe", () => {
    it("fica inteiro no mapa, fora de parede e de outro token", () => {
        const s = survey({ solid: spatialIndex([wall(5, 0, 5, 10)]) })
        expect(s.fits({ position: cell(2, 2), size: 1 }, [])).toBe(true)
        expect(s.fits({ position: { x: 5 * G, y: 2.5 * G }, size: 1 }, [])).toBe(false)
        expect(s.fits({ position: cell(-1, 2), size: 1 }, [])).toBe(false)
        expect(s.fits({ position: cell(2, 2), size: 1 }, [{ position: cell(2, 2), size: 1 }])).toBe(false)
        // O grande precisa de quatro casas livres do mesmo lado da parede.
        expect(s.fits({ position: { x: 5 * G, y: 5 * G }, size: 2 }, [])).toBe(false)
        const at = s.nearest({ x: 5 * G, y: 5 * G }, 2, [])!
        expect(s.fits({ position: at, size: 2 }, [])).toBe(true)
    })
    it("não vai para uma área sem ligação com a entrada, mas passa por uma porta", () => {
        const party = { id: "p", kind: "party" as const, name: "", note: "", at: { x: 0, y: 0 }, width: G, height: G }
        const closed = [wall(8, 0, 8, 10)], door = [wall(8, 0, 8, 4), wall(8, 5, 8, 10)]
        const sealed = survey({ areas: [party], solid: spatialIndex(closed), passable: spatialIndex(closed) })
        expect(sealed.nearest(cell(9, 4), 1, [])!.x).toBeLessThan(8 * G)
        const open = survey({ areas: [party], solid: spatialIndex(closed), passable: spatialIndex(door) })
        expect(open.nearest(cell(9, 4), 1, [])).toEqual(cell(9, 4))
    })
    it("evita obstáculo, perigo e a entrada do grupo", () => {
        const area = (kind: "obstacle" | "hazard" | "party", x: number) => ({ id: kind, kind, name: "", note: "", at: { x: x * G, y: 0 }, width: G, height: 10 * G })
        const s = survey({ areas: [area("obstacle", 4), area("hazard", 5), area("party", 6)] })
        const { x } = s.nearest(cell(5, 5), 1, [])!
        expect([3.5 * G, 7.5 * G]).toContain(x)
        // A pedido, a casa de perigo serve; a do obstáculo, nunca.
        expect([s.fits({ position: cell(5, 5), size: 1 }, []), s.fits({ position: cell(4, 5), size: 1 }, [])]).toEqual([true, false])
    })
    it("na planta fechada, só entra nas salas; a casa pedida é corrigida dentro da mesma sala", () => {
        const layout: Layout = { environment: "indoor", rooms: [{ name: "Sala", x: 0, y: 0, w: 4, h: 4 }, { name: "Cela", x: 4, y: 0, w: 3, h: 4 }], openings: [{ x: 4, y: 1, axis: "y", width: 1, kind: "door" }], lights: [], features: [{ name: "mesa", kind: "object", x: 1, y: 1, w: 1, h: 1 }] }
        const solid = spatialIndex([wall(4, 0, 4, 4)])
        const s = survey({ plan: { layout, grid: initialGrid, columns: 10, rows: 10 }, solid, passable: spatialIndex([wall(4, 0, 4, 1), wall(4, 2, 4, 4)]) })
        expect(s.planned).toBe(true)
        expect([s.fits({ position: cell(8, 8), size: 1 }, []), s.fits({ position: cell(1, 1), size: 1 }, [])]).toEqual([false, false])
        const near = s.nearest(cell(3, 1), 1, [{ position: cell(3, 1), size: 1 }], true)!
        expect(near.x).toBeLessThan(4 * G)
        // Longe de qualquer sala, não há correção.
        expect(s.nearest(cell(9, 9), 1, [], true)).toBeNull()
    })
    it("não deixa ninguém passar da borda, nem na casa parcial nem na grade girada", () => {
        const half = survey({ width: 10.6 * G })
        expect(half.fits({ position: cell(10, 5), size: 1 }, [])).toBe(false)
        expect(half.nearest(cell(10, 5), 1, [])).toEqual(cell(9, 5))
        expect(half.nearest(cell(10, 5), 1, [], true)).toEqual(cell(9, 5))
        expect(half.drawing()[5]).toBe("..........#")
        const grid = { ...initialGrid, rotation: 30 }, map = { width: 10 * G, height: 10 * G, grid }
        const turned = survey(map)
        const piece = (position: { x: number; y: number }, size: number) => ({ key: "", name: "", hero: false, hidden: false, lit: false, position, size })
        for (const size of [1, 2])
            for (const corner of [{ x: 0, y: 0 }, { x: 10 * G, y: 0 }, { x: 0, y: 10 * G }, { x: 10 * G, y: 10 * G }]) expect(insideMap(piece(turned.nearest(corner, size, [])!, size), map)).toBe(true)
    })
    it("descreve as paredes entre casas livres, que o desenho não mostra", () => {
        const s = survey({ passable: spatialIndex([wall(5, 2, 5, 5)]) })
        expect(s.barriers()).toEqual(["Parede entre as colunas 5 e 6, linhas 3 a 5"])
        expect(survey().barriers()).toEqual([])
        expect(s.drawing()).toEqual(survey().drawing())
    })
    it("recusa a grade pequena demais para conferir", () => {
        expect(surveyTerrain(terrain({ grid: { ...initialGrid, size: 1 }, width: 1000, height: 1000 }))).toBeNull()
    })
})

const occurrence = (n: number, over: Partial<Occurrence> = {}): Occurrence => ({ key: `m${n}:1:ato`, castId: `m${n}`, slot: 1, name: `NPC ${n}`, npcId: NPC(n), side: 1, hidden: true, placeId: "ato", sceneId: SCENE, encounterId: null, waveId: null, mark: null, entry: null, speaks: true, held: null, ...over })
const proposal = (over: Partial<Proposal> = {}): Proposal => ({ id: randomUUID(), basis: "roteiro", sceneId: SCENE, presence: "here", position: cell(1, 1), hidden: false, reason: "", sure: true, ...over })
/** Uma cena que guarda o resultado de cada rodada, como o banco. */
function stage(over: Partial<SceneInput> = {}) {
    const tokens = new Map<string, SceneToken>()
    const records = new Map<string, OccurrenceRecord>()
    return {
        tokens,
        records,
        values: () => [...tokens.values()].flatMap(({ value }) => value ?? []),
        edit: (id: string, patch: Partial<Token>) => tokens.set(id, { ...tokens.get(id)!, value: { ...tokens.get(id)!.value!, ...patch } as Token }),
        set: (key: string, patch: Partial<OccurrenceRecord>) => records.set(key, { ...(records.get(key) ?? { key, decision: null, proposal: null, placed: [], left: [] }), ...patch }),
        run(occurrences: Occurrence[], more: Partial<SceneInput> = {}) {
            const plan = arrangeScene({ sceneId: SCENE, survey: survey(), tokens: [...tokens.values()], occurrences, records, basis: "roteiro", blocked: null, newId: randomUUID, sideOf: (token) => token.size.width, ...over, ...more })
            for (const { id, after } of plan.changes) tokens.set(id, { id, live: false, value: after, conflict: false })
            for (const row of plan.records) records.set(row.key, row)
            return plan
        },
    }
}

describe("o rascunho segue o roteiro sem desfazer o mestre", () => {
    it("põe cada um numa casa livre e repetir não muda nada", () => {
        const s = stage()
        const rows = [1, 2, 3].map((n) => occurrence(n))
        expect(s.run(rows).outcomes.map((row) => row.situation)).toEqual(["placed", "placed", "placed"])
        const [a, b, c] = s.values().map((token) => ({ key: token.id, name: "", hero: false, hidden: false, lit: false, position: token.position, size: 1 }))
        expect([apart(a!, b!, initialGrid), apart(a!, c!, initialGrid), apart(b!, c!, initialGrid)]).toEqual([true, true, true])
        expect(s.values().every((token) => token.hidden && token.layer === "creatures")).toBe(true)
        expect(s.run(rows)).toMatchObject({ changes: [], records: [] })
    })
    it("não toca no que o mestre moveu, nem repõe o que ele tirou", () => {
        const s = stage()
        const rows = [occurrence(1), occurrence(2)]
        s.run(rows)
        const [one, two] = s.values()
        s.edit(one!.id, { position: cell(9, 9) })
        s.tokens.delete(two!.id)
        const again = s.run(rows)
        expect(again.changes).toEqual([])
        expect(again.outcomes.map((row) => [row.situation, row.reason])).toEqual([["present", null], ["out", "removed"]])
        // Nem a IA mexe no que é dele.
        s.set(rows[0]!.key, { proposal: proposal({ presence: "cited" }) })
        expect(s.run(rows).changes).toEqual([])
        // Pedir de novo devolve o removido.
        s.set(rows[1]!.key, { decision: "in" })
        const back = s.run(rows, { renew: new Set([rows[1]!.key]) }).changes
        expect(back).toHaveLength(1)
        // Tirado outra vez, a escolha antiga não o traz sozinha.
        s.tokens.delete(back[0]!.id)
        expect(s.run(rows).changes).toEqual([])
    })
    it("voltar ao automático solta o ajuste do mestre", () => {
        const s = stage()
        const row = occurrence(1)
        s.run([row])
        const [{ id }] = s.values() as [Token]
        s.edit(id, { position: cell(9, 9), hidden: false })
        s.run([row], { renew: new Set([row.key]) })
        expect(s.values()).toMatchObject([{ id, hidden: true }])
        expect(s.values()[0]!.position).not.toEqual(cell(9, 9))
    })
    it("o token que já estava lá conta, publicado ou não, e nunca é duplicado", () => {
        const s = stage()
        const own = newToken({ kind: "npc", npcId: NPC(1), name: "Elfo" }, randomUUID(), 1, cell(3, 3), 1)
        s.tokens.set(own.id, { id: own.id, live: true, value: own, conflict: false })
        s.tokens.set("solto", { id: "solto", live: false, value: { ...own, id: "solto", npcId: NPC(2) } as Token, conflict: false })
        const { changes, outcomes } = s.run([occurrence(1), occurrence(2)])
        expect([changes, outcomes.map((row) => row.situation)]).toEqual([[], ["present", "present"]])
    })
    it("duas cenas do roteiro no mesmo mapa usam um token, que só sai quando nenhuma precisa", () => {
        const s = stage()
        const rows = [occurrence(1), occurrence(1, { key: "m1:1:volta", placeId: "volta" })]
        s.run(rows)
        expect(s.values()).toHaveLength(1)
        s.set(rows[0]!.key, { decision: "out" })
        const [{ id }] = s.values() as [Token]
        // Cada linha diz a sua situação: a primeira saiu, e o token fica pela outra.
        expect(s.run(rows).outcomes).toMatchObject([{ key: rows[0]!.key, situation: "out", reason: "master", tokenId: null }, { key: rows[1]!.key, situation: "placed", tokenId: id }])
        expect(s.values()).toHaveLength(1)
        s.set(rows[1]!.key, { decision: "out" })
        s.run(rows)
        expect(s.values()).toHaveLength(0)
    })
    it("a troca de mapa leva o token intacto e deixa o ajustado", () => {
        const s = stage()
        const rows = [occurrence(1), occurrence(2)]
        s.run(rows)
        s.edit(s.values()[1]!.id, { rotation: 90 })
        const { changes, records } = s.run(rows.map((row) => ({ ...row, sceneId: OTHER })))
        expect(changes.map((row) => row.after)).toEqual([null])
        expect(records.every((row) => !row.placed.length)).toBe(true)
        expect(s.values()).toHaveLength(1)
        // O ajustado segue lembrado até o mestre resolver, e some da lista quando ele o tira.
        const moved = rows.map((row) => ({ ...row, sceneId: OTHER }))
        const left = () => s.records.get(rows[1]!.key)!.left
        expect(left()).toMatchObject([{ sceneId: SCENE, tokenId: s.values()[0]!.id }])
        expect(s.run(moved).records).toEqual([])
        expect(s.run(moved, { sceneId: OTHER, tokens: [] }).outcomes).toMatchObject([{ notes: ["script"] }, { notes: ["script", "left"] }])
        s.tokens.clear()
        s.run(moved)
        expect(left()).toEqual([])
    })
    it("quem o mestre tirou do mapa antigo continua fora no novo", () => {
        const s = stage()
        const row = occurrence(1)
        s.run([row])
        s.tokens.clear()
        s.run([{ ...row, sceneId: OTHER }])
        expect(s.records.get(row.key)).toMatchObject({ decision: "out", placed: [] })
    })
    it("com a cena aberta ou em partida, só conta o que faria", () => {
        const s = stage({ blocked: "open" })
        expect(s.run([occurrence(1)])).toMatchObject({ changes: [], records: [], outcomes: [{ situation: "review", reason: "open" }] })
    })
    it("sem casa livre, fica pendente com o motivo", () => {
        const s = stage({ survey: survey({ areas: [{ id: "x", kind: "obstacle", name: "", note: "", at: { x: 0, y: 0 }, width: 10 * G, height: 10 * G }] }) })
        expect(s.run([occurrence(1)]).outcomes).toMatchObject([{ situation: "review", reason: "space" }])
        expect(stage({ survey: null }).run([occurrence(1)]).outcomes).toMatchObject([{ reason: "grid" }])
    })
})

describe("a proposta da IA", () => {
    it("posiciona, revela e tira quem é só citado", () => {
        const s = stage()
        const rows = [occurrence(1), occurrence(2)]
        s.run(rows)
        s.set(rows[0]!.key, { proposal: proposal({ position: cell(7, 7) }) })
        s.set(rows[1]!.key, { proposal: proposal({ presence: "cited", position: null }) })
        expect(s.run(rows).outcomes).toMatchObject([{ situation: "placed", notes: [] }, { situation: "out", reason: "cited" }])
        expect(s.values()).toMatchObject([{ position: cell(7, 7), hidden: false }])
        expect(s.run(rows).changes).toEqual([])
    })
    it("quem chega depois entra oculto", () => {
        const s = stage()
        const row = occurrence(1)
        s.set(row.key, { proposal: proposal({ presence: "later" }) })
        s.run([row])
        expect(s.values()).toMatchObject([{ hidden: true }])
    })
    it("a casa inválida vai para uma vizinha ou, longe demais, para a distribuição sem IA", () => {
        const s = stage({ survey: survey({ areas: [{ id: "x", kind: "obstacle", name: "", note: "", at: { x: 0, y: 0 }, width: 2 * G, height: 2 * G }] }) })
        const row = occurrence(1)
        s.set(row.key, { proposal: proposal({ position: cell(1, 1) }) })
        s.run([row])
        const { x, y } = s.values()[0]!.position
        expect(Math.max(Math.abs(x - 1.5 * G), Math.abs(y - 1.5 * G))).toBeLessThanOrEqual(2 * G)
    })
    it("sem certeza, pede revisão e não muda nada", () => {
        const s = stage()
        const row = occurrence(1)
        s.run([row])
        s.set(row.key, { proposal: proposal({ sure: false, presence: "away" }) })
        expect(s.run([row])).toMatchObject({ changes: [], outcomes: [{ situation: "review", reason: "unsure" }] })
    })
    it("não revela nem tira quem está num encontro, e o mestre vale mais que ela", () => {
        const s = stage()
        const foe = occurrence(1, { encounterId: "luta", hidden: true })
        s.set(foe.key, { proposal: proposal({ presence: "cited", hidden: false }) })
        s.run([foe])
        expect(s.values()).toMatchObject([{ hidden: true }])
        const cited = occurrence(2)
        s.set(cited.key, { decision: "in", proposal: proposal({ presence: "cited", position: null }) })
        s.run([foe, cited])
        expect(s.values()).toHaveLength(2)
    })
    it("a feita com outro roteiro, mapa ou parede não decide mais nada, e a escolha do mestre continua", () => {
        const s = stage()
        const rows = [occurrence(1), occurrence(2), occurrence(3)]
        s.run(rows)
        s.set(rows[0]!.key, { proposal: proposal({ presence: "cited", position: null }) })
        s.set(rows[1]!.key, { proposal: proposal({ position: cell(7, 7) }) })
        s.set(rows[2]!.key, { decision: "out" })
        expect(s.run(rows).outcomes.map((row) => row.situation)).toEqual(["out", "placed", "out"])
        const { outcomes } = s.run(rows, { basis: "outro" })
        expect(outcomes).toMatchObject([{ situation: "placed", notes: ["script"] }, { situation: "placed", notes: ["script"] }, { situation: "out", reason: "master" }])
        expect(s.values().every((token) => token.hidden)).toBe(true)
        expect(s.run(rows, { basis: "outro" }).changes).toEqual([])
    })
    it("a de outro mapa não vale", () => {
        const s = stage()
        const row = occurrence(1)
        s.set(row.key, { proposal: proposal({ sceneId: OTHER, presence: "cited" }) })
        expect(s.run([row]).outcomes).toMatchObject([{ situation: "placed", notes: ["script"] }])
    })
})

describe("o encontro decide", () => {
    it("usa a posição marcada; ruim no mapa conferido, fica com aviso", () => {
        const areas = [{ id: "x", kind: "obstacle" as const, name: "", note: "", at: { x: 0, y: 0 }, width: 3 * G, height: 3 * G }]
        const put = (checked: boolean, at = cell(1, 1)) => {
            const s = stage({ survey: survey({ areas }) })
            const plan = s.run([occurrence(1, { encounterId: "luta", mark: { position: at, checked } })])
            return { at: s.values()[0]!.position, notes: plan.outcomes[0]!.notes }
        }
        expect(put(true)).toEqual({ at: cell(1, 1), notes: ["reserved", "tight"].sort().reverse() })
        expect(put(false).at).not.toEqual(cell(1, 1))
        expect(put(false, cell(8, 2)).at).toEqual(cell(8, 2))
    })
    it("o reforço espera junto da entrada dele", () => {
        const s = stage()
        s.run([occurrence(1, { encounterId: "luta", waveId: "w", entry: cell(9, 0) })])
        expect(s.values()[0]!.position).toEqual(cell(9, 0))
    })
})

it("o retrato ignora a revisão e a ordem, e pega qualquer ajuste", () => {
    const token = newToken({ kind: "npc", npcId: NPC(1), name: "Elfo" }, "id", 1, cell(1, 1), 1)
    expect(imprintOf({ ...token, revision: 9, order: 4 })).toBe(imprintOf(token))
    for (const patch of [{ name: "Outro" }, { hidden: true }, { position: cell(2, 1) }, { groupId: "g" }]) expect(imprintOf({ ...token, ...patch } as Token)).not.toBe(imprintOf(token))
})
