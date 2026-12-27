import { describe, expect, it } from "vitest"
import { fitSlots, isIntact, matchSeed, pairSeeds, seedsOf, slotName, slotOperation, type CastCreature, type CastRecord } from "@/features/campaigns/cast/match"
import { mergeSheet } from "@/features/campaigns/cast/merge"
import { castSheetOutput } from "@/features/campaigns/cast/schema"
import { tokenSide } from "@/features/campaigns/cast/token-size"
import { traceSheet } from "@/features/campaigns/cast/trace"
import type { CastSlot } from "@/features/campaigns/cast/types"
import { issueText, sheetIssues } from "@/features/campaigns/cast/issues"
import type { PrepContent } from "@/features/campaigns/session-prep/schema"
import { emptyBlock } from "@/features/campaigns/session-prep/types"

const block = (id: string, content: PrepContent, sceneId: string | null = "s1") => ({ id, sceneId, content, removed: false, order: 0 })
const npc = (id: string, title: string, entry?: string) => block(id, { ...emptyBlock("npc", title), ref: entry ? { type: "entry" as const, id: entry } : null } as PrepContent)
const fight = (id: string, rows: { id: string; name: string; count?: number; ref?: unknown }[], sceneId = "s1") => block(id, { ...emptyBlock("encounter", id), participants: rows.map((row) => ({ count: 1, role: "", ref: null, ...row })) } as PrepContent, sceneId)
const record = (id: string, names: string[], over: Partial<CastRecord> = {}): CastRecord => ({ id, names, entryId: id, npcId: null, character: false, ...over })
const creature = (id: string, ...names: string[]): CastCreature => ({ id, names })
const seed = (name: string, over: Partial<Parameters<typeof matchSeed>[0]> = {}) => ({ name, ref: null, count: 1, person: true, ...over })
const slot = (n: number, over: Partial<CastSlot> = {}): CastSlot => ({ n, attempt: 1, npcId: `n${n}`, state: "ready", pictured: null, base: 1, ...over })

describe("quem o roteiro cita", () => {
    it("junta a mesma pessoa de várias cenas e separa os grupos de cada encontro", () => {
        const seeds = seedsOf([npc("b1", "Mira", "e1"), fight("b2", [{ id: "r1", name: "Goblin", count: 3 }, { id: "r2", name: "Mira" }]), fight("b3", [{ id: "r3", name: "Goblin", count: 3 }], "s4")])
        expect(seeds.map((row) => [row.key, row.name, row.count, row.person, row.places.length])).toEqual([["entry:e1", "Mira", 1, true, 2], ["row:r1", "Goblin", 3, false, 1], ["row:r3", "Goblin", 3, false, 1]])
    })
    it("com homônimos no roteiro, a linha que só diz o nome espera a escolha em vez de pegar o último", () => {
        const seeds = seedsOf([npc("b1", "Tobias", "e1"), npc("b2", "Tobias", "e2"), fight("b3", [{ id: "r1", name: "Tobias" }, { id: "r2", name: "Tobias", ref: { type: "entry", id: "e1" } }])])
        expect(seeds.map((row) => [row.key, row.places.length, row.among])).toEqual([["entry:e1", 2, []], ["entry:e2", 1, []], ["row:r1", 1, ["e1", "e2"]]])
        const records = [record("e1", ["Tobias"], { npcId: "n1" }), record("e2", ["Tobias"])]
        expect(matchSeed(seeds[2]!, records, [])).toEqual({ entryId: null, choice: null, doubt: { entries: ["e1", "e2"], creatures: [] } })
        // Dois trechos do mesmo registro são uma pessoa só.
        expect(seedsOf([npc("b1", "Tobias", "e1"), npc("b2", "Tobias", "e1"), fight("b3", [{ id: "r1", name: "Tobias" }])]).map((row) => [row.key, row.places.length])).toEqual([["entry:e1", 3]])
    })
    it("ignora trecho removido e quem não tem nome", () => {
        expect(seedsOf([{ ...npc("b1", "Mira"), removed: true }, npc("b2", " ")])).toEqual([])
    })
    it("acompanha a linha reescrita e o registro ligado depois, sem trocar de participante", () => {
        const place = { blockId: "b1", rowId: null, sceneId: "s1", kind: "npc" as const }
        const members = [{ id: "m1", key: "name:mira", name: "Mira", entryId: null, places: [place] }, { id: "m2", key: "row:r1", name: "Goblin", entryId: null, places: [{ ...place, blockId: "b2", rowId: "r1", kind: "encounter" as const }] }]
        const pairs = pairSeeds(seedsOf([npc("b1", "Mira", "e1"), fight("b2", [{ id: "r9", name: "Goblin", count: 2 }, { id: "r8", name: "Lobo" }])]), members)
        expect(pairs.map(({ seed: row, member }) => [row.name, member?.id ?? null])).toEqual([["Mira", "m1"], ["Goblin", "m2"], ["Lobo", null]])
    })
    it("a linha ligada a outro registro não herda a escolha de quem estava nela", () => {
        const member = { id: "m1", key: "row:r1", name: "Tobias", entryId: "e1", places: [{ blockId: "b1", rowId: "r1", kind: "encounter" as const, sceneId: "s1" }] }
        const paired = (entry: string) => pairSeeds(seedsOf([fight("b1", [{ id: "r1", name: "Tobias", ref: { type: "entry", id: entry } }])]), [member])[0]!.member?.id ?? null
        expect([paired("e1"), paired("e2")]).toEqual(["m1", null])
    })
})

describe("quem é e de onde vem a ficha", () => {
    const goblin = creature("g", "Goblin")
    it("casa o nome único e pede escolha quando há homônimos", () => {
        expect(matchSeed(seed("Tobias"), [record("e1", ["Tobias"], { npcId: "n1" })], [])).toEqual({ entryId: "e1", choice: { kind: "linked", npcId: "n1" }, doubt: null })
        const doubt = matchSeed(seed("Tobias"), [record("e1", ["Tobias"]), record("e2", ["Tobias"])], [])!
        expect(doubt).toMatchObject({ entryId: null, choice: null })
        expect([...doubt.doubt!.entries].sort()).toEqual(["e1", "e2"])
        expect(matchSeed(seed("Goblin", { person: false }), [], [goblin, creature("g2", "Goblin")])).toMatchObject({ choice: null, doubt: { creatures: ["g", "g2"] } })
    })
    it("usa o catálogo no nome igual, variante no parecido e ficha própria sem nada", () => {
        expect(matchSeed(seed("goblin", { count: 3, person: false }), [], [goblin])?.choice).toEqual({ kind: "catalog", id: "g" })
        expect(matchSeed(seed("Goblin batedor", { person: false }), [], [goblin])?.choice).toEqual({ kind: "variant", id: "g" })
        expect(matchSeed(seed("Strahd"), [], [goblin])?.choice).toEqual({ kind: "ai" })
    })
    it("reconhece o plural, e só faz variante quando o nome traz o da criatura inteiro", () => {
        const creature = (id: string, ...names: string[]) => ({ ...goblin, id, names })
        const choice = (name: string, ...creatures: (typeof goblin)[]) => matchSeed(seed(name, { person: false }), [], creatures)
        expect(choice("Goblins", goblin)?.choice).toEqual({ kind: "catalog", id: "g" })
        expect(choice("Leões", creature("l", "Leão"))?.choice).toEqual({ kind: "catalog", id: "l" })
        expect(choice("Wolves", creature("w", "Wolf"))?.choice).toEqual({ kind: "catalog", id: "w" })
        expect(choice("Goblins batedores", goblin)?.choice).toEqual({ kind: "variant", id: "g" })
        // O catálogo diz mais do que o roteiro: pode ser outra criatura, e quem escolhe é o mestre.
        expect(choice("Duque", creature("d", "Duque infernal"))).toMatchObject({ choice: null, doubt: { creatures: ["d"] } })
        // Duas possíveis: nenhuma escolha automática.
        expect(choice("Goblin batedor", goblin, creature("b", "Batedor"))).toMatchObject({ choice: null })
        expect(choice("Goblins", goblin, creature("g2", "Goblin"))).toMatchObject({ choice: null })
    })
    it("registro com quantidade maior que um vira grupo que só o cita, e nunca usa a ficha dele", () => {
        const match = matchSeed(seed("Goblins Cragmaw", { ref: { type: "entry", id: "e1" }, count: 4 }), [record("e1", ["Goblins Cragmaw"], { npcId: "n1" })], [])
        expect(match).toMatchObject({ entryId: "e1", choice: { kind: "ai" } })
    })
    it("grupo e figurante não são procurados no mundo, e personagem de jogador fica de fora", () => {
        const records = [record("e1", ["Guarda"], { npcId: "n1" })]
        expect(matchSeed(seed("Guarda", { count: 3, person: false }), records, [])).toMatchObject({ entryId: null, choice: { kind: "ai" } })
        expect(matchSeed(seed("Guarda", { person: false }), records, [])).toMatchObject({ entryId: null, choice: { kind: "ai" } })
        expect(matchSeed(seed("Aria"), [record("e2", ["Aria"], { character: true })], [])).toBeNull()
    })
})

describe("vagas", () => {
    it("completa as que faltam, tira primeiro as vazias e conta a removida pelo mestre", () => {
        expect(fitSlots([], 3).slots.map((row) => row.n)).toEqual([1, 2, 3])
        expect(fitSlots([slot(1), slot(2, { state: "pending", npcId: null }), slot(3)], 2)).toMatchObject({ slots: [{ n: 1 }, { n: 3 }], extra: 0 })
        expect(fitSlots([slot(1), slot(2)], 1)).toMatchObject({ slots: [{ n: 1 }, { n: 2 }], extra: 1 })
        expect(fitSlots([slot(1), slot(2, { state: "gone", npcId: null }), slot(3)], 3).slots.filter((row) => row.state === "pending")).toEqual([])
        // O número de uma ficha que já saiu não volta.
        expect(fitSlots([slot(1)], 3, 3).slots.map((row) => row.n)).toEqual([1, 4, 5])
    })
    it("só considera intacta a ficha sem mudança, com a vida cheia e fora de cena", () => {
        const sheet = { revision: 1, hpCurrent: 7, hpMax: 7 }
        expect(isIntact(sheet, 1, false)).toBe(true)
        for (const [row, placed] of [[{ ...sheet, revision: 2 }, false], [{ ...sheet, hpCurrent: 3 }, false], [{ ...sheet, hpTemp: 2 }, false], [sheet, true]] as const) expect(isIntact(row, 1, placed)).toBe(false)
    })
    it("numera só em grupo e muda a operação quando o mestre pede outra", () => {
        expect([slotName("Goblin", slot(2), 3), slotName("Mira", slot(1), 1)]).toEqual(["Goblin 2", "Mira"])
        expect(slotOperation("m", slot(2))).not.toBe(slotOperation("m", slot(2, { attempt: 2 })))
    })
})

describe("refazer, origem, avisos e escala", () => {
    it("troca o que continua como foi escrito e guarda como sugestão o que o mestre mudou", () => {
        const written = { name: "Mira", description: "Alta.", armorClass: "12", traits: [{ label: "Fúria", description: "a", recharge: "" }] }
        const current = { ...written, name: "Mira, a Guia", armorClass: "15", image: "/retrato", traits: [{ label: "Fúria", description: "a", _id: "x" }] }
        const { block: sheet, suggestion } = mergeSheet(written, current, { name: "Mira", description: "Baixa.", armorClass: "13", traits: [{ label: "Calma", description: "b" }], image: "" })
        expect(sheet).toMatchObject({ name: "Mira, a Guia", image: "/retrato", description: "Baixa.", armorClass: "15", traits: [{ label: "Calma" }] })
        expect(suggestion).toEqual({ armorClass: "13" })
    })
    it("só dá origem de livro a citação que existe na fonte", () => {
        const passages = new Map([["F1", { text: "A guia usa cota de malha e tem classe de armadura 15.", master: false, ref: { materialId: "m", version: 1, part: 1, offset: 0 } }]])
        const trace = traceSheet({ armorClass: "15", speed: "9 m", languages: "Comum", actions: [{ label: "Mordida", description: "x" }] }, [{ field: "armorClass", label: null, from: "f1", quote: "tem classe de armadura 15" }, { field: "speed", label: null, from: "F1", quote: "anda nove metros por turno" }], passages, { actions: [{ label: "Mordida", description: "x" }] })
        expect(Object.fromEntries(trace.map((row) => [row.field, row.origin]))).toEqual({ armorClass: "material", speed: "ai", languages: "ai", actions: "catalog" })
        expect(trace[0]!.sources[0]).toMatchObject({ materialId: "m", part: 1 })
    })
    const sheet = { description: "Um guarda.", type: "humanoid", size: "M", alignment: "N", armorClass: "15", hitPointsFormula: "11 (2d8 + 2)", speed: "9 m", challengeRating: "1/8", attributes: { strength: 13, dexterity: 12, constitution: 12, intelligence: 10, wisdom: 11, charisma: 10 }, actions: [{ label: "Lança", description: "Ataque corpo a corpo.", attackRoll: 3, hitRoll: "1d6 + 1" }] }
    it("limpa marcação, descarta o item inválido e recusa ficha sem os números básicos", () => {
        const parsed = castSheetOutput.parse({ sheet: { ...sheet, description: "<b>Um</b> guarda.<script>", actions: [...sheet.actions, { label: "" }], status: "inactive" }, origins: "nada" })
        expect(parsed.sheet).toMatchObject({ description: "Um guarda.", status: "active", image: "" })
        expect(parsed.sheet.actions).toHaveLength(1)
        expect(parsed.origins).toEqual([])
        expect(castSheetOutput.safeParse({ sheet: { ...sheet, attributes: {} } }).success).toBe(false)
        expect(castSheetOutput.safeParse({ sheet: { ...sheet, hitPointsFormula: "" } }).success).toBe(false)
    })
    it("avisa a conta que não fecha, sem recusar", () => {
        const checked = (input: object) => {
            const answer = castSheetOutput.parse({ sheet: input })
            return { warnings: sheetIssues(answer.sheet, answer.life).map(issueText), formula: answer.sheet.hitPointsFormula }
        }
        expect(checked(sheet)).toEqual({ warnings: [], formula: "2d8 + 2" })
        const { warnings } = checked({ ...sheet, hitPointsFormula: "40 (2d8 + 6)", actions: [{ ...sheet.actions[0], attackRoll: 11 }] })
        expect(warnings).toHaveLength(3)
        expect(warnings.join(" ")).toMatch(/PV escrito \(40\).*Constituição.*Lança/)
    })
    it("dá a escala do token pelo tamanho", () => {
        expect(["T", "S", "M", "L", "H", "G", "C", "V", undefined].map(tokenSide)).toEqual([0.5, 1, 1, 2, 3, 4, 5, 1, 1])
    })
})
